/**
 * Check pipeline: issue -> confirmed rules in scope -> judgement -> stored violations -> issue entity property.
 * Also the user actions on violations (mark fixed, accept risk) and waiver expiry.
 */
import { Deps, iso } from '../ports';
import { Rule } from '../rules/schema';
import { loadSettings, projectEnabled } from '../settings';
import {
  activeViolationsForRules,
  audit,
  bumpRulesVersion,
  getIssueCheck,
  getViolation,
  newId,
  rulesByIds,
  rulesByStatus,
  rulesVersion,
  upsertIssueCheck,
  upsertViolations,
  upsertWaiver,
  violationsForIssue,
  waiversDue,
  waiversForIssue,
  CheckResultEntry,
} from '../storage/repo';
import { judgeIssue } from './judge';
import { buildScopeJql } from './jql';
import { rulesInScope } from './scope';
import {
  PROPERTY_KEY,
  ProvisoProperty,
  Violation,
  applyWrites,
  computeProperty,
  mergeVerdicts,
  shortRuleLabel,
} from './violations';
import { Waiver, WaiverInput, expiryComment, todayUtc, validateWaiverInput, waiverRequestedComment } from './waivers';

export interface CheckOutcome {
  issueKey: string;
  skipped?: 'not_found' | 'project_disabled';
  property?: ProvisoProperty;
  inScope: number;
}

async function ruleMapFor(deps: Deps, confirmed: Rule[], existing: Violation[]): Promise<Map<string, Rule>> {
  const map = new Map(confirmed.map((r) => [r.id, r]));
  const missing = [...new Set(existing.map((v) => v.ruleId).filter((id) => !map.has(id)))];
  for (const r of await rulesByIds(deps.db, missing)) map.set(r.id, r);
  return map;
}

export async function checkIssue(deps: Deps, issueIdOrKey: string): Promise<CheckOutcome> {
  const settings = await loadSettings(deps.db);
  const issue = await deps.jira.getIssue(issueIdOrKey);
  if (!issue) return { issueKey: issueIdOrKey, skipped: 'not_found', inScope: 0 };
  if (!projectEnabled(issue.projectKey, settings)) return { issueKey: issue.key, skipped: 'project_disabled', inScope: 0 };

  const now = iso(deps.now());
  const confirmed = await rulesByStatus(deps.db, ['confirmed']);
  const scoped = rulesInScope(confirmed, issue);
  const provider = settings.llmJudgement ? deps.llm(settings) : null;
  const verdicts = await judgeIssue(
    issue,
    scoped.map((s) => s.rule),
    { provider },
  );

  const existing = await violationsForIssue(deps.db, issue.id);
  const rules = await ruleMapFor(deps, confirmed, existing);
  const writes = mergeVerdicts({ issueId: issue.id, issueKey: issue.key, existing, verdicts, rules, now });
  await upsertViolations(deps.db, writes);
  const all = applyWrites(existing, writes);
  const rv = await rulesVersion(deps.db);
  const property = computeProperty(all, rules, now, rv);
  await deps.jira.setIssueProperty(issue.id, PROPERTY_KEY, property);

  const results: CheckResultEntry[] = verdicts.map((v) => ({
    ruleId: v.ruleId,
    verdict: v.verdict,
    judgedBy: v.judgedBy,
    scopeReasons: scoped.find((s) => s.rule.id === v.ruleId)?.match.reasons ?? [],
  }));
  const prev = await getIssueCheck(deps.db, issue.id);
  await upsertIssueCheck(deps.db, {
    issueId: issue.id,
    issueKey: issue.key,
    projectKey: issue.projectKey,
    state: 'done',
    requestedAt: prev?.requestedAt ?? now,
    checkedAt: now,
    rulesVersion: rv,
    openBlocking: property.open,
    openWarn: property.warn,
    needsReview: property.review,
    results,
    error: null,
  });
  return { issueKey: issue.key, property, inScope: scoped.length };
}

