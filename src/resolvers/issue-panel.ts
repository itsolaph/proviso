/**
 * Jira issue panel resolvers. The issue id always comes from the product context, never from the payload.
 */
import api from '@forge/api';
import Resolver from '@forge/resolver';
import { ActionError, acceptRisk, approveWaiver, declineWaiver, markFixed, revokeWaiver } from '../check/service';
import { ConfluenceClient } from '../confluence/client';
import { asUser } from '../forge/http';
import { appDeps } from '../forge/runtime';
import { relatedContext } from '../graph';
import { localGraph } from '../graph/local';
import { teamworkGraph } from '../graph/twg';
import { JiraClient } from '../jira/client';
import { buildPanel } from '../jira/panel-model';
import { loadSettings } from '../settings';
import * as repo from '../storage/repo';
import { PanelData } from '../shared/types';
import { Envelope, ResolverRequest, envelope, issueFromContext, issuePermissions, requireAccount, siteBaseUrl, str, visiblePages } from './common';

async function loadPanel(req: ResolverRequest, withContext: boolean): Promise<PanelData> {
  const currentUserId = requireAccount(req);
  const { id, key } = issueFromContext(req);
  const user = asUser();
  const perms = await issuePermissions(user, id);
  if (!perms.browse) throw new ActionError('You do not have permission to view this issue.');
  const deps = appDeps();
  const [violations, check, waivers, currentRulesVersion, confirmed, settings, siteUrl] = await Promise.all([
    repo.violationsForIssue(deps.db, id),
    repo.getIssueCheck(deps.db, id),
    repo.waiversForIssue(deps.db, id),
    repo.rulesVersion(deps.db),
    repo.rulesByStatus(deps.db, ['confirmed']),
    loadSettings(deps.db),
    siteBaseUrl(user),
  ]);
  const ruleIds = new Set([...violations.map((v) => v.ruleId), ...(check?.results ?? []).map((r) => r.ruleId)]);
  const rules = new Map((await repo.rulesByIds(deps.db, [...ruleIds])).map((r) => [r.id, r]));
  const pageIds = [...new Set([...rules.values()].map((r) => r.pageId))];
  const visible = await visiblePages(user, pageIds);

  let context = null;
  if (withContext) {
    const detailed = await new JiraClient(user).getIssueDetailed(id).catch(() => null);
    const pageClient = new ConfluenceClient(user);
    const local = localGraph({
      owners: async (pageId) => {
        const s = await pageClient.getPageSummary(pageId);
        return s ? [s.ownerId, s.authorId].filter((x): x is string => !!x).filter((x, i, a) => a.indexOf(x) === i) : null;
      },
    });
    const twg = settings.teamworkGraph
      ? teamworkGraph(async (query, variables) => {
          const res = await api.asUser().requestTeamworkGraph(query, variables);
          return (await res.json()) as { data?: unknown; errors?: unknown[] };
        })
      : null;
    context = await relatedContext(
      {
        issueId: id,
        issueKey: key,
        cloudId: String(req.context.cloudId ?? ''),
        linkedPages: (detailed?.snapshot.linkedPageIds ?? []).map((pid, i) => ({
          id: pid,
          title: detailed?.snapshot.linkedPageTitles[i] ?? `Page ${pid}`,
          url: null,
        })),
        linkedIssues: detailed?.linkedIssues ?? [],
        sourcePageIds: pageIds.filter((p) => visible.has(p)),
      },
      local,
      twg,
    );
  }
  return buildPanel({
    issueId: id,
    issueKey: key,
    violations,
    rules,
    check,
    waivers,
    currentRulesVersion,
    confirmedRules: confirmed.length,
    siteUrl,
    visiblePages: visible,
    context,
    canAct: perms.edit,
    currentUserId,
    twoPartyWaivers: settings.twoPartyWaivers,
    now: deps.now(),
  });
}

