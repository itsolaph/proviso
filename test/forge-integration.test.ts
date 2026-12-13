/**
 * Resolvers, Rovo actions, event handlers and the sample-workspace seeder, with the Forge runtime mocked at the
 * module boundary: product HTTP goes to FakeHttp, storage is SQLite, queues are recorded.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeHttp } from './fake-http';
import { makeDeps } from './helpers';
import type { Deps } from '../src/ports';

const h = vi.hoisted(() => ({
  deps: null as unknown as Deps,
  user: null as unknown as FakeHttp,
  app: null as unknown as FakeHttp,
  pages: [] as unknown[],
  migrations: 0,
  twg: vi.fn(),
}));

vi.mock('../src/forge/runtime', () => ({ appDeps: () => h.deps }));
vi.mock('../src/forge/http', async (orig) => ({ ...(await orig<typeof import('../src/forge/http')>()), asUser: () => h.user, asApp: () => h.app }));
vi.mock('../src/forge/queue', async (orig) => ({
  ...(await orig<typeof import('../src/forge/queue')>()),
  forgeQueue: {
    enqueueChecks: (items: unknown[]) => h.deps.queue.enqueueChecks(items as never),
    enqueuePage: async (j: unknown) => void h.pages.push(j),
    enqueueMigration: async () => void h.pages.push({ kind: 'migrate' }),
  },
}));
vi.mock('../src/storage/forge-sql', () => ({ forgeDb: null, runMigrations: async () => void h.migrations++ }));
vi.mock('@forge/llm', () => ({ chat: vi.fn() }));
vi.mock('@forge/resolver', () => ({
  default: class {
    defs: Record<string, (req: unknown) => unknown> = {};
    define(name: string, fn: (req: unknown) => unknown) {
      this.defs[name] = fn;
    }
    getDefinitions() {
      return this.defs;
    }
  },
}));
vi.mock('@forge/api', async (orig) => ({ ...(await orig<typeof import('@forge/api')>()), default: { asUser: () => ({ requestTeamworkGraph: h.twg }) } }));

import * as panel from '../src/resolvers/issue-panel';
import * as confluence from '../src/resolvers/confluence';
import * as admin from '../src/resolvers/admin';
import * as actions from '../src/rovo/actions';
import * as events from '../src/events/handlers';
import * as repo from '../src/storage/repo';
import { saveSettings } from '../src/settings';
import { SAMPLE_ISSUES, SAMPLE_PAGES } from '../src/seed/content';
import { loadSeed } from '../src/seed/run';

type Defs = Record<string, (req: unknown) => Promise<{ ok: boolean; data?: any; error?: string; fieldErrors?: Record<string, string> }>>; // eslint-disable-line @typescript-eslint/no-explicit-any
const P = panel.handler as unknown as Defs;
const C = confluence.handler as unknown as Defs;
const A = admin.handler as unknown as Defs;

const ACCOUNT = '5b10ac8d82e05b22cc7d4ef5';
const APPROVER = '7a20bd9e93f16c33dd8e5fa6';
const SITE = 'https://example.atlassian.net';

/** A fake Jira + Confluence site that implements just enough REST for the seeder, panels and actions. */
function fakeSite(ctx: Awaited<ReturnType<typeof makeDeps>>, opts: { admin?: boolean; browse?: boolean; edit?: boolean; canEditPage?: boolean } = {}) {
  const { admin: isAdmin = true, browse = true, edit = true, canEditPage = true } = opts;
  let nextPage = 100;
  let nextIssue = 5000;
  let nextComp = 1;
  const http = new FakeHttp()
    .on('jira', 'GET', /^\/rest\/api\/3\/serverInfo$/, { body: { baseUrl: SITE } })
    .on('jira', 'GET', /^\/rest\/api\/3\/mypermissions\?permissions=ADMINISTER$/, { body: { permissions: { ADMINISTER: { havePermission: isAdmin } } } })
    .on('jira', 'GET', /^\/rest\/api\/3\/mypermissions\?issueId=/, { body: { permissions: { BROWSE_PROJECTS: { havePermission: browse }, EDIT_ISSUES: { havePermission: edit } } } })
    .on('jira', 'GET', /^\/rest\/api\/3\/project\/PAY$/, (_m) => (ctx.jira.issues.size ? { body: { id: '10000', issueTypes: [{ id: '10001', name: 'Task' }] } } : { status: 404 }))
    .on('jira', 'POST', /^\/rest\/api\/3\/project$/, (_m, b) => ({ status: 201, body: { id: 10000, key: (b as { key: string }).key } }))
    .on('jira', 'POST', /^\/rest\/api\/3\/component$/, { status: 201, body: { id: String(nextComp++) } })
    .on('jira', 'GET', /^\/rest\/api\/3\/issue\/createmeta\/PAY\/issuetypes$/, { body: { issueTypes: [{ id: '10002', name: 'Subtask', subtask: true }, { id: '10001', name: 'Task' }] } })
    .on('jira', 'POST', /^\/rest\/api\/3\/issue$/, (_m, b) => {
      const f = (b as { fields: { summary: string; description: unknown; labels: string[]; components: Array<{ id: string }> } }).fields;
      const id = String(nextIssue++);
      const key = `PAY-${Number(id) - 4999}`;
      const sample = SAMPLE_ISSUES.find((s) => s.summary === f.summary)!;
      ctx.jira.add({ id, key, projectKey: 'PAY', summary: f.summary, description: sample.description, components: [sample.component], labels: f.labels, linkedPageIds: [], linkedPageTitles: [] });
      return { status: 201, body: { id, key } };
    })
    .on('jira', 'POST', /\/remotelink$/, { status: 201, body: {} })
    .on('jira', 'GET', /^\/rest\/api\/3\/issue\/(\d+|PAY-\d+)\?fields=/, (m) => {
      const i = ctx.jira.issues.get(m[1]) ?? [...ctx.jira.issues.values()].find((x) => x.key === m[1]);
      return i ? { body: { id: i.id, key: i.key, fields: { summary: i.summary, description: i.description, components: i.components.map((name) => ({ name })), labels: i.labels, project: { key: 'PAY' }, issuelinks: [] } } } : { status: 404 };
    })
    .on('jira', 'GET', /\/remotelink$/, { body: [] })
    .on('jira', 'GET', /workflows\/capabilities/, { body: { forgeRules: [] } })
    .on('jira', 'DELETE', /^\/rest\/api\/3\/project\/PAY/, { status: 204 })
    .on('jira', 'GET', /^\/rest\/api\/3\/search\/jql/, () => ({ body: { issues: [...ctx.jira.issues.values()].map((i) => ({ id: i.id, key: i.key })) } }))
    .on('confluence', 'GET', /^\/wiki\/rest\/api\/space\/TWDEMO$/, () => (ctx.confluence.pages.size ? { body: {} } : { status: 404 }))
    .on('confluence', 'POST', /^\/wiki\/rest\/api\/space$/, { body: { key: 'TWDEMO' } })
    .on('confluence', 'GET', /^\/wiki\/api\/v2\/spaces\?keys=TWDEMO$/, { body: { results: [{ id: '77' }] } })
    .on('confluence', 'POST', /^\/wiki\/api\/v2\/pages$/, (_m, b) => {
      const body = b as { title: string; body: { value: string } };
      const id = String(nextPage++);
      const sample = SAMPLE_PAGES.find((p) => p.title === body.title)!;
      ctx.confluence.pages.set(id, { id, title: body.title, spaceKey: 'TWDEMO', version: 1, storage: body.body.value, labels: [sample.label] });
      return { body: { id } };
    })
    .on('confluence', 'POST', /\/label$/, { body: {} })
    .on('confluence', 'GET', /^\/wiki\/api\/v2\/pages\/(\d+)$/, (m) => {
      const p = ctx.confluence.pages.get(m[1]);
      return p ? { body: { id: p.id, title: p.title, spaceId: '77', ownerId: ACCOUNT, version: { number: p.version } } } : { status: 404 };
    })
    .on('confluence', 'GET', /^\/wiki\/api\/v2\/pages\/(\d+)\/labels/, (m) => ({ body: { results: (ctx.confluence.pages.get(m[1])?.labels ?? []).map((name) => ({ name })) } }))
    .on('confluence', 'POST', /permission\/check$/, { body: { hasPermission: canEditPage } })
    .on('confluence', 'DELETE', /^\/wiki\/rest\/api\/space\/TWDEMO$/, { status: 202 })
    .on('confluence', 'GET', /^\/wiki\/rest\/api\/content\/search\?/, () => ({ body: { results: [...ctx.confluence.pages.keys()].map((id) => ({ id })) } }));
  return http;
}

