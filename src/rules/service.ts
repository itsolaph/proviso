/**
 * Rule extraction and review services.
 */
import { onEnforcementChanged } from '../check/service';
import { blocksToText, parseStorage } from '../confluence/storage-format';
import { Deps, iso } from '../ports';
import { isRuleSourcePage, loadSettings } from '../settings';
import { audit, getPage, getRule, rulesForPage, upsertPage, upsertRules } from '../storage/repo';
import { extractDeterministic } from './extract-deterministic';
import { extractWithLlm } from './extract-llm';
import { reconcile, ReconcileChange } from './reconcile';
import { Rule, RuleDraft, docPrefixFromTitle, validateDraft } from './schema';

export interface ExtractOutcome {
  pageId: string;
  status: 'extracted' | 'no_rules' | 'ignored' | 'unchanged' | 'not_found' | 'error';
  method?: 'table' | 'llm' | 'none';
  changes?: Array<{ kind: ReconcileChange['kind']; key: string }>;
  rechecks?: number;
  error?: string;
}

export interface ExtractOptions {
  force?: boolean;
  actor?: string;
}

/** Read a page, extract rules, reconcile with stored rules. Idempotent for the same page version. */
export async function processPage(deps: Deps, pageId: string, opts: ExtractOptions = {}): Promise<ExtractOutcome> {
  const settings = await loadSettings(deps.db);
  const page = await deps.confluence.getPage(pageId);
  if (!page) return { pageId, status: 'not_found' };
  const now = iso(deps.now());
  const record = await getPage(deps.db, pageId);
  const existing = await rulesForPage(deps.db, pageId);

  if (!isRuleSourcePage(page.labels, settings)) {
    // Label removed (or never present): retire anything we extracted before.
    const res = reconcile(existing, [], { pageId, pageVersion: page.version, pageTitle: page.title, spaceKey: page.spaceKey }, now);
    if (res.upserts.length) await upsertRules(deps.db, res.upserts);
    if (record) await upsertPage(deps.db, { ...record, status: 'ignored', labels: page.labels, extractedAt: now });
    const retired = res.changes.filter((c) => c.kind === 'retired' && c.wasConfirmed).map((c) => c.rule);
    const rechecks = retired.length ? await onEnforcementChanged(deps, retired, 'page-unlabelled') : 0;
    return { pageId, status: 'ignored', rechecks };
  }

  if (!opts.force && record && record.pageVersion === page.version && record.status !== 'error') {
    return { pageId, status: 'unchanged' };
  }

  const blocks = parseStorage(page.storage);
  const text = blocksToText(blocks);
  const prefix = docPrefixFromTitle(page.title, page.id);
  let drafts: RuleDraft[] = extractDeterministic(blocks, text, prefix);
  let method: ExtractOutcome['method'] = drafts.length ? 'table' : 'none';
  let error: string | undefined;
  if (!drafts.length && settings.llmExtraction) {
    const provider = deps.llm(settings);
    if (provider) {
      const res = await extractWithLlm(provider, page.title, text, prefix);
      drafts = res.drafts;
      method = drafts.length ? 'llm' : 'none';
      error = res.error;
    }
  }

  if (error && !drafts.length) {
    // Do not retire existing rules because the LLM failed; record the error and keep the old state.
    await upsertPage(deps.db, {
      pageId, title: page.title, spaceKey: page.spaceKey, pageVersion: page.version, labels: page.labels,
      status: 'error', error, extractedBy: null, extractedAt: now,
    });
    return { pageId, status: 'error', error };
  }

  const res = reconcile(existing, drafts, { pageId, pageVersion: page.version, pageTitle: page.title, spaceKey: page.spaceKey }, now);
  await upsertRules(deps.db, res.upserts);
  await upsertPage(deps.db, {
    pageId, title: page.title, spaceKey: page.spaceKey, pageVersion: page.version, labels: page.labels,
    status: drafts.length ? 'extracted' : 'no_rules', error: null, extractedBy: method, extractedAt: now,
  });
  const changes = res.changes.map((c) => ({ kind: c.kind, key: c.rule.key }));
  await audit(deps.db, opts.actor ?? 'tripwire', 'page.extract', pageId, { version: page.version, method, changes }, now);
  let rechecks = 0;
  if (res.enforcementChanged) {
    const affected = res.changes
      .filter((c) => (c.kind === 'changed' || c.kind === 'retired') && c.wasConfirmed)
      .map((c) => c.rule);
    rechecks = await onEnforcementChanged(deps, affected, 'page-updated');
  }
  return { pageId, status: drafts.length ? 'extracted' : 'no_rules', method, changes, rechecks };
}

export type ReviewAction = 'confirm' | 'reject' | 'reopen' | 'edit';

export interface RuleEdits {
  statement?: string;
  severity?: string;
  components?: string[];
  labels?: string[];
  keywords?: string[];
  signals?: string[];
  requires?: string[];
}

export async function reviewRule(
  deps: Deps,
  ruleId: string,
  action: ReviewAction,
  actor: string,
  edits?: RuleEdits,
  expectedPageId?: string,
): Promise<Rule> {
  const rule = await getRule(deps.db, ruleId);
  if (!rule) throw new Error('Rule not found.');
  if (expectedPageId && rule.pageId !== expectedPageId) throw new Error('Rule does not belong to this page.');
  if (rule.status === 'retired' && action !== 'reopen') throw new Error('This rule was removed from the page.');
  const now = iso(deps.now());
  let next: Rule;
  switch (action) {
    case 'confirm':
      next = { ...rule, status: 'confirmed', previous: null, reviewedBy: actor, reviewedAt: now, updatedAt: now };
      break;
    case 'reject':
      next = { ...rule, status: 'rejected', reviewedBy: actor, reviewedAt: now, updatedAt: now };
      break;
    case 'reopen':
      next = { ...rule, status: 'proposed', reviewedBy: null, reviewedAt: null, updatedAt: now };
      break;
    case 'edit': {
      const v = validateDraft(
        {
          key: rule.key,
          statement: edits?.statement ?? rule.statement,
          severity: edits?.severity ?? rule.severity,
          scope: {
            components: edits?.components ?? rule.scope.components,
            labels: edits?.labels ?? rule.scope.labels,
            keywords: edits?.keywords ?? rule.scope.keywords,
          },
          signals: edits?.signals ?? rule.signals,
          requires: edits?.requires ?? rule.requires,
          quote: rule.quote,
          extractedBy: rule.extractedBy,
        },
        null,
        rule.key,
      );
      if (!v.ok) throw new Error(v.error);
      next = {
        ...rule,
        ...v.draft,
        quoteVerified: rule.quoteVerified,
        // An edit is a human decision: it confirms the edited rule.
        status: 'confirmed',
        previous: null,
        reviewedBy: actor,
        reviewedAt: now,
        updatedAt: now,
      };
      break;
    }
    default:
      throw new Error('Unknown action.');
  }
  await upsertRules(deps.db, [next]);
  await audit(deps.db, actor, `rule.${action}`, rule.id, { key: rule.key, from: rule.status, to: next.status }, now);
  if (rule.status === 'confirmed' || next.status === 'confirmed') {
    await onEnforcementChanged(deps, [next], `rule-${action}`);
  }
  return next;
}
