import { describe, expect, it } from 'vitest';
import { Verdict } from '../src/check/judge';
import {
  Violation,
  applyWrites,
  computeProperty,
  gateMessage,
  mergeVerdicts,
  shortRuleLabel,
  violationId,
} from '../src/check/violations';
import {
  MAX_BLOCK_WAIVER_DAYS,
  MAX_WAIVER_DAYS,
  daysUntilExpiry,
  dueForExpiry,
  expiryComment,
  isExpired,
  todayUtc,
  validateWaiverInput,
  waiverRequestedComment,
} from '../src/check/waivers';
import { VALIDATOR_EXPRESSION } from '../src/jira/validator';
import { rule } from './helpers';

const NOW = '2026-11-02T10:00:00.000Z';
const r1 = rule();
const r2 = rule({ key: 'SPEC-004.1', id: '200:SPEC-004.1', pageId: '200', pageTitle: 'SPEC-004: Checkout flags', severity: 'block' });
const w1 = rule({ key: 'ADR-007.2', id: '100:ADR-007.2', severity: 'warn' });
const rules = new Map([r1, r2, w1].map((r) => [r.id, r]));

const verdict = (ruleId: string, v: Verdict['verdict'], extra: Partial<Verdict> = {}): Verdict => ({
  ruleId, verdict: v, reason: `${v} reason`, evidence: v === 'violates' ? 'log the card' : null, judgedBy: 'signals', confidence: null, ...extra,
});

const merge = (existing: Violation[], verdicts: Verdict[], rs = rules) =>
  mergeVerdicts({ issueId: '1', issueKey: 'PAY-1', existing, verdicts, rules: rs, now: NOW });

describe('mergeVerdicts', () => {
  it('opens violations and review items, ignores passes without history', () => {
    const out = merge([], [verdict(r1.id, 'violates'), verdict(r2.id, 'needs_review'), verdict(w1.id, 'complies')]);
    expect(out.map((v) => [v.ruleKey, v.status])).toEqual([
      ['ADR-007.1', 'open'],
      ['SPEC-004.1', 'needs_review'],
    ]);
    expect(out[0]).toMatchObject({ id: violationId('1', r1.id), firstSeenAt: NOW, severity: 'block', evidence: 'log the card' });
  });

  it('resolves violations that now pass and confirms claimed fixes', () => {
    const [open] = merge([], [verdict(r1.id, 'violates')]);
    const [resolved] = merge([open], [verdict(r1.id, 'complies')]);
    expect(resolved).toMatchObject({ status: 'resolved', resolvedAt: NOW, note: 'Passes on re-check.' });
    const [fixed] = merge([{ ...open, status: 'fix_claimed' }], [verdict(r1.id, 'not_applicable')]);
    expect(fixed.note).toBe('Fix confirmed by re-check.');
    expect(merge([{ ...open, status: 'resolved' }], [verdict(r1.id, 'complies')])).toEqual([]);
  });

  it('keeps waivers and reports failed fix claims', () => {
    const [open] = merge([], [verdict(r1.id, 'violates')]);
    const [stillWaived] = merge([{ ...open, status: 'waived', waiverId: 'w-1', firstSeenAt: '2026-10-01' }], [verdict(r1.id, 'violates')]);
    expect(stillWaived).toMatchObject({ status: 'waived', waiverId: 'w-1', firstSeenAt: '2026-10-01' });
    const [failedFix] = merge([{ ...open, status: 'fix_claimed' }], [verdict(r1.id, 'violates')]);
    expect(failedFix).toMatchObject({ status: 'open', note: 'Marked fixed, but the re-check still finds a violation.' });
  });

  it('restarts firstSeen after a resolved violation reappears', () => {
    const [open] = merge([], [verdict(r1.id, 'violates')]);
    const [again] = mergeVerdicts({ issueId: '1', issueKey: 'PAY-1', existing: [{ ...open, status: 'resolved', firstSeenAt: 'old' }], verdicts: [verdict(r1.id, 'violates')], rules, now: 'later' });
    expect(again.firstSeenAt).toBe('later');
  });

  it('resolves violations whose rule left scope or is no longer enforced', () => {
    const [open] = merge([], [verdict(r1.id, 'violates')]);
    const [outOfScope] = merge([open], []);
    expect(outOfScope.note).toBe('No longer in scope.');
    const retired = new Map(rules);
    retired.set(r1.id, { ...r1, status: 'retired' });
    expect(merge([open], [], retired)[0].note).toBe('Rule is no longer enforced.');
    expect(merge([open], [verdict('unknown', 'violates')], new Map())[0].note).toBe('Rule is no longer enforced.');
  });
});

