import { describe, expect, it } from 'vitest';
import { acceptRisk, approveWaiver, checkIssue, declineWaiver, enqueueRechecksForRules, expireWaivers, markFixed, revokeWaiver, ActionError } from '../src/check/service';
import { processPage, reviewRule } from '../src/rules/service';
import { SAMPLE_ISSUES, SAMPLE_PAGES } from '../src/seed/content';
import { saveSettings } from '../src/settings';
import * as repo from '../src/storage/repo';
import { issue, makeDeps, ScriptedLlm } from './helpers';

const OWNER = '5b10ac8d82e05b22cc7d4ef5';

async function seeded(opts: { llm?: ScriptedLlm | null } = {}) {
  const ctx = await makeDeps({ llm: opts.llm ?? null });
  SAMPLE_PAGES.forEach((p, n) => {
    ctx.confluence.pages.set(String(100 + n), { id: String(100 + n), title: p.title, spaceKey: 'TWDEMO', version: 1, storage: p.body, labels: [p.label] });
  });
  SAMPLE_ISSUES.forEach((s, n) => {
    ctx.jira.add(issue({ id: String(5000 + n), key: `PAY-${n + 1}`, summary: s.summary, description: s.description, components: [s.component], labels: s.labels }));
  });
  for (const [n, p] of SAMPLE_PAGES.entries()) {
    await processPage(ctx.deps, String(100 + n));
    for (const key of p.confirm) await reviewRule(ctx.deps, `${100 + n}:${key}`, 'confirm', 'acc-admin');
  }
  return ctx;
}

describe('sample workspace end to end (deterministic judge)', () => {
  it('flags exactly the issues that break the sample decisions', async () => {
    const ctx = await seeded();
    for (const [n, s] of SAMPLE_ISSUES.entries()) {
      const out = await checkIssue(ctx.deps, `PAY-${n + 1}`);
      const violations = (await repo.violationsForIssue(ctx.db, String(5000 + n))).filter((v) => v.status === 'open');
      expect({ issue: s.ref, rules: violations.map((v) => v.ruleKey).sort() }).toEqual({ issue: s.ref, rules: [...s.expect].sort() });
      const blocking = violations.filter((v) => v.severity === 'block').length;
      expect(out.property?.open).toBe(blocking);
      expect(ctx.jira.property(String(5000 + n))?.open).toBe(blocking);
    }
    const stats = await repo.checkStats(ctx.db);
    expect(stats).toEqual({ checked: 9, blocked: 4 });
    const hero = ctx.jira.property('5000');
    expect(hero?.top).toBe('ADR-007.1 No PII in payments service logs');
  });

  it('keeps the unconfirmed sample rule out of enforcement', async () => {
    const ctx = await seeded();
    const proposed = await repo.rulesByStatus(ctx.db, ['proposed']);
    expect(proposed.map((r) => r.key)).toEqual(['SPEC-004.2']);
  });
});

