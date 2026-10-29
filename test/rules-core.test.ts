import { describe, expect, it } from 'vitest';
import {
  canonicalText,
  containsNormalised,
  diffSnapshots,
  docPrefixFromTitle,
  isGlobalScope,
  materiallyDifferent,
  normaliseScope,
  parseSeverity,
  sanitiseKey,
  snapshotOf,
  validateDraft,
} from '../src/rules/schema';
import { reconcile, similarity } from '../src/rules/reconcile';
import { draft, rule } from './helpers';

const page = { pageId: '100', pageVersion: 2, pageTitle: 'ADR-007: No PII in payment logs', spaceKey: 'TW' };
const NOW = '2026-11-02T10:00:00.000Z';

describe('schema', () => {
  it('parses severities with fallback', () => {
    expect(parseSeverity('MUST')).toBe('block');
    expect(parseSeverity(' warning ')).toBe('warn');
    expect(parseSeverity('???', 'block')).toBe('block');
    expect(parseSeverity(3)).toBe('warn');
  });

  it('normalises scope lists (dedupe, trim, label dashes, non-strings dropped)', () => {
    expect(normaliseScope({ components: [' a ', 'A', 3, ''], labels: ['needs review'], keywords: 'x' })).toEqual({
      components: ['a'],
      labels: ['needs-review'],
      keywords: [],
    });
    expect(isGlobalScope(normaliseScope(null))).toBe(true);
  });

  it('sanitises keys and derives prefixes from titles', () => {
    expect(sanitiseKey(' ADR 7 / rule#1 ')).toBe('ADR-7-rule-1');
    expect(docPrefixFromTitle('ADR-7: thing', '9')).toBe('ADR-007');
    expect(docPrefixFromTitle('pm 31 retry storm', '9')).toBe('PM-031');
    expect(docPrefixFromTitle('Random page', '9')).toBe('P9');
  });

  it('validates drafts and verifies quotes with typographic normalisation', () => {
    const v = validateDraft({ statement: 'Retries must wait ≥ 500 ms.', quote: '“Retries must wait ≥ 500 ms.”' }, 'He said "retries   must wait >= 500 ms." loudly', 'K.1');
    expect(v.ok && v.draft.quoteVerified).toBe(true); // curly quotes, ≥ and spacing are normalised
    const v1 = validateDraft({ statement: 'Retries must wait 500 ms.', quote: 'Retries must wait 900 ms.' }, 'retries must wait 500 ms.', 'K.1');
    expect(v1.ok && v1.draft.quoteVerified).toBe(false);
    const v2 = validateDraft({ statement: 'Retries must wait ≥ 500 ms.' }, 'retries must wait >= 500 ms.', 'K.1');
    expect(v2.ok && v2.draft).toMatchObject({ key: 'K.1', quoteVerified: true, severity: 'warn', extractedBy: 'llm' });
    expect(validateDraft(null, '', 'k')).toEqual({ ok: false, error: 'rule is not an object' });
    expect(validateDraft({ statement: 'short' }, '', 'k')).toEqual({ ok: false, error: 'statement is missing or too short' });
    expect(validateDraft({ statement: 'x'.repeat(600) }, '', 'k')).toEqual({ ok: false, error: 'statement is too long' });
    expect(validateDraft({ statement: 'A long enough rule.' }, null, 'k').ok && true).toBe(true);
  });

  it('canonicalises text', () => {
    expect(canonicalText('  A—B ‘x’  ≤ ')).toBe("a-b 'x' <=");
    expect(containsNormalised('abc', '')).toBe(false);
  });

  it('detects material differences and produces field diffs', () => {
    const a = snapshotOf(rule());
    expect(materiallyDifferent(a, { ...a, quote: 'different wording' })).toBe(false);
    expect(materiallyDifferent(a, { ...a, severity: 'warn' })).toBe(true);
    expect(materiallyDifferent(a, { ...a, scope: { ...a.scope, keywords: ['x'] } })).toBe(true);
    const diff = diffSnapshots(a, { ...a, statement: 'New statement here.', scope: { ...a.scope, labels: ['pii'] } });
    expect(diff.map((d) => d.field)).toEqual(['statement', 'labels']);
    expect(diff[1]).toEqual({ field: 'labels', before: '', after: 'pii' });
  });
});