/** Recompute and publish the entity property from stored violations, without re-judging. */
export async function refreshProperty(deps: Deps, issueId: string): Promise<ProvisoProperty> {
  const now = iso(deps.now());
  const all = await violationsForIssue(deps.db, issueId);
  const rules = new Map((await rulesByIds(deps.db, [...new Set(all.map((v) => v.ruleId))])).map((r) => [r.id, r]));
  const rv = await rulesVersion(deps.db);
  const prev = await getIssueCheck(deps.db, issueId);
  const property = computeProperty(all, rules, prev?.checkedAt ?? now, rv);
  await deps.jira.setIssueProperty(issueId, PROPERTY_KEY, property);
  if (prev) {
    await upsertIssueCheck(deps.db, {
      ...prev,
      openBlocking: property.open,
      openWarn: property.warn,
      needsReview: property.review,
    });
  }
  return property;
}

export class ActionError extends Error {
  constructor(
    message: string,
    readonly fieldErrors?: Record<string, string>,
  ) {
    super(message);
  }
}

async function loadViolationFor(deps: Deps, violationId: string, issueId: string): Promise<Violation> {
  const v = await getViolation(deps.db, violationId);
  // The issue id comes from the trusted product context of the panel; never act on another issue's violation.
  if (!v || v.issueId !== issueId) throw new ActionError('This violation no longer exists. Re-check the issue.');
  return v;
}

/** "Mark fixed": the violation keeps counting against the gate until a re-check confirms the fix. */
export async function markFixed(deps: Deps, issueId: string, violationId: string, actor: string): Promise<void> {
  const v = await loadViolationFor(deps, violationId, issueId);
  if (v.status !== 'open' && v.status !== 'needs_review') throw new ActionError('Only open violations can be marked fixed.');
  const now = iso(deps.now());
  await upsertViolations(deps.db, [{ ...v, status: 'fix_claimed', note: 'Marked fixed; waiting for re-check.', lastCheckedAt: now }]);
  await audit(deps.db, actor, 'violation.mark_fixed', v.id, { issue: v.issueKey, rule: v.ruleKey }, now);
  await deps.queue.enqueueChecks([{ issueId: v.issueId, issueKey: v.issueKey, reason: 'mark-fixed' }]);
}

export async function acceptRisk(
  deps: Deps,
  issueId: string,
  violationId: string,
  input: WaiverInput,
  actor: string,
): Promise<Waiver> {
  const v = await loadViolationFor(deps, violationId, issueId);
  if (!['open', 'fix_claimed', 'needs_review'].includes(v.status)) throw new ActionError('This violation cannot be waived in its current state.');
  const settings = await loadSettings(deps.db);
  const nowDate = deps.now();
  const parsed = validateWaiverInput(input, nowDate, {
    severity: v.severity,
    actorAccountId: actor,
    twoPartyWaivers: settings.twoPartyWaivers,
  });
  if (!parsed.ok) throw new ActionError('Please fix the highlighted fields.', parsed.errors as Record<string, string>);
  const now = iso(nowDate);
  const needsApproval = v.severity === 'block' && settings.twoPartyWaivers;
  if (v.waiverId) {
    const existing = (await waiversForIssue(deps.db, v.issueId)).find((x) => x.id === v.waiverId && x.status === 'pending');
    if (existing) await upsertWaiver(deps.db, { ...existing, status: 'declined' });
  }
  const waiver: Waiver = {
    id: newId(),
    violationId: v.id,
    issueId: v.issueId,
    issueKey: v.issueKey,
    ruleId: v.ruleId,
    ownerAccountId: parsed.value.ownerAccountId,
    reason: parsed.value.reason,
    expiresOn: parsed.value.expiresOn,
    status: needsApproval ? 'pending' : 'active',
    createdBy: actor,
    createdAt: now,
  };
  await upsertWaiver(deps.db, waiver);
  if (needsApproval) {
    await upsertViolations(deps.db, [
      { ...v, waiverId: waiver.id, note: `Waiver requested until ${waiver.expiresOn}; awaiting approval from the risk owner.`, lastCheckedAt: now },
    ]);
    await audit(
      deps.db,
      actor,
      'waiver.request',
      v.id,
      { issue: v.issueKey, rule: v.ruleKey, expiresOn: waiver.expiresOn, owner: waiver.ownerAccountId },
      now,
    );
    const [rule] = await rulesByIds(deps.db, [v.ruleId]);
    const label = rule ? shortRuleLabel(rule, 80) : v.ruleKey;
    await deps.jira.addComment(v.issueId, waiverRequestedComment(waiver, label)).catch(() => undefined);
  } else {
    await upsertViolations(deps.db, [
      { ...v, status: 'waived', waiverId: waiver.id, note: `Risk accepted until ${waiver.expiresOn}.`, lastCheckedAt: now },
    ]);
    await audit(
      deps.db,
      actor,
      'waiver.create',
      v.id,
      { issue: v.issueKey, rule: v.ruleKey, expiresOn: waiver.expiresOn, owner: waiver.ownerAccountId },
      now,
    );
  }
  await refreshProperty(deps, v.issueId);
  return waiver;
}