describe('rule lifecycle', () => {
  it('re-extraction is idempotent for the same version and forced re-runs report unchanged rules', async () => {
    const ctx = await seeded();
    expect((await processPage(ctx.deps, '100')).status).toBe('unchanged');
    const forced = await processPage(ctx.deps, '100', { force: true });
    expect(forced.changes?.every((c) => c.kind === 'unchanged')).toBe(true);
  });

  it('page edits send changed confirmed rules back to review and re-check affected issues', async () => {
    const ctx = await seeded();
    await checkIssue(ctx.deps, 'PAY-1');
    const page = ctx.confluence.pages.get('100')!;
    ctx.confluence.pages.set('100', { ...page, version: 2, storage: page.storage.replace('<td><p>block</p></td>', '<td><p>warn</p></td>') });
    const before = await repo.rulesVersion(ctx.db);
    const out = await processPage(ctx.deps, '100');
    expect(out.changes).toContainEqual({ kind: 'changed', key: 'ADR-007.1' });
    const r = await repo.getRule(ctx.db, '100:ADR-007.1');
    expect(r).toMatchObject({ status: 'proposed', severity: 'warn', previous: { severity: 'block', pageVersion: 1 } });
    expect(await repo.rulesVersion(ctx.db)).toBe(before + 1);
    expect(ctx.queue.items.map((i) => i.issueKey)).toContain('PAY-1');
    // After the re-check the old violation is resolved because the rule is no longer enforced.
    await checkIssue(ctx.deps, 'PAY-1');
    const [v] = await repo.violationsForIssue(ctx.db, '5000');
    expect(v).toMatchObject({ status: 'resolved', note: 'Rule is no longer enforced.' });
    expect(ctx.jira.property('5000')?.open).toBe(0);
  });

  it('removing the label retires rules', async () => {
    const ctx = await seeded();
    const page = ctx.confluence.pages.get('101')!;
    ctx.confluence.pages.set('101', { ...page, version: 2, labels: ['archive'] });
    const out = await processPage(ctx.deps, '101');
    expect(out.status).toBe('ignored');
    expect((await repo.rulesForPage(ctx.db, '101')).map((r) => r.status)).toEqual(['retired']);
    expect((await repo.getPage(ctx.db, '101'))?.status).toBe('ignored');
  });

  it('missing pages and unlabeled pages without history are harmless', async () => {
    const ctx = await makeDeps();
    expect((await processPage(ctx.deps, 'nope')).status).toBe('not_found');
    ctx.confluence.pages.set('9', { id: '9', title: 'Notes', spaceKey: 'S', version: 1, storage: '<p>x</p>', labels: [] });
    expect(await processPage(ctx.deps, '9')).toEqual({ pageId: '9', status: 'ignored', rechecks: 0 });
  });

  it('falls back to the LLM for prose pages and records LLM failures without retiring rules', async () => {
    const llm = new ScriptedLlm([
      { rules: [{ statement: 'Refunds must be idempotent per payment intent.', severity: 'block', quote: 'Refunds must be idempotent per payment intent.', scope: { components: ['payments-api'] } }] },
    ]);
    const ctx = await makeDeps({ llm });
    ctx.confluence.pages.set('7', { id: '7', title: 'ADR-021: Refunds', spaceKey: 'S', version: 1, storage: '<p>Refunds must be idempotent per payment intent.</p>', labels: ['adr'] });
    const out = await processPage(ctx.deps, '7');
    expect(out).toMatchObject({ status: 'extracted', method: 'llm' });
    expect((await repo.rulesForPage(ctx.db, '7'))[0]).toMatchObject({ key: 'ADR-021.1', quoteVerified: true, status: 'proposed' });

    llm.responses.push(new Error('down'), new Error('down'));
    ctx.confluence.pages.set('7', { ...ctx.confluence.pages.get('7')!, version: 2 });
    const failed = await processPage(ctx.deps, '7');
    expect(failed.status).toBe('error');
    expect((await repo.rulesForPage(ctx.db, '7'))[0].status).toBe('proposed');
    expect((await repo.getPage(ctx.db, '7'))?.status).toBe('error');
  });

  it('records pages with no rules when the LLM is off', async () => {
    const ctx = await makeDeps();
    await saveSettings(ctx.db, { llmExtraction: false });
    ctx.confluence.pages.set('8', { id: '8', title: 'Spec', spaceKey: 'S', version: 1, storage: '<p>prose</p>', labels: ['spec'] });
    expect((await processPage(ctx.deps, '8')).status).toBe('no_rules');
  });

  it('reviews: reject, reopen, edit, and guards', async () => {
    const ctx = await seeded();
    const id = '103:SPEC-004.2';
    await expect(reviewRule(ctx.deps, 'missing', 'confirm', 'a')).rejects.toThrow('Rule not found.');
    await expect(reviewRule(ctx.deps, id, 'confirm', 'a', undefined, '999')).rejects.toThrow('does not belong');
    expect((await reviewRule(ctx.deps, id, 'reject', 'a')).status).toBe('rejected');
    expect((await reviewRule(ctx.deps, id, 'reopen', 'a')).status).toBe('proposed');
    const edited = await reviewRule(ctx.deps, id, 'edit', 'a', { severity: 'block', signals: ['chang* wording|copy'], keywords: ['wording'] });
    expect(edited).toMatchObject({ status: 'confirmed', severity: 'block', signals: ['chang* wording|copy'], reviewedBy: 'a' });
    await expect(reviewRule(ctx.deps, id, 'edit', 'a', { statement: 'x' })).rejects.toThrow('too short');
    await expect(reviewRule(ctx.deps, id, 'bogus' as never, 'a')).rejects.toThrow('Unknown action');
    const audit = await repo.recentAudit(ctx.db, 5);
    expect(audit[0].action).toBe('rule.edit');
  });

  it('refuses to review retired rules except reopening', async () => {
    const ctx = await seeded();
    const page = ctx.confluence.pages.get('100')!;
    ctx.confluence.pages.set('100', { ...page, version: 3, labels: [] });
    await processPage(ctx.deps, '100');
    await expect(reviewRule(ctx.deps, '100:ADR-007.1', 'confirm', 'a')).rejects.toThrow('removed from the page');
  });
});

