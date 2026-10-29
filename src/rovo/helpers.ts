/**
 * Pure helpers for the Rovo actions: input validation, rule filtering, plan snapshots, rewrite validation.
 */
import { IssueSnapshot, mentions } from '../check/scope';
import type { ToolSpec } from '../llm/provider';
import type { Rule } from '../rules/schema';

export interface ActionPayload {
  [input: string]: unknown;
  context?: { jira?: { issueKey?: string | number; projectKey?: string } };
}

const ISSUE_KEY_RE = /^[A-Z][A-Z0-9_]{0,9}-\d{1,9}$/;
export const MAX_PLAN = 8000;

export function resolveIssueKey(payload: ActionPayload): string | null {
  const fromContext = payload.context?.jira?.issueKey;
  const input = typeof payload.issueKey === 'string' ? payload.issueKey.trim().toUpperCase() : '';
  if (input && ISSUE_KEY_RE.test(input)) return input;
  if (fromContext !== undefined && ISSUE_KEY_RE.test(String(fromContext))) return String(fromContext);
  return null;
}

export const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
export const list = (v: unknown) =>
  text(v, 500)
    .split(/[,;\n]/)
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 20);

export function filterRules(rules: Rule[], f: { component?: string; label?: string; keyword?: string }): Rule[] {
  return rules.filter((r) => {
    if (f.component && !r.scope.components.some((c) => c.toLowerCase() === f.component!.toLowerCase()) && !mentions(r.statement, f.component)) return false;
    if (f.label && !r.scope.labels.some((l) => l.toLowerCase() === f.label!.toLowerCase())) return false;
    if (f.keyword) {
      const hay = [r.statement, r.quote, ...r.scope.keywords, ...r.scope.components].join(' ');
      if (!mentions(hay, f.keyword) && !hay.toLowerCase().includes(f.keyword.toLowerCase())) return false;
    }
    return true;
  });
}

export function planSnapshot(payload: ActionPayload): IssueSnapshot | null {
  const plan = text(payload.plan, MAX_PLAN);
  if (plan.length < 5) return null;
  return {
    id: 'plan',
    key: 'PLAN',
    projectKey: '',
    summary: text(payload.title, 200) || plan.split('\n')[0].slice(0, 200),
    description: plan,
    components: list(payload.components ?? payload.component),
    labels: list(payload.labels),
    linkedPageIds: [],
    linkedPageTitles: [],
  };
}

export const REWRITE_TOOL: ToolSpec = {
  name: 'propose_rewrite',
  description: 'Propose a compliant version of the work item.',
  parameters: {
    type: 'object',
    additionalProperties: false,
    required: ['summary', 'description', 'changes'],
    properties: {
      summary: { type: 'string' },
      description: { type: 'string' },
      changes: { type: 'array', items: { type: 'string' }, description: 'One line per change and the rule it satisfies.' },
    },
  },
};

export function validateRewrite(args: unknown): { summary: string; description: string; changes: string[] } | string {
  const a = args as Record<string, unknown> | null;
  if (!a || typeof a.summary !== 'string' || typeof a.description !== 'string') return 'missing summary or description';
  if (a.summary.trim().length < 5 || a.description.trim().length < 10) return 'rewrite too short';
  const changes = Array.isArray(a.changes) ? a.changes.filter((c): c is string => typeof c === 'string').slice(0, 10) : [];
  return { summary: a.summary.trim().slice(0, 255), description: a.description.trim().slice(0, 4000), changes };
}