const req = (payload: Record<string, unknown> = {}, extension: Record<string, unknown> = {}, accountId = ACCOUNT) => ({ payload, context: { accountId, cloudId: 'cloud', extension } });

async function seedAll() {
  const ctx = await makeDeps();
  await saveSettings(ctx.db, { llmJudgement: false });
  h.deps = ctx.deps;
  h.user = fakeSite(ctx);
  h.app = h.user;
  h.pages = [];
  let view: any; // eslint-disable-line @typescript-eslint/no-explicit-any
  for (let i = 0; i < 10; i++) {
    const res = await A.seedNext(req());
    expect(res.ok).toBe(true);
    view = res.data;
    if (view.complete) break;
  }
  return { ctx, view };
}

beforeEach(() => {
  h.twg.mockReset();
});

describe('sample workspace via the admin resolvers', () => {
  it('creates everything, checks the issues, and falls back to manual gate setup when needed', async () => {
    const { ctx, view } = await seedAll();
    expect(view.complete).toBe(true);
    expect(view.heroIssueKey).toBe('PAY-1');
    expect(view.steps.map((s: { id: string; state: string }) => `${s.id}:${s.state}`)).toEqual([
      'space:done', 'pages:done', 'rules:done', 'project:done', 'issues:done', 'checks:done', 'gate:error',
    ]);
    expect(view.steps.find((s: { id: string }) => s.id === 'checks').detail).toBe('9 work items checked, 4 blocked by the ship gate.');
    expect(view.steps.find((s: { id: string }) => s.id === 'gate').detail).toContain('Add the validator manually');
    expect((await repo.rulesByStatus(ctx.db, ['confirmed'])).length).toBe(5);
    expect(ctx.jira.property('5000')?.open).toBe(1);
    // Calling again is a no-op.
    expect((await A.seedNext(req())).data.complete).toBe(true);

    const data = (await A.getAdmin(req())).data;
    expect(data.stats).toMatchObject({ checked: 9, blocked: 4, rules: { confirmed: 5, proposed: 1 } });
    expect(data.settings.projectKeys).toEqual(['PAY']);
    expect(data.rules[0].url).toContain(SITE);

    const retry = await A.seedRetry(req({ step: 'gate' }));
    expect(retry.data.steps.find((s: { id: string }) => s.id === 'gate').state).toBe('pending');
    expect((await A.seedRetry(req({ step: 'nope' }))).ok).toBe(false);

    const reset = await A.seedReset(req());
    expect(reset.data.log).toEqual(['Deleted project PAY.', 'Deleting space TWDEMO (runs in the background).', 'Removed sample rules, violations, waivers and check history.']);
    expect(await repo.rulesByStatus(ctx.db, ['confirmed', 'proposed'])).toEqual([]);
    expect((await loadSeed(ctx.deps)).steps).toEqual({});
    expect((await A.getAdmin(req())).data.settings.projectKeys).toEqual([]);
  });

  it('queues checks instead when LLM judgement is on', async () => {
    const ctx = await makeDeps();
    h.deps = ctx.deps;
    h.user = h.app = fakeSite(ctx);
    for (let i = 0; i < 7; i++) await A.seedNext(req());
    expect(ctx.queue.items).toHaveLength(9);
    expect((await repo.getIssueCheck(ctx.db, '5000'))?.state).toBe('queued');
  });

  it('refuses non-admins and validates input', async () => {
    const ctx = await makeDeps();
    h.deps = ctx.deps;
    h.user = h.app = fakeSite(ctx, { admin: false });
    expect(await A.getAdmin(req())).toEqual({ ok: false, error: 'Only Jira administrators can manage Proviso.' });
    h.user = h.app = fakeSite(ctx);
    expect((await A.installGate(req({ projectKey: 'not a key!' }))).error).toContain('Enter a project key');
    expect((await A.getAdmin({ payload: {}, context: {} })).error).toBe('Sign in to use Proviso.');
  });

  it('saves settings, rescans pages, re-checks issues and reports gate setup', async () => {
    const { ctx } = await seedAll();
    const saved = await A.saveSettings(req({ settings: { labels: ['adr'], llmJudgement: true } }));
    expect(saved.data).toMatchObject({ labels: ['adr'], llmJudgement: true });
    expect((await A.rescanPages(req())).data.queued).toBe(4);
    expect(h.pages).toHaveLength(4);
    ctx.queue.items = [];
    expect((await A.recheckAll(req())).data.queued).toBe(9);
    const gate = await A.installGate(req({ projectKey: 'pay' }));
    expect(gate.data.ok).toBe(false);
    expect((await repo.getSetting(ctx.db, 'gate_last_result', ''))).toContain('PAY:');
  });
});

