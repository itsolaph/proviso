/**
 * Plain-text renderers for Rovo actions / MCP tools (pure). Output is Markdown-ish text that both the Rovo
 * agent and third-party coding agents can quote directly.
 */
import type { Verdict } from '../check/judge';
import type { Violation } from '../check/violations';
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
  if (!rules.length) return `No confirmed Tripwire rules match ${filterText}.`;
  const body = rules.map((r) => ruleLine(r, sources.get(r.pageId) ?? { url: null, visible: false })).join('\n');
  return `${rules.length} confirmed rule${rules.length === 1 ? '' : 's'} match ${filterText}:\n${body}`;
}

export interface PlanResult {
  verdicts: Array<{ verdict: Verdict; rule: Rule; scopeReasons: string[] }>;
  inScope: number;
  judge: 'llm' | 'signals';
}

export function formatPlanCheck(r: PlanResult, sources: Map<string, Source>): string {
  const blocking = r.verdicts.filter((v) => v.verdict.verdict === 'violates' && v.rule.severity === 'block');
  const warnings = r.verdicts.filter((v) => v.verdict.verdict === 'violates' && v.rule.severity === 'warn');
  const review = r.verdicts.filter((v) => v.verdict.verdict === 'needs_review');
  const ok = r.verdicts.filter((v) => v.verdict.verdict === 'complies' || v.verdict.verdict === 'not_applicable');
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
  const section = (title: string, list: PlanResult['verdicts']) =>
    list.length
      ? `\n${title}:\n${list
          .map(({ verdict, rule }) => {
            const src = sources.get(rule.pageId) ?? { url: null, visible: false };
            const lines = [ruleLine(rule, src), `  Why: ${verdict.reason}`];
            if (verdict.evidence) lines.push(`  In your plan: "${verdict.evidence}"`);
            if (src.visible) lines.push(`  Decision record says: "${rule.quote}"`);
            if (rule.requires.length && verdict.verdict === 'violates') lines.push(`  To comply, the plan must include: ${rule.requires.map((x) => x.replace(/_/g, ' ')).join(' or ')}`);
            return lines.join('\n');
          })
          .join('\n')}`
      : '';
  return [
    head,
    section('Blocking', blocking),
    section('Warnings', warnings),
    section('Needs human review', review),
    ok.length ? `\nPassed: ${ok.map((v) => v.rule.key).join(', ')}` : '',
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
): string {
  const active = violations.filter((v) => v.status !== 'resolved');
  const blocking = active.filter((v) => (v.status === 'open' || v.status === 'fix_claimed') && v.severity === 'block');
  if (!checkedAt && !active.length) return `${issueKey} has not been checked by Tripwire yet. Open the Tripwire panel on the issue and click Re-check.`;
  const head = blocking.length
    ? `${issueKey} is BLOCKED by the Tripwire ship gate: ${blocking.length} open blocking violation${blocking.length === 1 ? '' : 's'}.`
    : `${issueKey} is not blocked by Tripwire.`;
  const items = active.map((v) => {
    const rule = rules.get(v.ruleId);
    const src = rule ? sources.get(rule.pageId) ?? { url: null, visible: false } : { url: null, visible: false };
    const lines = [`- ${v.ruleKey} (${v.status.replace('_', ' ')}, ${v.severity === 'block' ? 'blocking' : 'warning'}): ${rule?.statement ?? 'rule removed'}`];
    lines.push(`  Why: ${v.reason}`);
    if (v.evidence) lines.push(`  Issue text: "${v.evidence}"`);
    if (rule && src.visible) lines.push(`  Source: "${rule.quote}" from "${rule.pageTitle}" v${rule.pageVersion}${src.url ? ` ${src.url}` : ''}`);
    if (v.note) lines.push(`  Note: ${v.note}`);
    return lines.join('\n');
  });
  const fix = blocking.length
    ? '\nTo unblock: change the work so it complies and use "Mark fixed" (a re-check confirms it), or record an accepted risk with an owner and an expiry date in the Tripwire panel.'
    : '';
  return [head, ...items, fix, checkedAt ? `\nLast checked ${checkedAt}.` : ''].filter(Boolean).join('\n');
}
