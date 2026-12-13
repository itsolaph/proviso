import { describe, expect, it } from 'vitest';
import { relatedContext } from '../src/graph';
import { localGraph } from '../src/graph/local';
import { OWNERS_QUERY, PR_QUERY_COUNT, PR_QUERY_DETAILED, issueAri, pageAri, parseOwners, parsePullRequests, teamworkGraph, userIdFromAri } from '../src/graph/twg';
import { emptyContext, GraphQuery } from '../src/graph/types';
import { buildPanel } from '../src/jira/panel-model';
import { formatExplain, formatPlanCheck, formatRules, ruleLine } from '../src/rovo/format';
import { filterRules, planSnapshot, resolveIssueKey, validateRewrite } from '../src/rovo/helpers';
import { DEFAULT_SETTINGS, isRuleSourcePage, normaliseSettings, projectEnabled } from '../src/settings';
import { coerceArgs, disabledProvider, extractJsonObject, structuredCall } from '../src/llm/provider';
import { Violation } from '../src/check/violations';
import { Verdict } from '../src/check/judge';
import { rule } from './helpers';

const Q: GraphQuery = { issueId: '1', issueKey: 'PAY-1', cloudId: 'c', linkedPages: [{ id: '9', title: 'ADR', url: null }], linkedIssues: [], sourcePageIds: ['100', '200'] };

describe('graph', () => {
  it('builds ARIs', () => {
    expect(issueAri('c', '1')).toBe('ari:cloud:jira:c:issue/1');
    expect(pageAri('c', '2')).toBe('ari:cloud:confluence:c:page/2');
    expect(userIdFromAri('ari:cloud:identity::user/abc')).toBe('abc');
    expect(userIdFromAri('nope')).toBeNull();
  });

  it('parses Teamwork Graph responses defensively', () => {
    expect(parsePullRequests({ jiraWorkItemLinkedExternalPullRequests: { edges: [{ node: { __typename: 'ExternalPullRequest', displayName: 'Fix', url: 'u', status: 'OPEN' } }, { node: { __typename: 'X' } }, { node: null }], pageInfo: { hasNextPage: true } } })).toEqual({
      prs: [{ title: 'Fix', url: 'u', status: 'OPEN' }],
      count: 2,
      more: true,
    });
    expect(parsePullRequests(null)).toEqual({ prs: [], count: 0, more: false });
    expect(parseOwners({ confluencePageOwners: { edges: [{ node: { id: 'ari:cloud:identity::user/u1' } }, { node: {} }] } })).toEqual(['u1']);
  });

  it('local graph returns owners and links', async () => {
    const g = localGraph({ owners: async (id) => (id === '100' ? ['o1'] : id === '200' ? null : []) });
    const ctx = await g.related(Q);
    expect(ctx).toMatchObject({ backend: 'local', linkedPages: Q.linkedPages, pullRequests: null, sourcePageOwners: [{ pageId: '100', accountIds: ['o1'] }] });
  });

  it('Teamwork Graph backend: detailed PRs, owners, and count fallback', async () => {
    const calls: string[] = [];
    const twg = teamworkGraph(async (query, vars) => {
      calls.push(query);
      if (query === PR_QUERY_DETAILED) return { data: { jiraWorkItemLinkedExternalPullRequests: { edges: [{ node: { displayName: 'PR 1', url: 'u' } }] } } };
      if (query === OWNERS_QUERY) return vars.id === pageAri('c', '100') ? { data: { confluencePageOwners: { edges: [{ node: { id: 'ari:cloud:identity::user/o2' } }] } } } : { errors: [{}] };
      return { errors: [{}] };
    });
    const ctx = await twg.related(Q);
    expect(ctx.pullRequests).toEqual([{ title: 'PR 1', url: 'u', status: null }]);
    expect(ctx.sourcePageOwners).toEqual([{ pageId: '100', accountIds: ['o2'] }]);

    const countOnly = teamworkGraph(async (query) =>
      query === PR_QUERY_COUNT ? { data: { jiraWorkItemLinkedExternalPullRequests: { edges: [{ node: { __typename: 'ExternalPullRequest' } }] } } } : { errors: [{ message: 'unknown type' }] },
    );
    const c2 = await countOnly.related(Q);
    expect(c2.pullRequests).toBeNull();
    expect(c2.pullRequestCount).toBe(1);
    expect(c2.notes[0]).toContain('count only');
  });

  it('falls back to the local graph and fills missing owners', async () => {
    const local = localGraph({ owners: async () => ['local-owner'] });
    expect((await relatedContext(Q, local, null)).backend).toBe('local');
    const failing = teamworkGraph(async () => ({ errors: [{}] }));
    const ctx = await relatedContext(Q, local, failing);
    expect(ctx.backend).toBe('local');
    expect(ctx.notes[0]).toContain('Teamwork Graph unavailable');
    const partial = { name: 'teamwork-graph' as const, related: async () => ({ ...emptyContext('teamwork-graph'), sourcePageOwners: [{ pageId: '100', accountIds: ['t'] }] }) };
    const merged = await relatedContext(Q, local, partial);
    expect(merged.sourcePageOwners).toEqual([
      { pageId: '100', accountIds: ['t'] },
      { pageId: '200', accountIds: ['local-owner'] },
    ]);
  });
});

