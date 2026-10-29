/**
 * Deterministic scope filter: decides which confirmed rules apply to an issue before any judgement runs.
 */
import { Rule, RuleScope, canonicalText, isGlobalScope } from '../rules/schema';

export interface IssueSnapshot {
  id: string;
  key: string;
  projectKey: string;
  summary: string;
  /** Plain text of the description (ADF already flattened). */
  description: string;
  components: string[];
  labels: string[];
  /** Confluence page ids linked from the issue (remote links / smart links). */
  linkedPageIds: string[];
  linkedPageTitles: string[];
  issueType?: string;
  status?: string;
}

export interface ScopeMatch {
  inScope: boolean;
  reasons: string[];
}

export function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Whole-word, case-insensitive phrase test on canonicalised text. */
export function mentions(text: string, phrase: string): boolean {
  const p = canonicalText(phrase);
  if (!p) return false;
  const re = new RegExp(`(^|[^a-z0-9])${escapeRegExp(p)}($|[^a-z0-9])`);
  return re.test(canonicalText(text));
}

export function issueText(issue: IssueSnapshot): string {
  return [issue.summary, issue.description, issue.linkedPageTitles.join('\n')].filter(Boolean).join('\n');
}

const lowerSet = (xs: string[]) => new Set(xs.map((x) => x.trim().toLowerCase()));

export function matchScope(scope: RuleScope, issue: IssueSnapshot, sourcePageId?: string): ScopeMatch {
  const reasons: string[] = [];
  if (sourcePageId && issue.linkedPageIds.includes(sourcePageId)) reasons.push('issue links the source page');
  const comps = lowerSet(issue.components);
  for (const c of scope.components) if (comps.has(c.toLowerCase())) reasons.push(`component ${c}`);
  const labels = lowerSet(issue.labels);
  for (const l of scope.labels) if (labels.has(l.toLowerCase())) reasons.push(`label ${l}`);
  const text = issueText(issue);
  for (const k of scope.keywords) if (mentions(text, k)) reasons.push(`mentions "${k}"`);
  if (!reasons.length && isGlobalScope(scope)) reasons.push('rule applies to all work');
  return { inScope: reasons.length > 0, reasons: dedupe(reasons) };
}

function dedupe(xs: string[]): string[] {
  return [...new Set(xs)];
}

export function rulesInScope(rules: Rule[], issue: IssueSnapshot): Array<{ rule: Rule; match: ScopeMatch }> {
  const out: Array<{ rule: Rule; match: ScopeMatch }> = [];
  for (const rule of rules) {
    if (rule.status !== 'confirmed') continue;
    const match = matchScope(rule.scope, issue, rule.pageId);
    if (match.inScope) out.push({ rule, match });
  }
  return out;
}