describe('issue panel resolvers', () => {
  const ext = { issue: { id: '5000', key: 'PAY-1' }, project: { key: 'PAY' } };

  it('shows the blocking violation with quote, link, owner and context', async () => {
    await seedAll();
    const res = await P.getPanel(req({ withContext: true }, ext));
    expect(res.ok).toBe(true);
    const d = res.data;
    expect(d.gateMessage).toBe('Proviso: 1 open blocking violation (ADR-007.1 No PII in payments service logs). See the Proviso panel.');
    expect(d.items[0]).toMatchObject({ ruleKey: 'ADR-007.1', ownerAccountIds: [ACCOUNT], source: { url: `${SITE}/wiki/pages/viewpage.action?pageId=100&pageVersion=1` } });
    expect(d.context.backend).toBe('local');
    expect(d.canAct).toBe(true);
  });

  it('uses Teamwork Graph when the flag is on and falls back when it fails', async () => {
    const { ctx } = await seedAll();
    await saveSettings(ctx.db, { teamworkGraph: true, llmJudgement: false });
    h.twg.mockResolvedValue({ json: async () => ({ errors: [{ message: 'not allowlisted' }] }) });
    const d = (await P.getPanel(req({ withContext: true }, ext))).data;
    expect(h.twg).toHaveBeenCalled();
    expect(d.context.backend).toBe('local');
    expect(d.context.notes[0]).toContain('Teamwork Graph unavailable');
  });

  it('runs the two-party waiver flow and mark fixed through resolvers', async () => {
    const { ctx } = await seedAll();
    const violationId = '5000:100:ADR-007.1';
    const selfAttempt = await P.acceptRisk(req({ violationId, ownerAccountId: ACCOUNT, reason: 'Redaction ships in the next release.', expiresOn: '2026-11-10' }, ext));
    expect(selfAttempt.ok).toBe(false);
    expect(selfAttempt.fieldErrors).toHaveProperty('owner');

    const bad = await P.acceptRisk(req({ violationId, ownerAccountId: APPROVER, reason: 'no', expiresOn: '2026-11-10' }, ext));
    expect(bad.ok).toBe(false);
    expect(bad.fieldErrors).toHaveProperty('reason');

    const pending = await P.acceptRisk(req({ violationId, ownerAccountId: APPROVER, reason: 'Redaction ships in the next release.', expiresOn: '2026-11-10' }, ext));
    expect(pending.ok).toBe(true);
    expect(pending.data).toMatchObject({ expiresOn: '2026-11-10', status: 'pending' });
    expect(ctx.jira.property('5000')?.open).toBe(1);

    // Requester cannot self-approve; designated risk owner approves and opens the gate.
    const selfApprove = await P.approveWaiver(req({ violationId }, ext, ACCOUNT));
    expect(selfApprove.ok).toBe(false);
    const approved = await P.approveWaiver(req({ violationId }, ext, APPROVER));
    expect(approved.ok).toBe(true);
    expect(approved.data.status).toBe('active');
    expect(ctx.jira.property('5000')?.open).toBe(0);

    expect((await P.revokeWaiver(req({ violationId }, ext))).ok).toBe(true);
    expect(ctx.jira.property('5000')?.open).toBe(1);

    // Pending requests can also be declined cleanly.
    expect((await P.acceptRisk(req({ violationId, ownerAccountId: APPROVER, reason: 'Temporary exception for hotfix.', expiresOn: '2026-11-10' }, ext))).ok).toBe(true);
    expect((await P.declineWaiver(req({ violationId }, ext, APPROVER))).ok).toBe(true);

    expect((await P.markFixed(req({ violationId }, ext))).ok).toBe(true);
    expect((await P.recheck(req({}, ext))).data.queued).toBe(true);
    expect((await repo.getIssueCheck(ctx.db, '5000'))?.state).toBe('queued');
  });

  it('enforces issue permissions and product context', async () => {
    const { ctx } = await seedAll();
    h.user = fakeSite(ctx, { browse: false, edit: false });
    expect((await P.getPanel(req({}, ext))).error).toBe('You do not have permission to view this issue.');
    expect((await P.recheck(req({}, ext))).error).toBe('You do not have permission to view this issue.');
    h.user = fakeSite(ctx, { edit: false });
    expect((await P.markFixed(req({ violationId: 'x' }, ext))).error).toBe('You need permission to edit this issue.');
    expect((await P.getPanel(req({}, {}))).error).toBe('Open this panel from a Jira issue.');
  });

  it('computes the context badge', async () => {
    const { ctx } = await seedAll();
    expect(await panel.issueContextProperties({ extension: { issue: { id: '5000' } } })).toEqual({ status: { type: 'lozenge', value: { label: '1 blocking', type: 'removed' } } });
    expect((await panel.issueContextProperties({ extension: { issue: { id: '5001' } } })).status.value.label).toBe('Clear');
    expect((await panel.issueContextProperties({ extension: { issue: { id: '5008' } } })).status.value.label).toBe('Warnings');
    expect((await panel.issueContextProperties({})).status.value.label).toBe('Not checked');
    expect((await panel.issueContextProperties({ extension: { issue: { id: '999' } } })).status.value.label).toBe('Not checked');
    void ctx;
  });
});