const r1 = rule();
const r2 = rule({ key: 'SPEC-004.1', id: '200:SPEC-004.1', pageId: '200', pageTitle: 'SPEC-004: Flags', requires: ['flag*'], signals: [], scope: { components: ['checkout-web'], labels: [], keywords: [] } });
const violation = (r = r1, extra: Partial<Violation> = {}): Violation => ({
  id: `1:${r.id}`, issueId: '1', issueKey: 'PAY-1', ruleId: r.id, ruleKey: r.key, severity: r.severity, status: 'open', verdict: 'violates',
  reason: 'Logs card numbers.', evidence: 'log the card', judgedBy: 'signals', confidence: null, pageVersion: 1, firstSeenAt: 't0', lastCheckedAt: 't1',
  resolvedAt: null, note: null, waiverId: null, ...extra,
});

describe('issue panel model', () => {
  const rules = new Map([r1, r2].map((r) => [r.id, r]));
  const base = {
    issueId: '1', issueKey: 'PAY-1', rules, waivers: [], currentRulesVersion: 3, confirmedRules: 2, siteUrl: 'https://s.atlassian.net', context: null, canAct: true,
    check: { issueId: '1', issueKey: 'PAY-1', projectKey: 'PAY', state: 'done' as const, requestedAt: 'r', checkedAt: 'c', rulesVersion: 2, openBlocking: 1, openWarn: 0, needsReview: 0, error: null,
      results: [{ ruleId: r1.id, verdict: 'violates' as const, judgedBy: 'signals' as const, scopeReasons: ['component payments-api'] }, { ruleId: r2.id, verdict: 'complies' as const, judgedBy: 'signals' as const, scopeReasons: [] }] },
  };

  it('shows violations with quotes, version links, owners and gate message', () => {
    const p = buildPanel({ ...base, violations: [violation(), violation(r2, { status: 'resolved' })], visiblePages: new Set(['100', '200']) });
    expect(p.items).toHaveLength(1);
    expect(p.items[0]).toMatchObject({ quote: r1.quote, scopeReasons: ['component payments-api'], source: { url: 'https://s.atlassian.net/wiki/pages/viewpage.action?pageId=100&pageVersion=1', restricted: false } });
    expect(p.passed.map((x) => x.ruleKey)).toEqual(['SPEC-004.1']);
    expect(p.gateMessage).toBe('Proviso: 1 open blocking violation (ADR-007.1 No PII in payment logs). See the Proviso panel.');
    expect(p.stale).toBe(true);
    expect(p.counts).toMatchObject({ open: 1, passed: 1 });
  });

  it('withholds quotes from restricted pages and shows active and pending waivers with expiry countdown', () => {
    const now = new Date('2026-11-20T12:00:00.000Z');
    const p = buildPanel({
      ...base,
      violations: [violation(r1, { status: 'waived', waiverId: 'w' })],
      waivers: [{ id: 'w', violationId: 'x', issueId: '1', issueKey: 'PAY-1', ruleId: r1.id, ownerAccountId: 'o', reason: 'ok', expiresOn: '2026-12-01', status: 'active', createdBy: 'c', createdAt: 't' }],
      visiblePages: new Set(),
      currentUserId: 'o',
      twoPartyWaivers: true,
      now,
    });
    expect(p.items[0]).toMatchObject({
      quote: null,
      source: { restricted: true, url: null, title: 'Restricted page' },
      waiver: { ownerAccountId: 'o', createdBy: 'c', status: 'active', daysRemaining: 11 },
    });
    expect(p.gateMessage).toBeNull();

    const pending = buildPanel({
      ...base,
      violations: [violation(r1, { status: 'open', waiverId: 'wp' })],
      waivers: [{ id: 'wp', violationId: 'x', issueId: '1', issueKey: 'PAY-1', ruleId: r1.id, ownerAccountId: 'lead', reason: 'waiting', expiresOn: '2026-11-25', status: 'pending', createdBy: 'dev', createdAt: 't' }],
      visiblePages: new Set(['100']),
      currentUserId: 'lead',
      twoPartyWaivers: true,
      now,
    });
    expect(pending.items[0].waiver).toMatchObject({ status: 'pending', ownerAccountId: 'lead', createdBy: 'dev', daysRemaining: 5 });
    expect(pending.gateMessage).toContain('1 open blocking violation');
  });

  it('orders open blocking first and handles never-checked issues', () => {
    const warn = rule({ key: 'W.1', id: '300:W.1', severity: 'warn' });
    const p = buildPanel({ ...base, check: null, rules: new Map([...rules, [warn.id, warn]]), visiblePages: new Set(), violations: [violation(warn), violation(r2, { status: 'needs_review' }), violation()] });
    expect(p.items.map((i) => i.ruleKey)).toEqual(['ADR-007.1', 'W.1', 'SPEC-004.1']);
    expect(p.state).toBe('never');
    expect(p.stale).toBe(false);
  });
});