/** Two-party approval: only the designated risk owner (never the requester) can activate a pending blocking waiver. */
export async function approveWaiver(deps: Deps, issueId: string, violationId: string, actor: string): Promise<Waiver> {
  const v = await loadViolationFor(deps, violationId, issueId);
  if (v.status === 'waived' || v.status === 'resolved' || !v.waiverId) {
    throw new ActionError('No pending waiver request found for this violation.');
  }
  const w = (await waiversForIssue(deps.db, v.issueId)).find((x) => x.id === v.waiverId);
  if (!w || w.status !== 'pending') throw new ActionError('No pending waiver request found for this violation.');
  if (actor === w.createdBy) {
    throw new ActionError('You cannot approve your own waiver request. Ask the designated risk owner to approve it.');
  }
  if (actor !== w.ownerAccountId) {
    throw new ActionError('Only the designated risk owner can approve this waiver.');
  }
  const nowDate = deps.now();
  const now = iso(nowDate);
  if (w.expiresOn < todayUtc(nowDate)) {
    await upsertWaiver(deps.db, { ...w, status: 'expired' });
    await upsertViolations(deps.db, [{ ...v, waiverId: null, note: `Waiver request expired on ${w.expiresOn}.`, lastCheckedAt: now }]);
    await refreshProperty(deps, v.issueId);
    throw new ActionError('This waiver request has already expired. Submit a new request.');
  }
  const active: Waiver = { ...w, status: 'active' };
  await upsertWaiver(deps.db, active);
  await upsertViolations(deps.db, [
    { ...v, status: 'waived', waiverId: active.id, note: `Risk accepted until ${active.expiresOn} (two-party approved).`, lastCheckedAt: now },
  ]);
  await audit(
    deps.db,
    actor,
    'waiver.approve',
    v.id,
    { issue: v.issueKey, rule: v.ruleKey, expiresOn: active.expiresOn, requester: active.createdBy, owner: actor },
    now,
  );
  await refreshProperty(deps, v.issueId);
  return active;
}

/** Cancel (by requester) or decline (by designated risk owner) a pending waiver request. */
export async function declineWaiver(deps: Deps, issueId: string, violationId: string, actor: string): Promise<void> {
  const v = await loadViolationFor(deps, violationId, issueId);
  if (!v.waiverId) throw new ActionError('No pending waiver request found for this violation.');
  const w = (await waiversForIssue(deps.db, v.issueId)).find((x) => x.id === v.waiverId);
  if (!w || w.status !== 'pending') throw new ActionError('No pending waiver request found for this violation.');
  if (actor !== w.createdBy && actor !== w.ownerAccountId) {
    throw new ActionError('Only the requester or designated risk owner can cancel or decline this waiver request.');
  }
  const now = iso(deps.now());
  const cancelled = actor === w.createdBy;
  await upsertWaiver(deps.db, { ...w, status: 'declined' });
  await upsertViolations(deps.db, [
    { ...v, waiverId: null, note: cancelled ? 'Waiver request cancelled.' : 'Waiver request declined by the risk owner.', lastCheckedAt: now },
  ]);
  await audit(deps.db, actor, cancelled ? 'waiver.cancel' : 'waiver.decline', v.id, { issue: v.issueKey, rule: v.ruleKey }, now);
  await refreshProperty(deps, v.issueId);
}