describe('Confluence byline resolvers', () => {
  const ext = { content: { id: '103', type: 'page' } };

  it('lists rules by status with diffs and review rights', async () => {
    await seedAll();
    const d = (await C.getPageRules(req({}, ext))).data;
    expect(d).toMatchObject({ pageId: '103', isSource: true, canReview: true, extraction: { status: 'extracted', version: 1 } });
    expect(d.rules.map((r: { key: string; status: string }) => `${r.key}:${r.status}`)).toEqual(['SPEC-004.2:proposed', 'SPEC-004.1:confirmed']);
    expect(d.rules[1].openViolations).toBe(1);
  });

  it('confirms, edits and rejects rules, and queues extraction', async () => {
    const { ctx } = await seedAll();
    const confirm = await C.reviewRule(req({ ruleId: '103:SPEC-004.2', action: 'confirm' }, ext));
    expect(confirm.data.status).toBe('confirmed');
    const edit = await C.reviewRule(req({ ruleId: '103:SPEC-004.2', action: 'edit', edits: { severity: 'block', signals: ['chang* wording'] } }, ext));
    expect(edit.data).toMatchObject({ severity: 'block', signals: ['chang* wording'] });
    expect((await C.reviewRule(req({ ruleId: '100:ADR-007.1', action: 'reject' }, ext))).error).toContain('does not belong');
    expect((await C.reviewRule(req({ ruleId: '103:SPEC-004.2', action: 'explode' }, ext))).error).toBe('Unknown action.');
    expect((await C.extractPage(req({}, ext))).data.queued).toBe(true);
    expect(h.pages.at(-1)).toMatchObject({ pageId: '103', force: true });
    h.user = h.app = fakeSite(ctx, { canEditPage: false });
    expect((await C.reviewRule(req({ ruleId: '103:SPEC-004.2', action: 'reject' }, ext))).error).toContain('Only people who can edit this page');
    expect((await C.extractPage(req({}, ext))).error).toContain('Only people who can edit this page');
  });

  it('hides rules from people who cannot see the page and builds byline titles', async () => {
    await seedAll();
    expect((await C.getPageRules(req({}, { content: { id: '999' } }))).error).toBe('You do not have permission to view this page.');
    expect(await confluence.bylineProperties({ extension: { content: { id: '103' } } })).toEqual({
      title: 'Proviso · 1 rule enforced · 1 to review',
      tooltip: 'Review the rules Proviso extracted from this page',
    });
    expect((await confluence.bylineProperties({ extension: { content: { id: '999' } } })).title).toBe('Proviso');
    expect((await confluence.bylineProperties({})).title).toBe('Proviso');
  });
});