describe('Rovo formatting and helpers', () => {
  const sources = new Map([
    ['100', { url: 'https://s/v1', visible: true }],
    ['200', { url: null, visible: false }],
  ]);
  const v = (r = r1, verdict: Verdict['verdict'] = 'violates', evidence: string | null = 'log the card'): { verdict: Verdict; rule: typeof r1; scopeReasons: string[] } => ({
    verdict: { ruleId: r.id, verdict, reason: 'because', evidence, judgedBy: 'signals', confidence: null },
    rule: r,
    scopeReasons: [],
  });

  it('formats rules with scope and source visibility', () => {
    expect(ruleLine(r1, sources.get('100')!)).toContain('Source: "ADR-007: No PII in payment logs" v1 https://s/v1');
    expect(ruleLine(r2, sources.get('200')!)).toContain('a page you do not have access to');
    expect(formatRules([], sources, 'x')).toBe('No confirmed Proviso rules match x.');
    expect(formatRules([r1], new Map(), 'component "payments-api"')).toMatch(/^1 confirmed rule match/);
  });

  it('formats plan verdicts with a clear headline, deterministic receipt and compliant direction', () => {
    const blocked = formatPlanCheck(
      {
        verdicts: [{ ...v(), scopeReasons: ['component payments-api'] }, v(r2, 'violates', null)],
        inScope: 2,
        judge: 'signals',
        planText: 'Log the card payload on charge errors',
      },
      sources,
    );
    expect(blocked).toMatch(/^NOT ALLOWED as described: 2 blocking rules/);
    expect(blocked).toMatch(/Receipt: PRV-[0-9A-F]{8} \| Status: BLOCKED \| Blocking: 2 \| Warnings: 0 \| Review: 0 \| Passed: 0 \| In scope: 2/);
    expect(blocked).toContain('Scope match: component payments-api');
    expect(blocked).toContain('Decision record says: "The payments service must not log card numbers."');
    expect(blocked).toContain('To comply, the plan must include: flag*');
    expect(blocked).toContain('Compliant direction:');
    expect(blocked).toContain('Next step: revise the plan before editing files');
    // Same plan + verdicts produces the exact same deterministic receipt id.
    const repeat = formatPlanCheck(
      {
        verdicts: [{ ...v(), scopeReasons: ['component payments-api'] }, v(r2, 'violates', null)],
        inScope: 2,
        judge: 'signals',
        planText: 'Log the card payload on charge errors',
      },
      sources,
    );
    expect(repeat).toBe(blocked);
    const warnRule = rule({ key: 'W.1', id: 'w', severity: 'warn' });
    const warnOut = formatPlanCheck({ verdicts: [v(warnRule)], inScope: 1, judge: 'llm' }, sources);
    expect(warnOut).toMatch(/^Allowed with 1 warning\./);
    expect(warnOut).toContain('Status: WARN');
    const reviewOut = formatPlanCheck({ verdicts: [v(r1, 'needs_review', null)], inScope: 1, judge: 'llm' }, sources);
    expect(reviewOut).toMatch(/^No violation found, but/);
    expect(reviewOut).toContain('Status: NEEDS_REVIEW');
    const okOut = formatPlanCheck({ verdicts: [v(r1, 'complies', null)], inScope: 1, judge: 'llm' }, sources);
    expect(okOut).toMatch(/^Allowed: the plan complies with all 1 rule in scope\./);
    expect(okOut).toContain('Status: ALLOWED');
    expect(formatPlanCheck({ verdicts: [], inScope: 0, judge: 'signals' }, sources)).toMatch(/^Allowed: no confirmed rules apply/);
  });

  it('explains blocked, pending-waiver, waived and clean issues', () => {
    const rules = new Map([[r1.id, r1]]);
    const text = formatExplain('PAY-1', [violation(r1, { note: 'n' })], rules, sources, '2026-11-02');
    expect(text).toMatch(/^PAY-1 is BLOCKED by the Proviso ship gate: 1 open blocking violation\./);
    expect(text).toContain('To unblock');
    expect(text).toContain('two-party risk waiver');
    expect(text).toContain('Note: n');

    const pendingExplain = formatExplain(
      'PAY-1',
      [violation(r1, { waiverId: 'wp' })],
      rules,
      sources,
      '2026-11-02',
      [{ id: 'wp', violationId: '1:100:ADR-007.1', issueId: '1', issueKey: 'PAY-1', ruleId: r1.id, ownerAccountId: 'lead-1', reason: 'hotfix', expiresOn: '2026-11-12', status: 'pending', createdBy: 'dev-1', createdAt: 't' }],
    );
    expect(pendingExplain).toContain('Waiver: PENDING second approval (requested by dev-1, awaiting lead-1, expires 2026-11-12)');

    const waivedExplain = formatExplain(
      'PAY-3',
      [violation(r1, { status: 'waived', waiverId: 'wa' })],
      rules,
      sources,
      'x',
      [{ id: 'wa', violationId: '3:100:ADR-007.1', issueId: '3', issueKey: 'PAY-3', ruleId: r1.id, ownerAccountId: 'lead-1', reason: 'approved for beta', expiresOn: '2026-11-12', status: 'active', createdBy: 'dev-1', createdAt: 't' }],
    );
    expect(waivedExplain).toMatch(/^PAY-3 is not blocked/);
    expect(waivedExplain).toContain('Waiver: ACTIVE (owner lead-1, expires 2026-11-12): approved for beta');

    expect(formatExplain('PAY-2', [], rules, sources, null)).toContain('has not been checked');
    expect(formatExplain('PAY-4', [violation(rule({ id: 'gone' }))], new Map(), sources, 'x')).toContain('rule removed');
  });

  it('resolves issue keys safely, preferring valid input over context', () => {
    expect(resolveIssueKey({ issueKey: 'pay-12' })).toBe('PAY-12');
    expect(resolveIssueKey({ issueKey: 'DROP TABLE', context: { jira: { issueKey: 'PAY-3' } } })).toBe('PAY-3');
    expect(resolveIssueKey({ context: { jira: { issueKey: 7 } } })).toBeNull();
    expect(resolveIssueKey({})).toBeNull();
  });

  it('filters rules and builds plan snapshots', () => {
    const rules = [r1, r2];
    expect(filterRules(rules, { component: 'PAYMENTS-API' }).map((r) => r.key)).toEqual(['ADR-007.1']);
    expect(filterRules(rules, { label: 'pii' })).toEqual([]);
    expect(filterRules(rules, { keyword: 'card' }).map((r) => r.key)).toEqual(['ADR-007.1', 'SPEC-004.1']);
    expect(filterRules(rules, {})).toHaveLength(2);
    expect(planSnapshot({ plan: 'hi' })).toBeNull();
    expect(planSnapshot({ plan: 'Add retries to card-gateway\nmore', components: 'card-gateway, payments-api', labels: 'x' })).toMatchObject({
      summary: 'Add retries to card-gateway',
      components: ['card-gateway', 'payments-api'],
      labels: ['x'],
    });
  });

  it('validates rewrite proposals', () => {
    expect(validateRewrite({ summary: 'Log intent ids', description: 'Log only the payment intent id.', changes: ['a', 3] })).toEqual({ summary: 'Log intent ids', description: 'Log only the payment intent id.', changes: ['a'] });
    expect(validateRewrite({ summary: 'x', description: 'y' })).toBe('rewrite too short');
    expect(validateRewrite(null)).toBe('missing summary or description');
  });
});

