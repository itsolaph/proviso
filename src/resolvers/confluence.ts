/**
 * Confluence byline resolvers: show a page's extracted rules, trigger extraction, review rules.
 * The page id always comes from the product context.
 */
import Resolver from '@forge/resolver';
import { ActionError } from '../check/service';
import { ConfluenceClient } from '../confluence/client';
import { asApp, asUser } from '../forge/http';
import { forgeQueue } from '../forge/queue';
import { appDeps } from '../forge/runtime';
import { diffSnapshots, snapshotOf, Rule } from '../rules/schema';
import { ReviewAction, reviewRule } from '../rules/service';
import { isRuleSourcePage, loadSettings } from '../settings';
import * as repo from '../storage/repo';
import { PageData, PageRuleView } from '../shared/types';
import { ResolverRequest, canEditPage, contentIdFromContext, envelope, requireAccount, str, strList } from './common';

export function ruleView(r: Rule, openViolations: number): PageRuleView {
  return {
    id: r.id,
    key: r.key,
    statement: r.statement,
    quote: r.quote,
    quoteVerified: r.quoteVerified,
    severity: r.severity,
    status: r.status,
    components: r.scope.components,
    labels: r.scope.labels,
    keywords: r.scope.keywords,
    signals: r.signals,
    requires: r.requires,
    extractedBy: r.extractedBy,
    pageVersion: r.pageVersion,
    diff: r.previous ? diffSnapshots(r.previous, snapshotOf(r)) : [],
    previousVersion: r.previous?.pageVersion ?? null,
    reviewedBy: r.reviewedBy,
    openViolations,
  };
}

async function loadPage(req: ResolverRequest): Promise<PageData> {
  const account = requireAccount(req);
  const pageId = contentIdFromContext(req);
  // Read as the user: if they cannot see the page, they cannot see its rules.
  const page = await new ConfluenceClient(asUser()).getPageSummary(pageId);
  if (!page) throw new ActionError('You do not have permission to view this page.');
  const deps = appDeps();
  const [settings, labels, record, rules] = await Promise.all([
    loadSettings(deps.db),
    new ConfluenceClient(asUser()).labels(pageId),
    repo.getPage(deps.db, pageId),
    repo.rulesForPage(deps.db, pageId),
  ]);
  const active = await repo.activeViolationsForRules(deps.db, rules.map((r) => r.id));
  const counts = new Map<string, number>();
  for (const v of active) if (v.status === 'open' || v.status === 'fix_claimed') counts.set(v.ruleId, (counts.get(v.ruleId) ?? 0) + 1);
  const order: Record<string, number> = { proposed: 0, confirmed: 1, rejected: 2, retired: 3 };
  return {
    pageId,
    title: page.title,
    version: page.version,
    isSource: isRuleSourcePage(labels, settings),
    sourceLabels: settings.labels,
    extraction: record
      ? { status: record.status, extractedBy: record.extractedBy, extractedAt: record.extractedAt, error: record.error, version: record.pageVersion }
      : null,
    rules: rules
      .sort((a, b) => order[a.status] - order[b.status] || a.key.localeCompare(b.key, undefined, { numeric: true }))
      .map((r) => ruleView(r, counts.get(r.id) ?? 0)),
    canReview: await canEditPage(asApp(), pageId, account),
  };
}

const resolver = new Resolver();

resolver.define('getPageRules', async (req) => envelope(() => loadPage(req as unknown as ResolverRequest)));

resolver.define('extractPage', async (req) =>
  envelope(async () => {
    const r = req as unknown as ResolverRequest;
    const account = requireAccount(r);
    const pageId = contentIdFromContext(r);
    if (!(await canEditPage(asApp(), pageId, account))) throw new ActionError('Only people who can edit this page can re-extract its rules.');
    await forgeQueue.enqueuePage({ pageId, force: true, actor: account });
    return { queued: true };
  }),
);

resolver.define('reviewRule', async (req) =>
  envelope(async () => {
    const r = req as unknown as ResolverRequest;
    const account = requireAccount(r);
    const pageId = contentIdFromContext(r);
    if (!(await canEditPage(asApp(), pageId, account))) throw new ActionError('Only people who can edit this page can review its rules.');
    const p = r.payload as Record<string, unknown>;
    const action = str(p.action, 20) as ReviewAction;
    if (!['confirm', 'reject', 'reopen', 'edit'].includes(action)) throw new ActionError('Unknown action.');
    const e = (p.edits ?? {}) as Record<string, unknown>;
    try {
      const rule = await reviewRule(
        appDeps(),
        String(str(p.ruleId, 200) ?? ''),
        action,
        account,
        action === 'edit'
          ? {
              statement: str(e.statement, 600),
              severity: str(e.severity, 10),
              components: strList(e.components),
              labels: strList(e.labels),
              keywords: strList(e.keywords),
              signals: strList(e.signals),
              requires: strList(e.requires),
            }
          : undefined,
        pageId,
      );
      return ruleView(rule, 0);
    } catch (err) {
      throw new ActionError(err instanceof Error ? err.message : String(err));
    }
  }),
);

export const handler = resolver.getDefinitions();

/** `dynamicProperties` for the byline item: a compact live title, e.g. "Tripwire · 3 rules · 1 to review". */
export async function bylineProperties(payload: { extension?: { content?: { id?: string | number } } }) {
  const pageId = payload?.extension?.content?.id;
  const base = { title: 'Tripwire', tooltip: 'Rules Tripwire enforces from this page' };
  if (!pageId) return base;
  try {
    const rules = await repo.rulesForPage(appDeps().db, String(pageId));
    const live = rules.filter((r) => r.status === 'confirmed').length;
    const review = rules.filter((r) => r.status === 'proposed').length;
    if (!live && !review) return base;
    const parts = [`${live} rule${live === 1 ? '' : 's'} enforced`];
    if (review) parts.push(`${review} to review`);
    return { title: `Tripwire · ${parts.join(' · ')}`, tooltip: 'Review the rules Tripwire extracted from this page' };
  } catch {
    return base;
  }
}