describe('checks and actions', () => {
  it('skips unknown issues and disabled projects', async () => {
    const ctx = await seeded();
    expect((await checkIssue(ctx.deps, 'NOPE-1')).skipped).toBe('not_found');
    await saveSettings(ctx.db, { projectKeys: ['OPS'] });
    expect((await checkIssue(ctx.deps, 'PAY-1')).skipped).toBe('project_disabled');
  });

  it('mark fixed keeps the gate closed until a re-check passes', async () => {
    const ctx = await seeded();
    await checkIssue(ctx.deps, 'PAY-1');
    const [v] = await repo.violationsForIssue(ctx.db, '5000');
    await markFixed(ctx.deps, '5000', v.id, 'acc-dev');
    expect((await repo.getViolation(ctx.db, v.id))?.status).toBe('fix_claimed');
    expect(ctx.queue.items.at(-1)).toMatchObject({ issueId: '5000', reason: 'mark-fixed' });
    // Not actually fixed: re-check reopens.
    await checkIssue(ctx.deps, 'PAY-1');
    expect(await repo.getViolation(ctx.db, v.id)).toMatchObject({ status: 'open', note: 'Marked fixed, but the re-check still finds a violation.' });
    // Fixed for real.
    const i = ctx.jira.issues.get('5000')!;
    ctx.jira.add({ ...i, summary: 'Better context on failed charges', description: 'Log the payment intent id and the masked PAN only.' });
    await markFixed(ctx.deps, '5000', v.id, 'acc-dev');
    await checkIssue(ctx.deps, 'PAY-1');
    expect(await repo.getViolation(ctx.db, v.id)).toMatchObject({ status: 'resolved', note: 'Fix confirmed by re-check.' });
    expect(ctx.jira.property('5000')?.open).toBe(0);
    await expect(markFixed(ctx.deps, '5000', v.id, 'acc-dev')).rejects.toBeInstanceOf(ActionError);
  });

  it('only acts on violations of the issue in context', async () => {
    const ctx = await seeded();
    await checkIssue(ctx.deps, 'PAY-1');
    const [v] = await repo.violationsForIssue(ctx.db, '5000');
    await expect(markFixed(ctx.deps, '5002', v.id, 'x')).rejects.toThrow('no longer exists');
  });

  it('blocking waivers enforce two-party approval, open the gate on sign-off, expire and reopen', async () => {
    const ctx = await seeded();
    await checkIssue(ctx.deps, 'PAY-1');
    const [v] = await repo.violationsForIssue(ctx.db, '5000');

    // Self-waiver and short reasons are rejected.
    await expect(acceptRisk(ctx.deps, '5000', v.id, { ownerAccountId: 'acc-dev', reason: 'Vendor redaction lands next sprint.', expiresOn: '2026-11-03' }, 'acc-dev')).rejects.toMatchObject({
      fieldErrors: { owner: expect.stringContaining('cannot be self-waived') },
    });
    await expect(acceptRisk(ctx.deps, '5000', v.id, { ownerAccountId: OWNER, reason: 'short', expiresOn: '2026-11-03' }, 'acc-dev')).rejects.toMatchObject({
      fieldErrors: { reason: expect.any(String) },
    });
    // Blocking waivers are capped at 30 days.
    await expect(acceptRisk(ctx.deps, '5000', v.id, { ownerAccountId: OWNER, reason: 'Vendor redaction lands next quarter.', expiresOn: '2027-01-15' }, 'acc-dev')).rejects.toMatchObject({
      fieldErrors: { expiresOn: expect.stringContaining('30 days') },
    });

    // Step 1: requester opens a pending waiver; the ship gate stays closed until the risk owner approves.
    const pending = await acceptRisk(ctx.deps, '5000', v.id, { ownerAccountId: OWNER, reason: 'Vendor redaction lands next sprint.', expiresOn: '2026-11-03' }, 'acc-dev');
    expect(pending.status).toBe('pending');
    expect(ctx.jira.property('5000')).toMatchObject({ open: 1, waived: 0 });
    expect(JSON.stringify(ctx.jira.comments[0].body)).toContain(OWNER);

    // Requester and unrelated third parties cannot approve the pending waiver.
    await expect(approveWaiver(ctx.deps, '5000', v.id, 'acc-dev')).rejects.toThrow('cannot approve your own');
    await expect(approveWaiver(ctx.deps, '5000', v.id, 'acc-other')).rejects.toThrow('Only the designated risk owner');

    // Step 2: designated owner approves -> ship gate opens.
    const w = await approveWaiver(ctx.deps, '5000', v.id, OWNER);
    expect(w.status).toBe('active');
    expect(ctx.jira.property('5000')).toMatchObject({ open: 0, waived: 1 });

    // Re-check while waived keeps the waiver.
    await checkIssue(ctx.deps, 'PAY-1');
    expect((await repo.getViolation(ctx.db, v.id))?.status).toBe('waived');
    await expect(acceptRisk(ctx.deps, '5000', v.id, { ownerAccountId: OWNER, reason: 'Again and again.', expiresOn: '2026-11-03' }, 'x')).rejects.toThrow('cannot be waived');

    ctx.setNow('2026-11-03T23:00:00.000Z');
    expect(await expireWaivers(ctx.deps)).toEqual({ expired: 0, failed: 0 });
    ctx.setNow('2026-11-04T00:30:00.000Z');
    expect(await expireWaivers(ctx.deps)).toEqual({ expired: 1, failed: 0 });
    expect(await repo.getViolation(ctx.db, v.id)).toMatchObject({ status: 'open', note: 'Waiver expired on 2026-11-03.' });
    expect(ctx.jira.property('5000')?.open).toBe(1);
    expect(JSON.stringify(ctx.jira.comments[1].body)).toContain(OWNER);
    expect((await repo.waiversForIssue(ctx.db, '5000'))[0]).toMatchObject({ id: w.id, status: 'expired' });
    // Running again does nothing.
    expect(await expireWaivers(ctx.deps)).toEqual({ expired: 0, failed: 0 });
  });

  it('declining or revoking a waiver keeps or reopens the violation, and solo/warn waivers activate immediately', async () => {
    const ctx = await seeded();
    await checkIssue(ctx.deps, 'PAY-1');
    const [v] = await repo.violationsForIssue(ctx.db, '5000');
    await expect(revokeWaiver(ctx.deps, '5000', v.id, 'x')).rejects.toThrow('not waived');

    // Pending request can be declined by the designated owner.
    await acceptRisk(ctx.deps, '5000', v.id, { ownerAccountId: OWNER, reason: 'Accepted for the beta only.', expiresOn: '2026-12-01' }, 'acc-dev');
    await expect(declineWaiver(ctx.deps, '5000', v.id, 'acc-stranger')).rejects.toThrow('Only the requester or designated risk owner');
    await declineWaiver(ctx.deps, '5000', v.id, OWNER);
    expect((await repo.getViolation(ctx.db, v.id))?.waiverId).toBeNull();
    expect((await repo.waiversForIssue(ctx.db, '5000'))[0].status).toBe('declined');

    // Solo sandbox mode (twoPartyWaivers: false) activates blocking waivers in one step.
    await saveSettings(ctx.db, { twoPartyWaivers: false });
    const solo = await acceptRisk(ctx.deps, '5000', v.id, { ownerAccountId: OWNER, reason: 'Accepted for the beta only.', expiresOn: '2026-12-01' }, OWNER);
    expect(solo.status).toBe('active');
    expect(ctx.jira.property('5000')?.open).toBe(0);
    await revokeWaiver(ctx.deps, '5000', v.id, 'x');
    expect((await repo.getViolation(ctx.db, v.id))?.status).toBe('open');
    expect((await repo.waiversForIssue(ctx.db, '5000')).find((x) => x.id === solo.id)?.status).toBe('revoked');
    expect(ctx.jira.property('5000')?.open).toBe(1);

    // Warning-severity violations activate immediately even when two-party blocking waivers are on.
    await saveSettings(ctx.db, { twoPartyWaivers: true });
    await checkIssue(ctx.deps, 'PAY-9');
    const [warnV] = await repo.violationsForIssue(ctx.db, '5008');
    expect(warnV.severity).toBe('warn');
    const warnW = await acceptRisk(ctx.deps, '5008', warnV.id, { ownerAccountId: OWNER, reason: 'Tracked in observability sprint.', expiresOn: '2027-01-15' }, OWNER);
    expect(warnW.status).toBe('active');
    expect((await repo.getViolation(ctx.db, warnV.id))?.status).toBe('waived');
  });

  it('queues re-checks for in-scope issues, retrying JQL without components', async () => {
    const ctx = await seeded();
    ctx.jira.searchResult = [{ id: '5006', key: 'PAY-7' }];
    ctx.jira.searches = [];
    ctx.jira.failSearchWhen = (jql) => jql.includes('component in');
    const rule = (await repo.getRule(ctx.db, '103:SPEC-004.1'))!;
    expect(await enqueueRechecksForRules(ctx.deps, [rule], 'test')).toBe(1);
    expect(ctx.jira.searches).toHaveLength(2);
    expect(await enqueueRechecksForRules(ctx.deps, [], 'test')).toBe(0);
  });

  it('uses LLM verdicts when enabled', async () => {
    const llm = new ScriptedLlm([]);
    const ctx = await seeded({ llm });
    llm.responses.push({ verdicts: [{ rule: '102:PM-031.1', verdict: 'violates', reason: 'Retries immediately in a tight loop.', evidence: 'Retry immediately up to 5 times in a tight loop', confidence: 0.92 }] });
    await checkIssue(ctx.deps, 'PAY-5');
    const [v] = await repo.violationsForIssue(ctx.db, '5004');
    expect(v).toMatchObject({ judgedBy: 'llm', status: 'open', confidence: 0.92 });
    const check = await repo.getIssueCheck(ctx.db, '5004');
    expect(check?.results[0]).toMatchObject({ ruleId: '102:PM-031.1', verdict: 'violates', scopeReasons: ['component card-gateway', 'mentions "card processor"'] });
  });
});