describe('settings and provider helpers', () => {
  it('normalises settings', () => {
    expect(normaliseSettings(null)).toEqual(DEFAULT_SETTINGS);
    const s = normaliseSettings({ labels: ['ADR', ' bad label ', 'adr'], projectKeys: ['pay', '1bad'], model: 'gpt', llmJudgement: false, teamworkGraph: 'yes' });
    expect(s).toMatchObject({ labels: ['adr'], projectKeys: ['PAY'], model: DEFAULT_SETTINGS.model, llmJudgement: false, teamworkGraph: false });
    expect(normaliseSettings({ labels: [] }).labels).toEqual(DEFAULT_SETTINGS.labels);
    expect(isRuleSourcePage(['ADR'], s)).toBe(true);
    expect(projectEnabled('pay', s)).toBe(true);
    expect(projectEnabled('OPS', s)).toBe(false);
    expect(projectEnabled('OPS', DEFAULT_SETTINGS)).toBe(true);
  });

  it('extracts JSON from prose and fenced blocks', () => {
    expect(extractJsonObject('Here: ```json\n{"a": {"b": "}"}}\n``` done')).toEqual({ a: { b: '}' } });
    expect(extractJsonObject('x {"a": "esc\\"aped"} y')).toEqual({ a: 'esc"aped' });
    expect(extractJsonObject('no json')).toBeUndefined();
    expect(extractJsonObject('{"a": ')).toBeUndefined();
    expect(extractJsonObject('{bad json}')).toBeUndefined();
    expect(coerceArgs('{"x":1}')).toEqual({ x: 1 });
    expect(coerceArgs({ y: 2 })).toEqual({ y: 2 });
  });

  it('never throws from structuredCall, even when disabled', async () => {
    const res = await structuredCall(disabledProvider, { system: '', user: '', tool: { name: 't', description: '', parameters: {} }, maxTokens: 10 }, () => 'x');
    expect(res).toEqual({ ok: false, reason: 'llm error: LLM disabled', attempts: 2 });
  });
});
