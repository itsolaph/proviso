/**
 * Jira admin page resolvers: sample workspace, settings, rule overview, ship-gate setup, maintenance.
 * Every call re-checks that the user is a Jira administrator.
 */
import { route } from '@forge/api';
import Resolver from '@forge/resolver';
import { ActionError } from '../check/service';
import { pageUrl } from '../confluence/client';
import { JSON_HEADERS, asUser, expectJson } from '../forge/http';
import { forgeQueue } from '../forge/queue';
import { appDeps } from '../forge/runtime';
import { JiraClient } from '../jira/client';
import { VALIDATOR_EXPRESSION } from '../jira/validator';
import { MANUAL_GATE_STEPS, installGate } from '../jira/workflow';
import { retryStep, resetSeed, runNextStep, seedView, loadSeed, StepId, STEPS } from '../seed/run';
import { ALLOWED_MODELS, loadSettings, saveSettings } from '../settings';
import * as repo from '../storage/repo';
import { AdminData, RuleStatus } from '../shared/types';
import { ResolverRequest, envelope, isJiraAdmin, requireAccount, siteBaseUrl, str } from './common';

async function requireAdmin(req: ResolverRequest): Promise<string> {
  const account = requireAccount(req);
  if (!(await isJiraAdmin(asUser()))) throw new ActionError('Only Jira administrators can manage Tripwire.');
  return account;
}

async function adminData(): Promise<AdminData> {
  const deps = appDeps();
  const [settings, rules, pages, checks, violations, waivers, audit, seed, recent, gateResult, siteUrl] = await Promise.all([
    loadSettings(deps.db),
    repo.rulesByStatus(deps.db, ['proposed', 'confirmed', 'rejected', 'retired']),
    repo.listPages(deps.db),
    repo.checkStats(deps.db),
    repo.countViolationsByStatus(deps.db),
    repo.activeWaivers(deps.db),
    repo.recentAudit(deps.db, 15),
    loadSeed(deps),
    repo.recentViolations(deps.db, 25),
    repo.getSetting<string | null>(deps.db, 'gate_last_result', null),
    siteBaseUrl(asUser()),
  ]);
  const byStatus = { proposed: 0, confirmed: 0, rejected: 0, retired: 0 } as Record<RuleStatus, number>;
  for (const r of rules) byStatus[r.status]++;
  return {
    settings,
    models: ALLOWED_MODELS,
    stats: { rules: byStatus, pages: pages.length, checked: checks.checked, blocked: checks.blocked, violations, activeWaivers: waivers.length },
    seed: seedView(seed),
    gate: { expression: VALIDATOR_EXPRESSION, manualSteps: MANUAL_GATE_STEPS, lastResult: gateResult },
    rules: rules
      .filter((r) => r.status !== 'retired')
      .slice(0, 100)
      .map((r) => ({ id: r.id, key: r.key, statement: r.statement, severity: r.severity, status: r.status, pageTitle: r.pageTitle, pageId: r.pageId, url: siteUrl ? pageUrl(siteUrl, r.pageId) : null })),
    violations: recent.map((v) => ({ issueKey: v.issueKey, ruleKey: v.ruleKey, severity: v.severity, status: v.status, lastCheckedAt: v.lastCheckedAt })),
    audit: audit.map((a) => ({ at: a.createdAt, actor: a.actor, action: a.action, subject: a.subject })),
    siteUrl,
  };
}

const resolver = new Resolver();

resolver.define('getAdmin', async (req) =>
  envelope(async () => {
    await requireAdmin(req as unknown as ResolverRequest);
    return adminData();
  }),
);

resolver.define('saveSettings', async (req) =>
  envelope(async () => {
    const account = await requireAdmin(req as unknown as ResolverRequest);
    const deps = appDeps();
    const saved = await saveSettings(deps.db, (req.payload as Record<string, unknown>).settings);
    await repo.audit(deps.db, account, 'settings.save', 'settings', saved, new Date().toISOString());
    return saved;
  }),
);