describe('reconcile', () => {
  it('adds new rules as proposed', () => {
    const res = reconcile([], [draft()], page, NOW);
    expect(res.changes.map((c) => c.kind)).toEqual(['added']);
    expect(res.upserts[0]).toMatchObject({ id: '100:ADR-007.1', status: 'proposed', pageVersion: 2 });
    expect(res.enforcementChanged).toBe(false);
  });

  it('keeps confirmed status when the rule is unchanged', () => {
    const existing = [rule({ status: 'confirmed', pageVersion: 1 })];
    const res = reconcile(existing, [draft({ quote: 'Reworded quote that means the same.' })], page, NOW);
    expect(res.changes[0].kind).toBe('unchanged');
    expect(res.upserts[0]).toMatchObject({ status: 'confirmed', pageVersion: 2, quote: 'Reworded quote that means the same.' });
    expect(res.enforcementChanged).toBe(false);
  });

  it('sends changed confirmed rules back to review with a diff snapshot', () => {
    const existing = [rule({ status: 'confirmed', pageVersion: 1, reviewedBy: 'acc-1' })];
    const res = reconcile(existing, [draft({ severity: 'warn' })], page, NOW);
    const c = res.changes[0];
    expect(c.kind).toBe('changed');
    expect(c.kind === 'changed' && c.wasConfirmed).toBe(true);
    expect(res.upserts[0]).toMatchObject({ status: 'proposed', reviewedBy: null, previous: { severity: 'block', pageVersion: 1 } });
    expect(res.enforcementChanged).toBe(true);
  });

  it('keeps rejected rules rejected unless they materially change', () => {
    const rejected = rule({ status: 'rejected' });
    expect(reconcile([rejected], [draft()], page, NOW).upserts[0].status).toBe('rejected');
    expect(reconcile([rejected], [draft({ severity: 'warn' })], page, NOW).upserts[0].status).toBe('proposed');
  });

  it('retires rules removed from the page and revives retired ones as proposed', () => {
    const res = reconcile([rule({ status: 'confirmed' })], [], page, NOW);
    expect(res.changes[0]).toMatchObject({ kind: 'retired', wasConfirmed: true });
    expect(res.upserts[0].previous).not.toBeNull();
    expect(res.enforcementChanged).toBe(true);
    const revived = reconcile([rule({ status: 'retired' })], [draft()], page, NOW);
    expect(revived.upserts[0].status).toBe('proposed');
    expect(reconcile([rule({ status: 'retired' })], [], page, NOW).upserts).toEqual([]);
  });

  it('matches LLM rules by statement similarity, not by index key', () => {
    const existing = [
      rule({ key: 'P1.1', id: '100:P1.1', statement: 'Services must not share a database schema.', extractedBy: 'llm' }),
      rule({ key: 'P1.2', id: '100:P1.2', statement: 'All public endpoints require rate limiting.', extractedBy: 'llm' }),
    ];
    const drafts = [
      draft({ key: 'P1.1', statement: 'All public endpoints must require rate limiting.', extractedBy: 'llm', scope: existing[1].scope, signals: existing[1].signals }),
      draft({ key: 'P1.2', statement: 'Payment tokens expire after 15 minutes.', extractedBy: 'llm' }),
    ];
    const res = reconcile(existing, drafts, page, NOW);
    const byKind = Object.fromEntries(res.changes.map((c) => [c.rule.key, c.kind]));
    expect(byKind['P1.2']).toBe('changed'); // the rate-limit rule kept its old key P1.2
    expect(byKind['P1.1']).toBe('retired');
    const added = res.changes.find((c) => c.kind === 'added');
    expect(added?.rule.key).toBe('P1.2-2');
  });

  it('computes Jaccard similarity', () => {
    expect(similarity('a b c', '')).toBe(0);
    expect(similarity('alpha beta gamma', 'alpha beta gamma')).toBe(1);
    expect(similarity('alpha beta', 'gamma delta')).toBe(0);
  });
});