async function requireEdit(req: ResolverRequest): Promise<{ id: string; key: string; account: string }> {
  const account = requireAccount(req);
  const issue = issueFromContext(req);
  const perms = await issuePermissions(asUser(), issue.id);
  if (!perms.edit) throw new ActionError('You need permission to edit this issue.');
  return { ...issue, account };
}

const resolver = new Resolver();

resolver.define('getPanel', async (req): Promise<Envelope<PanelData>> =>
  envelope(() => loadPanel(req as unknown as ResolverRequest, !!(req.payload as { withContext?: boolean })?.withContext)),
);

resolver.define('recheck', async (req) =>
  envelope(async () => {
    const r = req as unknown as ResolverRequest;
    requireAccount(r);
    const { id, key } = issueFromContext(r);
    const perms = await issuePermissions(asUser(), id);
    if (!perms.browse) throw new ActionError('You do not have permission to view this issue.');
    const deps = appDeps();
    await repo.markCheckQueued(deps.db, id, key, String(r.context.extension?.project?.key ?? key.split('-')[0]), new Date().toISOString());
    await deps.queue.enqueueChecks([{ issueId: id, issueKey: key, reason: 'manual' }]);
    return { queued: true };
  }),
);

resolver.define('markFixed', async (req) =>
  envelope(async () => {
    const { id, account } = await requireEdit(req as unknown as ResolverRequest);
    await markFixed(appDeps(), id, String(str((req.payload as Record<string, unknown>).violationId, 300) ?? ''), account);
    return { ok: true };
  }),
);

resolver.define('acceptRisk', async (req) =>
  envelope(async () => {
    const { id, account } = await requireEdit(req as unknown as ResolverRequest);
    const p = req.payload as Record<string, unknown>;
    const w = await acceptRisk(appDeps(), id, String(str(p.violationId, 300) ?? ''), { ownerAccountId: p.ownerAccountId, reason: p.reason, expiresOn: p.expiresOn }, account);
    return { waiverId: w.id, expiresOn: w.expiresOn, status: w.status };
  }),
);

resolver.define('approveWaiver', async (req) =>
  envelope(async () => {
    const { id, account } = await requireEdit(req as unknown as ResolverRequest);
    const w = await approveWaiver(appDeps(), id, String(str((req.payload as Record<string, unknown>).violationId, 300) ?? ''), account);
    return { waiverId: w.id, expiresOn: w.expiresOn, status: w.status };
  }),
);

resolver.define('declineWaiver', async (req) =>
  envelope(async () => {
    const { id, account } = await requireEdit(req as unknown as ResolverRequest);
    await declineWaiver(appDeps(), id, String(str((req.payload as Record<string, unknown>).violationId, 300) ?? ''), account);
    return { ok: true };
  }),
);

resolver.define('revokeWaiver', async (req) =>
  envelope(async () => {
    const { id, account } = await requireEdit(req as unknown as ResolverRequest);
    await revokeWaiver(appDeps(), id, String(str((req.payload as Record<string, unknown>).violationId, 300) ?? ''), account);
    return { ok: true };
  }),
);

export const handler = resolver.getDefinitions();

/** `dynamicProperties` for the issue context badge: open blocking count from the last check. */
export async function issueContextProperties(payload: { extension?: { issue?: { id?: string | number } } }) {
  const id = payload?.extension?.issue?.id;
  const none = { status: { type: 'lozenge', value: { label: 'Not checked', type: 'default' } } };
  if (!id) return none;
  try {
    const check = await repo.getIssueCheck(appDeps().db, String(id));
    if (!check?.checkedAt) return none;
    if (check.openBlocking > 0) return { status: { type: 'lozenge', value: { label: `${check.openBlocking} blocking`, type: 'removed' } } };
    if (check.openWarn > 0 || check.needsReview > 0) return { status: { type: 'lozenge', value: { label: 'Warnings', type: 'moved' } } };
    return { status: { type: 'lozenge', value: { label: 'Clear', type: 'success' } } };
  } catch {
    return none;
  }
}