resolver.define('seedNext', async (req) =>
  envelope(async () => {
    const account = await requireAdmin(req as unknown as ResolverRequest);
    const user = asUser();
    const s = await runNextStep({ deps: appDeps(), user, accountId: account, siteUrl: await siteBaseUrl(user) });
    return seedView(s);
  }),
);

resolver.define('seedRetry', async (req) =>
  envelope(async () => {
    await requireAdmin(req as unknown as ResolverRequest);
    const id = str((req.payload as Record<string, unknown>).step, 20) as StepId;
    if (!STEPS.some((s) => s.id === id)) throw new ActionError('Unknown step.');
    return seedView(await retryStep(appDeps(), id));
  }),
);

resolver.define('seedReset', async (req) =>
  envelope(async () => {
    const account = await requireAdmin(req as unknown as ResolverRequest);
    const user = asUser();
    const deps = appDeps();
    const log = await resetSeed({ deps, user, accountId: account, siteUrl: '' });
    await repo.audit(deps.db, account, 'sample.reset', 'sample', log, new Date().toISOString());
    return { log };
  }),
);

resolver.define('installGate', async (req) =>
  envelope(async () => {
    const account = await requireAdmin(req as unknown as ResolverRequest);
    const projectKey = str((req.payload as Record<string, unknown>).projectKey, 12)?.toUpperCase() ?? '';
    if (!/^[A-Z][A-Z0-9_]{0,9}$/.test(projectKey)) throw new ActionError('Enter a project key, for example PAY.');
    const user = asUser();
    const project = await expectJson<{ id: string; issueTypes?: Array<{ id: string; subtask?: boolean; name: string }> }>(
      await user.requestJira(route`/rest/api/3/project/${projectKey}`, { headers: JSON_HEADERS }),
      'Get project',
    );
    const types = (project.issueTypes ?? []).filter((t) => !t.subtask);
    const results: string[] = [];
    let ok = false;
    // Issue types usually share one workflow; stop after the first success.
    for (const t of types.slice(0, 5)) {
      const r = await installGate(user, String(project.id), String(t.id));
      results.push(`${t.name}: ${r.message}`);
      if (r.ok) {
        ok = true;
        break;
      }
    }
    const msg = ok ? results[results.length - 1] : results.join(' ');
    const deps = appDeps();
    await repo.setSetting(deps.db, 'gate_last_result', `${projectKey}: ${msg}`);
    await repo.audit(deps.db, account, 'gate.install', projectKey, { ok, results }, new Date().toISOString());
    return { ok, message: msg };
  }),
);

resolver.define('rescanPages', async (req) =>
  envelope(async () => {
    await requireAdmin(req as unknown as ResolverRequest);
    const deps = appDeps();
    const settings = await loadSettings(deps.db);
    const cql = `type = page AND label in (${settings.labels.map((l) => `"${l.replace(/"/g, '')}"`).join(', ')})`;
    const params = new URLSearchParams({ cql, limit: '100' });
    const body = await expectJson<{ results?: Array<{ id: string }> }>(
      await asUser().requestConfluence(route`/wiki/rest/api/content/search?${params}`, { headers: JSON_HEADERS }),
      'Search pages',
    );
    const ids = (body.results ?? []).map((r) => String(r.id));
    for (const id of ids) await forgeQueue.enqueuePage({ pageId: id, force: false });
    return { queued: ids.length };
  }),
);

resolver.define('recheckAll', async (req) =>
  envelope(async () => {
    await requireAdmin(req as unknown as ResolverRequest);
    const deps = appDeps();
    const settings = await loadSettings(deps.db);
    const projects = settings.projectKeys.length ? `project in (${settings.projectKeys.map((k) => `"${k}"`).join(', ')}) AND ` : '';
    const issues = await new JiraClient(asUser()).searchIssues(`${projects}statusCategory != Done ORDER BY updated DESC`, 200);
    await deps.queue.enqueueChecks(issues.map((i) => ({ issueId: i.id, issueKey: i.key, reason: 'admin-recheck' })));
    return { queued: issues.length };
  }),
);

export const handler = resolver.getDefinitions();