describe('Rovo actions / MCP tools', () => {
  it('explains a blocked issue with the decision record quote', async () => {
    await seedAll();
    const text = await actions.explainIssueAction({ issueKey: 'PAY-1' }, { principal: { accountId: ACCOUNT } });
    expect(text).toMatch(/^PAY-1 is BLOCKED/);
    expect(text).toContain('Source: "The payments service must never write cardholder data');
    expect(await actions.explainIssueAction({}, {})).toContain('Tell me which work item');
    expect(await actions.explainIssueAction({ issueKey: 'NOPE-1' }, {})).toContain('could not find NOPE-1');
  });

  it('checks a plan before coding and returns a structured verdict receipt', async () => {
    await seedAll();
    const bad = await actions.checkPlanAction({ plan: 'Retry card processor timeouts immediately in a tight loop.', components: 'card-gateway' });
    expect(bad).toMatch(/^NOT ALLOWED as described: 1 blocking rule would be violated\./);
    expect(bad).toMatch(/Receipt: PRV-[0-9A-F]{8} \| Status: BLOCKED/);
    expect(bad).toContain('PM-031.1');
    expect(bad).toContain('Compliant direction:');
    const ok = await actions.checkPlanAction({ plan: 'Retry processor timeouts with exponential backoff from 500 ms with jitter.', components: 'card-gateway' });
    expect(ok).toMatch(/^Allowed: the plan complies/);
    expect(ok).toMatch(/Receipt: PRV-[0-9A-F]{8} \| Status: ALLOWED/);
    expect(await actions.checkPlanAction({ plan: 'x' })).toContain('Describe the change');
  });

  it('lists rules and proposes rewrites', async () => {
    await seedAll();
    expect(await actions.getRulesAction({ component: 'checkout-web' })).toMatch(/^1 confirmed rule match component "checkout-web"/);
    const rewrite = await actions.proposeRewriteAction({ issueKey: 'PAY-7' }, { principal: { accountId: ACCOUNT } });
    expect(rewrite).toContain('PAY-7 breaks these rules');
    expect(rewrite).toContain('must mention: flag*|toggle*|dark_launch|launchdarkly');
    expect(await actions.proposeRewriteAction({ issueKey: 'PAY-2' }, {})).toContain('no open Proviso violations');
  });

  it('falls back to app reads with an explicit permission check when asUser fails', async () => {
    const { ctx } = await seedAll();
    h.user = new FakeHttp(); // every user call fails (no consent entry)
    h.app = fakeSite(ctx).on('jira', 'POST', /permissions\/check$/, { body: { projectPermissions: [{ permission: 'BROWSE_PROJECTS', issues: [5000] }] } });
    const text = await actions.explainIssueAction({ issueKey: 'PAY-1' }, { principal: { accountId: ACCOUNT } });
    expect(text).toMatch(/^PAY-1 is BLOCKED/);
    expect(text).not.toContain('Source: "'); // quotes withheld: visibility could not be proven
    expect(await actions.explainIssueAction({ issueKey: 'PAY-2' }, { principal: { accountId: ACCOUNT } })).toContain('could not find PAY-2');
    expect(await actions.explainIssueAction({ issueKey: 'PAY-1' }, {})).toContain('could not find');
  });
});