describe('entity property', () => {
  it('counts blocking, warn, review and waived', () => {
    const vs = merge([], [verdict(r1.id, 'violates'), verdict(r2.id, 'violates'), verdict(w1.id, 'violates')]);
    vs.push({ ...vs[0], id: 'x', ruleId: r1.id, status: 'waived' });
    vs.push({ ...vs[0], id: 'y', status: 'needs_review' });
    vs.push({ ...vs[0], id: 'z', status: 'resolved' });
    const p = computeProperty(vs, rules, NOW, 7);
    expect(p).toEqual({
      v: 1,
      open: 2,
      warn: 1,
      review: 1,
      waived: 1,
      top: 'ADR-007.1 No PII in payment logs; SPEC-004.1 Checkout flags',
      checkedAt: NOW,
      rulesVersion: 7,
    });
    expect(JSON.stringify(p).length).toBeLessThan(32_768);
  });

  it('summarises more than two blocking rules', () => {
    const rs = new Map(rules);
    const extra = rule({ key: 'PM-031.1', id: '300:PM-031.1', pageTitle: 'PM-031: Retry storm' });
    rs.set(extra.id, extra);
    const vs = merge([], [verdict(r1.id, 'violates'), verdict(r2.id, 'violates'), verdict(extra.id, 'violates')], rs);
    expect(computeProperty(vs, rs, NOW, 1).top).toMatch(/\+1 more$/);
  });

  it('labels rules from page titles and truncates', () => {
    expect(shortRuleLabel(r1)).toBe('ADR-007.1 No PII in payment logs');
    expect(shortRuleLabel({ ...r1, pageTitle: '' })).toContain('The payments service');
    expect(shortRuleLabel(r1, 12)).toBe('ADR-007.1 N…');
  });

  it('applies writes over existing rows', () => {
    const [a] = merge([], [verdict(r1.id, 'violates')]);
    expect(applyWrites([a], [{ ...a, status: 'resolved' }])[0].status).toBe('resolved');
  });
});

/**
 * Evaluate the Jira expression with JavaScript semantics (the subset we use is identical).
 * Test-only: the evaluated string is the app's own constant, never external input.
 */
function evalGate(property: unknown): unknown {
  const issue = { key: 'PAY-1', properties: { proviso: property ?? null } as Record<string, unknown> };
  return new Function('issue', `return (${VALIDATOR_EXPRESSION});`)(issue);
}

describe('validator expression', () => {
  it('passes unchecked and clean issues', () => {
    expect(evalGate(null)).toBe(true);
    expect(evalGate({ open: 0, warn: 3 })).toBe(true);
    expect(evalGate({})).toBe(true);
  });

  it('fails with a readable message that matches gateMessage()', () => {
    const p = { v: 1, open: 2, warn: 0, review: 0, waived: 0, top: 'ADR-007.1 PII logging; SPEC-004.1 flags', checkedAt: NOW, rulesVersion: 1 };
    const msg = evalGate(p);
    expect(msg).toBe('Proviso: 2 open blocking violations (ADR-007.1 PII logging; SPEC-004.1 flags). See the Proviso panel.');
    expect(gateMessage(p)).toBe(msg);
    expect(evalGate({ ...p, open: 1, top: '' })).toBe('Proviso: 1 open blocking violation. See the Proviso panel.');
    expect(gateMessage({ ...p, open: 1, top: '' })).toBe('Proviso: 1 open blocking violation. See the Proviso panel.');
    expect(gateMessage(null)).toBeNull();
  });

  it('uses only null-safe access and no unsupported operators', () => {
    expect(VALIDATOR_EXPRESSION).not.toMatch(/===|!==|=>|\bfunction\b|\bnew\b/);
    expect(VALIDATOR_EXPRESSION).toContain("issue.properties['proviso']?.open ?? 0");
    // At most 10 "expensive operations" (entity property reads) per evaluation.
    expect(VALIDATOR_EXPRESSION.match(/issue\.properties/g)!.length).toBeLessThanOrEqual(10);
  });
});