describe('repository odds and ends', () => {
  it('settings, versions, audit, stats and wipe', async () => {
    const ctx = await seeded();
    await checkIssue(ctx.deps, 'PAY-1');
    expect(await repo.getSetting(ctx.db, 'missing', 5)).toBe(5);
    expect((await repo.countViolationsByStatus(ctx.db)).open).toBe(1);
    expect((await repo.recentViolations(ctx.db, 10)).length).toBe(1);
    expect((await repo.listPages(ctx.db)).length).toBe(4);
    expect((await repo.issueChecksByKeys(ctx.db, ['PAY-1']))[0].issueKey).toBe('PAY-1');
    expect(await repo.issueChecksByKeys(ctx.db, [])).toEqual([]);
    expect(await repo.rulesByIds(ctx.db, [])).toEqual([]);
    expect(await repo.activeViolationsForRules(ctx.db, [])).toEqual([]);
    await repo.markCheckQueued(ctx.db, '5000', 'PAY-1', 'PAY', 'now');
    expect((await repo.getIssueCheck(ctx.db, '5000'))?.state).toBe('queued');
    await repo.deleteRulesForPage(ctx.db, '100');
    await repo.deletePage(ctx.db, '100');
    expect(await repo.getPage(ctx.db, '100')).toBeNull();
    expect(await repo.activeWaivers(ctx.db)).toEqual([]);
    await repo.wipeAll(ctx.db);
    expect(await repo.rulesByStatus(ctx.db, ['confirmed', 'proposed'])).toEqual([]);
  });
});

describe('schema bootstrap', () => {
  it('runs migrations once when a table is missing, then retries', async () => {
    const { withSchema } = await import('../src/storage/db');
    let migrated = 0;
    let first = true;
    const flaky = {
      select: async <T,>() => {
        if (first) {
          first = false;
          throw new Error("Table 'rules' doesn't exist");
        }
        return [] as T[];
      },
      execute: async () => {
        throw new Error('syntax error');
      },
    };
    const db = withSchema(flaky, async () => void migrated++);
    expect(await db.select('SELECT 1')).toEqual([]);
    expect(migrated).toBe(1);
    await expect(db.execute('BAD')).rejects.toThrow('syntax error');
    expect(migrated).toBe(1);
  });
});
