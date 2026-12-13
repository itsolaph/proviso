/**
 * Violation state machine and the issue entity property that the workflow validator reads.
 *
 * Status transitions:
 *   (none) --violates--> open            (none) --needs_review--> needs_review
 *   open --"Mark fixed"--> fix_claimed --re-check violates--> open (note: fix not confirmed)
 *                                      --re-check passes----> resolved
 *   open --"Accept risk"--> waived --waiver expires--> open (comment names the owner)
 *   any --rule passes / leaves scope / is no longer confirmed--> resolved
 * open and fix_claimed count against the gate; waived, needs_review and resolved do not.
 */
import { Rule, Severity } from '../rules/schema';
import { Verdict, VerdictKind, JudgedBy } from './judge';

export type ViolationStatus = 'open' | 'needs_review' | 'waived' | 'fix_claimed' | 'resolved';

export interface Violation {
  id: string;
  issueId: string;
  issueKey: string;
  ruleId: string;
  ruleKey: string;
  severity: Severity;
  status: ViolationStatus;
  verdict: VerdictKind;
  reason: string;
  evidence: string | null;
  judgedBy: JudgedBy;
  confidence: number | null;
  pageVersion: number;
  firstSeenAt: string;
  lastCheckedAt: string;
  resolvedAt: string | null;
  note: string | null;
  waiverId: string | null;
}

export const PROPERTY_KEY = 'proviso';
export const PROPERTY_SCHEMA_VERSION = 1;

/** Shape of the `proviso` issue entity property (kept small: Jira caps property values at 32 KB). */
export interface ProvisoProperty {
  v: number;
  /** Open blocking violations. The workflow validator passes only when this is 0. */
  open: number;
  warn: number;
  review: number;
  waived: number;
  /** Short human label of the blocking rules, e.g. "ADR-007.1 PII logging". */
  top: string;
  checkedAt: string;
  rulesVersion: number;
}

export const violationId = (issueId: string, ruleId: string) => `${issueId}:${ruleId}`;

const COUNTS_AGAINST_GATE: ViolationStatus[] = ['open', 'fix_claimed'];

export function isActive(v: Violation): boolean {
  return v.status !== 'resolved';
}

export interface MergeInput {
  issueId: string;
  issueKey: string;
  existing: Violation[];
  verdicts: Verdict[];
  rules: Map<string, Rule>;
  now: string;
}

/** Merge new verdicts into stored violations. Returns every row that must be written. */
export function mergeVerdicts({ issueId, issueKey, existing, verdicts, rules, now }: MergeInput): Violation[] {
  const byRule = new Map(existing.map((v) => [v.ruleId, v]));
  const judged = new Set<string>();
  const out: Violation[] = [];

  for (const verdict of verdicts) {
    const rule = rules.get(verdict.ruleId);
    if (!rule) continue;
    judged.add(rule.id);
    const prev = byRule.get(rule.id);
    const failing = verdict.verdict === 'violates' || verdict.verdict === 'needs_review';
    if (!failing) {
      if (prev && prev.status !== 'resolved') {
        out.push({
          ...prev,
          verdict: verdict.verdict,
          reason: verdict.reason,
          status: 'resolved',
          resolvedAt: now,
          lastCheckedAt: now,
          note: prev.status === 'fix_claimed' ? 'Fix confirmed by re-check.' : 'Passes on re-check.',
        });
      }
      continue;
    }
    const fresh: Violation = {
      id: violationId(issueId, rule.id),
      issueId,
      issueKey,
      ruleId: rule.id,
      ruleKey: rule.key,
      severity: rule.severity,
      status: verdict.verdict === 'violates' ? 'open' : 'needs_review',
      verdict: verdict.verdict,
      reason: verdict.reason,
      evidence: verdict.evidence,
      judgedBy: verdict.judgedBy,
      confidence: verdict.confidence,
      pageVersion: rule.pageVersion,
      firstSeenAt: prev && prev.status !== 'resolved' ? prev.firstSeenAt : now,
      lastCheckedAt: now,
      resolvedAt: null,
      note: null,
      waiverId: null,
    };
    if (prev?.status === 'waived') {
      // The waiver keeps covering the rule until it expires, even if the reason text changed.
      out.push({ ...fresh, status: 'waived', waiverId: prev.waiverId, note: prev.note, firstSeenAt: prev.firstSeenAt });
    } else if (prev?.status === 'fix_claimed' && fresh.status === 'open') {
      out.push({ ...fresh, note: 'Marked fixed, but the re-check still finds a violation.' });
    } else if (prev?.waiverId && prev.status === 'open' && fresh.status === 'open') {
      // Keep a pending two-party waiver request attached across re-checks while the violation stays open.
      out.push({ ...fresh, waiverId: prev.waiverId, note: prev.note, firstSeenAt: prev.firstSeenAt });
    } else {
      out.push(fresh);
    }
  }

  // Rules that were failing before but were not judged now: out of scope or no longer confirmed.
  for (const prev of existing) {
    if (judged.has(prev.ruleId) || prev.status === 'resolved') continue;
    const rule = rules.get(prev.ruleId);
    out.push({
      ...prev,
      status: 'resolved',
      resolvedAt: now,
      lastCheckedAt: now,
      note: rule && rule.status === 'confirmed' ? 'No longer in scope.' : 'Rule is no longer enforced.',
    });
  }
  return out;
}

/** Combine stored rows with the rows just written (written rows win). */
export function applyWrites(existing: Violation[], writes: Violation[]): Violation[] {
  const map = new Map(existing.map((v) => [v.id, v]));
  for (const w of writes) map.set(w.id, w);
  return [...map.values()];
}

export function shortRuleLabel(rule: Pick<Rule, 'key' | 'pageTitle' | 'statement'>, max = 48): string {
  // "ADR-007: No PII in payment logs" -> "No PII in payment logs"
  const subject = rule.pageTitle.replace(/^\s*[A-Z]+[-\s_#]?\d+\s*[:\-–—]\s*/, '').trim() || rule.statement;
  const label = `${rule.key} ${subject}`;
  return label.length > max ? `${label.slice(0, max - 1).trimEnd()}…` : label;
}

export function computeProperty(
  violations: Violation[],
  rules: Map<string, Rule>,
  checkedAt: string,
  rulesVersion: number,
): ProvisoProperty {
  const active = violations.filter(isActive);
  const blocking = active.filter((v) => COUNTS_AGAINST_GATE.includes(v.status) && v.severity === 'block');
  const labels = blocking
    .map((v) => rules.get(v.ruleId))
    .filter((r): r is Rule => !!r)
    .map((r) => shortRuleLabel(r));
  let top = labels.slice(0, 2).join('; ');
  if (labels.length > 2) top += ` +${labels.length - 2} more`;
  return {
    v: PROPERTY_SCHEMA_VERSION,
    open: blocking.length,
    warn: active.filter((v) => COUNTS_AGAINST_GATE.includes(v.status) && v.severity === 'warn').length,
    review: active.filter((v) => v.status === 'needs_review').length,
    waived: active.filter((v) => v.status === 'waived').length,
    top,
    checkedAt,
    rulesVersion,
  };
}

/** The same message the validator expression produces, for UI previews and tests. */
export function gateMessage(p: ProvisoProperty | null): string | null {
  if (!p || !p.open) return null;
  return `Proviso: ${p.open} open blocking violation${p.open === 1 ? '' : 's'}${p.top ? ` (${p.top})` : ''}. See the Proviso panel.`;
}
