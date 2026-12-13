/**
 * Plain-text renderers for Rovo actions / MCP tools (pure). Output is Markdown-ish text that both the Rovo
 * agent and third-party coding agents can quote directly.
 */
import type { Verdict } from '../check/judge';
import type { Violation } from '../check/violations';
import type { Waiver } from '../check/waivers';
import type { Rule } from '../rules/schema';

export interface Source {
  url: string | null;
  /** When false the quote is withheld (the caller cannot see the source page). */
  visible: boolean;
}

const sevLabel = (s: Rule['severity']) => (s === 'block' ? 'BLOCKING' : 'warning');

export function ruleLine(r: Rule, src: Source): string {
  const scope = [
    r.scope.components.length ? `components: ${r.scope.components.join(', ')}` : '',
    r.scope.labels.length ? `labels: ${r.scope.labels.join(', ')}` : '',
    r.scope.keywords.length ? `keywords: ${r.scope.keywords.join(', ')}` : '',
  ]
    .filter(Boolean)
    .join('; ');
  const lines = [`- ${r.key} [${sevLabel(r.severity)}] ${r.statement}`];
  if (scope) lines.push(`  Applies to: ${scope}`);
  if (src.visible) lines.push(`  Source: "${r.pageTitle}" v${r.pageVersion}${src.url ? ` ${src.url}` : ''}`);
  else lines.push('  Source: a page you do not have access to');
  return lines.join('\n');
}

export function formatRules(rules: Rule[], sources: Map<string, Source>, filterText: string): string {
  if (!rules.length) return `No confirmed Proviso rules match ${filterText}.`;
  const body = rules.map((r) => ruleLine(r, sources.get(r.pageId) ?? { url: null, visible: false })).join('\n');
  return `${rules.length} confirmed rule${rules.length === 1 ? '' : 's'} match ${filterText}:\n${body}`;
}

export type PlanStatus = 'BLOCKED' | 'WARN' | 'NEEDS_REVIEW' | 'ALLOWED';

export interface PlanResult {
  verdicts: Array<{ verdict: Verdict; rule: Rule; scopeReasons: string[] }>;
  inScope: number;
  judge: 'llm' | 'signals';
  /** Optional plan description used to derive a deterministic verdict receipt id. */
  planText?: string;
}

/** Deterministic FNV-1a 32-bit receipt id so coding agents can cite and re-verify pre-code checks. */
export function planReceiptId(status: PlanStatus, r: PlanResult): string {
  const seed = [
    status,
    String(r.inScope),
    r.judge,
    r.planText?.trim().slice(0, 500) ?? '',
    ...r.verdicts.map((v) => `${v.rule.id}@v${v.rule.pageVersion}:${v.verdict.verdict}`).sort(),
  ].join('|');
  let h = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return `PRV-${(h >>> 0).toString(16).toUpperCase().padStart(8, '0')}`;
}

function compliantDirection(rule: Rule): string {
  if (rule.requires.length) {
    return `Revise the plan to explicitly satisfy: ${rule.requires.map((x) => x.replace(/_/g, ' ')).join(' or ')}, then call check_plan again.`;
  }
  return `Revise the plan to remove the violating behavior so it complies with "${rule.statement}", then call check_plan again.`;
}