describe('waivers', () => {
  const now = new Date(NOW);
  it('validates owner, reason and expiry', () => {
    expect(validateWaiverInput({ ownerAccountId: '5b10ac8d82e05b22cc7d4ef5', reason: 'Vendor fix ships next sprint.', expiresOn: '2026-11-30' }, now)).toEqual({
      ok: true,
      value: { ownerAccountId: '5b10ac8d82e05b22cc7d4ef5', reason: 'Vendor fix ships next sprint.', expiresOn: '2026-11-30' },
    });
    const bad = validateWaiverInput({ ownerAccountId: '', reason: 'short', expiresOn: '2026-11-01' }, now);
    expect(bad.ok).toBe(false);
    expect(!bad.ok && Object.keys(bad.errors)).toEqual(['owner', 'reason', 'expiresOn']);
    const far = validateWaiverInput({ ownerAccountId: 'abcdefgh', reason: 'x'.repeat(20), expiresOn: '2027-12-31' }, now);
    expect(!far.ok && far.errors.expiresOn).toContain(String(MAX_WAIVER_DAYS));
    const garbage = validateWaiverInput({ ownerAccountId: 'abcdefgh', reason: 'x'.repeat(1001), expiresOn: 'soon' }, now);
    expect(!garbage.ok && garbage.errors).toEqual({ reason: 'Keep the reason under 1000 characters.', expiresOn: 'Pick an expiry date.' });
    expect(validateWaiverInput({ ownerAccountId: 'abcdefgh', reason: 'x'.repeat(20), expiresOn: todayUtc(now) }, now).ok).toBe(true);
  });

  it('expires after the last day has passed', () => {
    const w = { expiresOn: '2026-11-01', status: 'active' as const };
    expect(isExpired(w, now)).toBe(true);
    expect(isExpired({ ...w, expiresOn: '2026-11-02' }, now)).toBe(false);
    expect(isExpired({ ...w, status: 'revoked' }, now)).toBe(false);
    expect(dueForExpiry([w, { ...w, expiresOn: '2027-01-01' }], now)).toHaveLength(1);
  });

  it('enforces two-party governance and 30-day cap for blocking waivers', () => {
    const selfBlock = validateWaiverInput(
      { ownerAccountId: '5b10ac8d82e05b22cc7d4ef5', reason: 'Shipping hotfix today.', expiresOn: '2026-11-10' },
      now,
      { severity: 'block', actorAccountId: '5b10ac8d82e05b22cc7d4ef5', twoPartyWaivers: true },
    );
    expect(selfBlock.ok).toBe(false);
    expect(!selfBlock.ok && selfBlock.errors.owner).toContain('cannot be self-waived');

    const tooLongBlock = validateWaiverInput(
      { ownerAccountId: 'approver-99', reason: 'Vendor fix ships next quarter.', expiresOn: '2026-12-15' },
      now,
      { severity: 'block', actorAccountId: 'requester-1', twoPartyWaivers: true },
    );
    expect(tooLongBlock.ok).toBe(false);
    expect(!tooLongBlock.ok && tooLongBlock.errors.expiresOn).toContain(String(MAX_BLOCK_WAIVER_DAYS));

    const validBlock = validateWaiverInput(
      { ownerAccountId: 'approver-99', reason: 'Vendor redaction lands next sprint.', expiresOn: '2026-11-20' },
      now,
      { severity: 'block', actorAccountId: 'requester-1', twoPartyWaivers: true },
    );
    expect(validBlock.ok).toBe(true);

    // Warnings still allow self-ownership and up to 180 days.
    const validWarn = validateWaiverInput(
      { ownerAccountId: 'requester-1', reason: 'Tracked in Q1 cleanup backlog.', expiresOn: '2027-02-01' },
      now,
      { severity: 'warn', actorAccountId: 'requester-1', twoPartyWaivers: true },
    );
    expect(validWarn.ok).toBe(true);
    expect(daysUntilExpiry('2026-11-02', now)).toBe(0);
    expect(daysUntilExpiry('2026-11-12', now)).toBe(10);
    expect(daysUntilExpiry('2026-11-01', now)).toBe(-1);
  });

  it('keeps pending waiver requests attached across re-checks while open', () => {
    const [open] = merge([], [verdict(r1.id, 'violates')]);
    const [kept] = merge([{ ...open, waiverId: 'w-pending', note: 'Awaiting approval.' }], [verdict(r1.id, 'violates')]);
    expect(kept).toMatchObject({ status: 'open', waiverId: 'w-pending', note: 'Awaiting approval.' });
  });

  it('builds ADF comments for waiver requests and expiries mentioning the owner', () => {
    const c = expiryComment({ ownerAccountId: 'acc-1', expiresOn: '2026-11-01', reason: 'because' }, 'ADR-007.1 PII');
    const nodes = c.content[0].content;
    expect(nodes.find((n) => n.type === 'mention')).toEqual({ type: 'mention', attrs: { id: 'acc-1' } });
    expect(JSON.stringify(c)).toContain('ADR-007.1 PII');

    const reqComment = waiverRequestedComment(
      { ownerAccountId: 'acc-lead', createdBy: 'acc-dev', expiresOn: '2026-11-15', reason: 'Redaction lands Friday.' },
      'ADR-007.1 PII',
    );
    expect(JSON.stringify(reqComment)).toContain('acc-lead');
    expect(JSON.stringify(reqComment)).toContain('acc-dev');
    expect(JSON.stringify(reqComment)).toContain('ship gate remains closed');
  });
});