export async function revokeWaiver(deps: Deps, issueId: string, violationId: string, actor: string): Promise<void> {
  const v = await loadViolationFor(deps, violationId, issueId);
  if (v.status !== 'waived') throw new ActionError('This violation is not waived.');
  const now = iso(deps.now());
  const waivers = await waiversForIssue(deps.db, v.issueId);
  const w = waivers.find((x) => x.id === v.waiverId);
  if (w) await upsertWaiver(deps.db, { ...w, status: 'revoked' });
  await upsertViolations(deps.db, [{ ...v, status: 'open', waiverId: null, note: 'Waiver revoked.', lastCheckedAt: now }]);
  await audit(deps.db, actor, 'waiver.revoke', v.id, { issue: v.issueKey }, now);
  await refreshProperty(deps, v.issueId);
}

/** Scheduled: expire waivers whose last day has passed, reopen the violations and tell the owner. */
export async function expireWaivers(deps: Deps): Promise<{ expired: number; failed: number }> {
  const nowDate = deps.now();
  const now = iso(nowDate);
  const due = await waiversDue(deps.db, todayUtc(nowDate));
  let expired = 0;
  let failed = 0;
  for (const w of due) {
    try {
      await upsertWaiver(deps.db, { ...w, status: 'expired' });
      const v = await getViolation(deps.db, w.violationId);
      if (v && v.status === 'waived' && v.waiverId === w.id) {
        await upsertViolations(deps.db, [
          { ...v, status: 'open', waiverId: null, note: `Waiver expired on ${w.expiresOn}.`, lastCheckedAt: now },
        ]);
        await refreshProperty(deps, v.issueId);
        const [rule] = await rulesByIds(deps.db, [v.ruleId]);
        const label = rule ? shortRuleLabel(rule, 80) : v.ruleKey;
        await deps.jira.addComment(v.issueId, expiryComment(w, label));
      }
      await audit(deps.db, 'proviso', 'waiver.expire', w.violationId, { issue: w.issueKey, owner: w.ownerAccountId }, now);
      expired++;
    } catch {
      failed++;
    }
  }
  return { expired, failed };
}

export const MAX_RECHECK = 100;

/** After rules change, queue checks for issues that may be affected. */
export async function enqueueRechecksForRules(deps: Deps, changed: Rule[], reason: string): Promise<number> {
  if (!changed.length) return 0;
  const settings = await loadSettings(deps.db);
  const targets = new Map<string, { issueId: string; issueKey?: string; reason: string }>();
  // Issues with active violations of these rules must be re-evaluated (the rule may no longer be enforced).
  for (const v of await activeViolationsForRules(deps.db, changed.map((r) => r.id))) {
    targets.set(v.issueId, { issueId: v.issueId, issueKey: v.issueKey, reason });
  }
  const confirmedScopes = changed.filter((r) => r.status === 'confirmed').map((r) => r.scope);
  if (confirmedScopes.length) {
    let found: Array<{ id: string; key: string }> = [];
    for (const withComponents of [true, false]) {
      try {
        found = await deps.jira.searchIssues(buildScopeJql(confirmedScopes, settings.projectKeys, withComponents), MAX_RECHECK);
        break;
      } catch {
        // retry without components (unknown component names make JQL fail)
      }
    }
    for (const i of found) if (!targets.has(i.id)) targets.set(i.id, { issueId: i.id, issueKey: i.key, reason });
  }
  const items = [...targets.values()].slice(0, MAX_RECHECK);
  if (items.length) await deps.queue.enqueueChecks(items);
  return items.length;
}

/** Called whenever the confirmed rule set changes. */
export async function onEnforcementChanged(deps: Deps, changed: Rule[], reason: string): Promise<number> {
  await bumpRulesVersion(deps.db);
  return enqueueRechecksForRules(deps, changed, reason);
}