export function formatPlanCheck(r: PlanResult, sources: Map<string, Source>): string {
  const blocking = r.verdicts.filter((v) => v.verdict.verdict === 'violates' && v.rule.severity === 'block');
  const warnings = r.verdicts.filter((v) => v.verdict.verdict === 'violates' && v.rule.severity === 'warn');
  const review = r.verdicts.filter((v) => v.verdict.verdict === 'needs_review');
  const ok = r.verdicts.filter((v) => v.verdict.verdict === 'complies' || v.verdict.verdict === 'not_applicable');
  const status: PlanStatus =
    blocking.length > 0 ? 'BLOCKED' : warnings.length > 0 ? 'WARN' : review.length > 0 ? 'NEEDS_REVIEW' : 'ALLOWED';
  const receipt = planReceiptId(status, r);
  const head =
    blocking.length > 0
      ? `NOT ALLOWED as described: ${blocking.length} blocking rule${blocking.length === 1 ? '' : 's'} would be violated.`
      : warnings.length > 0
        ? `Allowed with ${warnings.length} warning${warnings.length === 1 ? '' : 's'}.`
        : review.length > 0
          ? 'No violation found, but some rules need a human to judge.'
          : r.inScope > 0
            ? `Allowed: the plan complies with all ${r.inScope} rule${r.inScope === 1 ? '' : 's'} in scope.`
            : 'Allowed: no confirmed rules apply to this plan.';
  const receiptLine = `Receipt: ${receipt} | Status: ${status} | Blocking: ${blocking.length} | Warnings: ${warnings.length} | Review: ${review.length} | Passed: ${ok.length} | In scope: ${r.inScope}`;
  const section = (title: string, list: PlanResult['verdicts']) =>
    list.length
      ? `\n${title}:\n${list
          .map(({ verdict, rule, scopeReasons }) => {
            const src = sources.get(rule.pageId) ?? { url: null, visible: false };
            const lines = [ruleLine(rule, src), `  Why: ${verdict.reason}`];
            if (scopeReasons.length) lines.push(`  Scope match: ${scopeReasons.join(', ')}`);
            if (verdict.evidence) lines.push(`  In your plan: "${verdict.evidence}"`);
            if (src.visible) lines.push(`  Decision record says: "${rule.quote}"`);
            if (rule.requires.length && verdict.verdict === 'violates') {
              lines.push(`  To comply, the plan must include: ${rule.requires.map((x) => x.replace(/_/g, ' ')).join(' or ')}`);
            }
            if (verdict.verdict === 'violates') {
              lines.push(`  Compliant direction: ${compliantDirection(rule)}`);
            }
            return lines.join('\n');
          })
          .join('\n')}`
      : '';
  const nextStep =
    status === 'BLOCKED'
      ? '\nNext step: revise the plan before editing files and call check_plan again until Status is ALLOWED. Never bypass a rule by renaming terms; exceptions require a two-party risk waiver in the Jira issue Proviso panel.'
      : status === 'WARN'
        ? '\nNext step: share these warnings with the engineer before editing files, or revise the plan and call check_plan again.'
        : status === 'NEEDS_REVIEW'
          ? '\nNext step: confirm compliance with the engineer or rule owner before editing files.'
          : '\nNext step: safe to proceed. Re-run check_plan if the plan changes materially (logging, retries, storage, or external calls).';
  return [
    head,
    receiptLine,
    section('Blocking', blocking),
    section('Warnings', warnings),
    section('Needs human review', review),
    ok.length ? `\nPassed: ${ok.map((v) => v.rule.key).join(', ')}` : '',
    nextStep,
    `\n(Judged by ${r.judge === 'llm' ? 'Forge LLM with cited evidence' : 'rule signals'}; ${r.inScope} rule${r.inScope === 1 ? '' : 's'} in scope.)`,
  ]
    .filter(Boolean)
    .join('\n');
}

export function formatExplain(
  issueKey: string,
  violations: Violation[],
  rules: Map<string, Rule>,
  sources: Map<string, Source>,
  checkedAt: string | null,
  waivers: Waiver[] = [],
): string {
  const active = violations.filter((v) => v.status !== 'resolved');
  const blocking = active.filter((v) => (v.status === 'open' || v.status === 'fix_claimed') && v.severity === 'block');
  const waiverById = new Map(waivers.map((w) => [w.id, w]));
  if (!checkedAt && !active.length) return `${issueKey} has not been checked by Proviso yet. Open the Proviso panel on the issue and click Re-check.`;
  const head = blocking.length
    ? `${issueKey} is BLOCKED by the Proviso ship gate: ${blocking.length} open blocking violation${blocking.length === 1 ? '' : 's'}.`
    : `${issueKey} is not blocked by Proviso.`;
  const items = active.map((v) => {
    const rule = rules.get(v.ruleId);
    const src = rule ? sources.get(rule.pageId) ?? { url: null, visible: false } : { url: null, visible: false };
    const waiver = v.waiverId ? waiverById.get(v.waiverId) : undefined;
    const lines = [`- ${v.ruleKey} (${v.status.replace('_', ' ')}, ${v.severity === 'block' ? 'blocking' : 'warning'}): ${rule?.statement ?? 'rule removed'}`];
    lines.push(`  Why: ${v.reason}`);
    if (v.evidence) lines.push(`  Issue text: "${v.evidence}"`);
    if (rule && src.visible) lines.push(`  Source: "${rule.quote}" from "${rule.pageTitle}" v${rule.pageVersion}${src.url ? ` ${src.url}` : ''}`);
    if (waiver?.status === 'pending') {
      lines.push(`  Waiver: PENDING second approval (requested by ${waiver.createdBy}, awaiting ${waiver.ownerAccountId}, expires ${waiver.expiresOn}). Ship gate remains closed.`);
    } else if (waiver?.status === 'active') {
      lines.push(`  Waiver: ACTIVE (owner ${waiver.ownerAccountId}, expires ${waiver.expiresOn}): ${waiver.reason}`);
    }
    if (v.note) lines.push(`  Note: ${v.note}`);
    return lines.join('\n');
  });
  const fix = blocking.length
    ? '\nTo unblock: change the work so it complies and use "Mark fixed" (a re-check confirms it), or request a two-party risk waiver with a different approver, a reason and an expiry date (max 30 days) in the Proviso panel.'
    : '';
  return [head, ...items, fix, checkedAt ? `\nLast checked ${checkedAt}.` : ''].filter(Boolean).join('\n');
}