describe('event handlers and consumers', () => {
  it('queues checks for relevant issue events only', async () => {
    const { ctx } = await seedAll();
    ctx.queue.items = [];
    await events.onIssueEvent({ eventType: 'avi:jira:updated:issue', issue: { id: '5000', key: 'PAY-1' }, changelog: { items: [{ field: 'assignee' }] } });
    await events.onIssueEvent({ eventType: 'avi:jira:updated:issue', selfGenerated: true, issue: { id: '5000', key: 'PAY-1' } });
    await events.onIssueEvent({ eventType: 'avi:jira:created:issue' });
    expect(ctx.queue.items).toHaveLength(0);
    await events.onIssueEvent({ eventType: 'avi:jira:updated:issue', issue: { id: '5000', key: 'PAY-1' }, changelog: { items: [{ field: 'description' }] } });
    expect(ctx.queue.items).toHaveLength(1);
    await saveSettings(ctx.db, { projectKeys: ['OPS'] });
    await events.onIssueEvent({ eventType: 'avi:jira:created:issue', issue: { id: '5001', key: 'PAY-2' } });
    expect(ctx.queue.items).toHaveLength(1);
  });

  it('queues page work for pages and relevant labels', async () => {
    await seedAll();
    h.pages = [];
    await events.onPageEvent({ eventType: 'avi:confluence:updated:page', content: { id: '100', type: 'page', status: 'current' } });
    await events.onPageEvent({ eventType: 'avi:confluence:added:label', content: { id: '100', type: 'page' }, label: { name: 'random' } });
    await events.onPageEvent({ eventType: 'avi:confluence:added:label', content: { id: '100', type: 'page' }, label: { name: 'adr' } });
    await events.onPageEvent({ eventType: 'avi:confluence:created:page', content: { id: '5', type: 'blogpost' } });
    expect(h.pages).toEqual([{ pageId: '100' }, { pageId: '100' }]);
  });

  it('consumers run checks, page extraction and migrations; failures are recorded and rethrown', async () => {
    const { ctx } = await seedAll();
    await events.checkConsumer({ body: { kind: 'check', issueId: '5000', reason: 't' } } as never);
    await events.checkConsumer({ body: { kind: 'other' } } as never);
    await events.pageConsumer({ body: { kind: 'page', pageId: '100' } } as never);
    await events.pageConsumer({ body: { kind: 'migrate' } } as never);
    await events.pageConsumer({ body: {} } as never);
    expect(h.migrations).toBeGreaterThan(0);
    const broken = { ...ctx.deps, jira: { ...ctx.jira, getIssue: async () => { throw new Error('jira down'); } } };
    h.deps = broken as unknown as Deps;
    await expect(events.checkConsumer({ body: { kind: 'check', issueId: '5000', reason: 't' } } as never)).rejects.toThrow('jira down');
    expect((await repo.getIssueCheck(ctx.db, '5000'))?.state).toBe('error');
  });

  it('runs the hourly sweep and queues migrations on install', async () => {
    await seedAll();
    h.pages = [];
    await events.waiverSweep();
    expect(h.pages).toEqual(['100', '101', '102', '103'].map((pageId) => ({ pageId })));
    const search = h.app.calls.find((c) => c.url.startsWith('/wiki/rest/api/content/search'));
    expect(decodeURIComponent(search!.url.replace(/\+/g, ' '))).toContain('lastmodified >= now("-2h")');
    h.pages = [];
    await events.onInstalled();
    expect(h.pages).toEqual([{ kind: 'migrate' }]);
    h.app = new FakeHttp(); // search unavailable: the sweep still completes
    await events.waiverSweep();
  });
});
