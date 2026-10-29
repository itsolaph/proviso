import { describe, expect, it } from 'vitest';
import { anyRequirementMet, firstHit, matchSignal, parseSignal, tokenizeText } from '../src/check/signals';
import { issueText, matchScope, mentions, rulesInScope } from '../src/check/scope';
import { CONFIDENCE_THRESHOLD, buildJudgePrompt, judgeDeterministic, judgeIssue, parseVerdicts } from '../src/check/judge';
import { buildScopeJql, jqlString } from '../src/check/jql';
import { issue, rule, ScriptedLlm } from './helpers';

describe('signals', () => {
  it('parses alternatives, prefixes and phrases', () => {
    expect(parseSignal('log* card|pan dark_launch')).toEqual([
      [{ words: ['log'], prefix: true }],
      [{ words: ['card'], prefix: false }, { words: ['pan'], prefix: false }],
      [{ words: ['dark', 'launch'], prefix: false }],
    ]);
    expect(parseSignal('  ')).toEqual([]);
  });

  it('matches terms in any order within the window', () => {
    expect(matchSignal('We will log the full card number', 'log* card')?.snippet).toContain('log the full card');
    expect(matchSignal('card data then we logging it', 'log* card')).not.toBeNull();
    const far = `log ${'x '.repeat(20)} card`;
    expect(matchSignal(far, 'log* card')).toBeNull();
  });

  it('respects negation before and right after the match', () => {
    expect(matchSignal('Make sure we never log card numbers', 'log* card')).toBeNull();
    expect(matchSignal('Stop logging the PAN', 'log* pan')).toBeNull();
    expect(matchSignal('log the card number redacted', 'log* card')).toBeNull();
    expect(matchSignal('log the masked PAN', 'log* pan')).toBeNull();
  });

  it('matches multi-word phrases and prefixes', () => {
    expect(matchSignal('Ship it as a dark launch', 'dark_launch')).not.toBeNull();
    expect(matchSignal('retrying immediately', 'retr* immediate*')).not.toBeNull();
    expect(matchSignal('retry', 'retr* immediate*')).toBeNull();
    expect(matchSignal('anything', '')).toBeNull();
  });

  it('adds ellipses to snippets from long text', () => {
    const text = 'one two three four five six log the card seven eight nine ten eleven';
    expect(matchSignal(text, 'log* card')?.snippet).toBe('…four five six log the card seven eight nine…');
  });

  it('first hit and requirements', () => {
    expect(firstHit('dump the payload', ['log* card', 'dump* payload'])?.signal).toBe('dump* payload');
    expect(firstHit('nothing', ['log* card'])).toBeNull();
    expect(anyRequirementMet('behind a feature flag', ['flag*'])).not.toBeNull();
    expect(anyRequirementMet('no feature flag needed', ['flag*'])).toBeNull();
    expect(tokenizeText('Retries >= 500ms!')).toEqual(['retries', '>=', '500ms']);
  });
});

describe('scope', () => {
  it('matches whole words case-insensitively', () => {
    expect(mentions('The PAN is shown', 'pan')).toBe(true);
    expect(mentions('company policy', 'pan')).toBe(false);
    expect(mentions('payments-api.v2', 'payments-api')).toBe(true);
    expect(mentions('x', '')).toBe(false);
  });

  it('collects reasons from components, labels, keywords and linked pages', () => {
    const i = issue({ key: 'PAY-1', summary: 'Card number in logs', components: ['Payments-API'], labels: ['PII'], linkedPageIds: ['100'] });
    const m = matchScope({ components: ['payments-api'], labels: ['pii'], keywords: ['card number', 'refund'] }, i, '100');
    expect(m.inScope).toBe(true);
    expect(m.reasons).toEqual(['issue links the source page', 'component payments-api', 'label pii', 'mentions "card number"']);
  });

  it('treats an empty scope as global and an unmatched scope as out of scope', () => {
    const i = issue({ key: 'PAY-2' });
    expect(matchScope({ components: [], labels: [], keywords: [] }, i).reasons).toEqual(['rule applies to all work']);
    expect(matchScope({ components: ['x'], labels: [], keywords: [] }, i).inScope).toBe(false);
  });

  it('only considers confirmed rules', () => {
    const i = issue({ key: 'PAY-3', components: ['payments-api'] });
    const rules = [rule(), rule({ key: 'ADR-007.2', id: '100:ADR-007.2', status: 'proposed' })];
    expect(rulesInScope(rules, i).map((r) => r.rule.key)).toEqual(['ADR-007.1']);
  });

  it('includes linked page titles in the issue text', () => {
    expect(issueText(issue({ key: 'A-1', summary: 's', linkedPageTitles: ['ADR'] }))).toBe('s\nADR');
  });
});

describe('deterministic judge', () => {
  const pii = rule();
  const flag = rule({ key: 'SPEC-004.1', id: '200:SPEC-004.1', signals: [], requires: ['flag*|toggle*'], scope: { components: ['checkout-web'], labels: [], keywords: [] } });

  it('flags a signal hit with evidence', () => {
    const v = judgeDeterministic(pii, issue({ key: 'P-1', description: 'Log the card number on failure' }));
    expect(v.verdict).toBe('violates');
    expect(v.evidence).toContain('log the card number');
    expect(v.judgedBy).toBe('signals');
  });

  it('complies when a signal hits but the requirement is met', () => {
    const r = rule({ requires: ['tokeni*'] });
    expect(judgeDeterministic(r, issue({ key: 'P-1', description: 'log card token, tokenised upstream' })).verdict).toBe('complies');
  });

  it('enforces requirements for in-scope work', () => {
    expect(judgeDeterministic(flag, issue({ key: 'C-1', summary: 'New button' })).verdict).toBe('violates');
    const ok = judgeDeterministic(flag, issue({ key: 'C-2', summary: 'New button behind a feature flag' }));
    expect(ok.verdict).toBe('complies');
    expect(ok.evidence).toContain('flag');
  });

  it('complies when no signal hits and needs review when nothing is defined', () => {
    expect(judgeDeterministic(pii, issue({ key: 'P-2', summary: 'Refactor' })).verdict).toBe('complies');
    const bare = rule({ signals: [], requires: [] });
    const v = judgeDeterministic(bare, issue({ key: 'P-3' }));
    expect(v.verdict).toBe('needs_review');
    expect(v.judgedBy).toBe('none');
  });
});

describe('LLM verdict parsing', () => {
  const r1 = rule();
  const r2 = rule({ key: 'SPEC-004.1', id: '200:SPEC-004.1', requires: ['flag*'] });
  const i = issue({ key: 'PAY-1', summary: 'Log full card payload', description: 'Log the full request payload including the card number.' });

  it('accepts well-formed verdicts and fills missing ones with review', () => {
    const res = parseVerdicts(
      { verdicts: [{ rule: r1.id, verdict: 'violates', reason: 'Logs card numbers.', evidence: 'including the card number', confidence: 0.9 }] },
      [r1, r2],
      i,
    );
    expect(Array.isArray(res)).toBe(true);
    if (!Array.isArray(res)) return;
    expect(res[0]).toMatchObject({ verdict: 'violates', evidence: 'including the card number', judgedBy: 'llm' });
    expect(res[1]).toMatchObject({ ruleId: r2.id, verdict: 'needs_review' });
  });

  it('accepts rule keys as ids and maps uncertain to review', () => {
    const res = parseVerdicts({ verdicts: [{ rule: r1.key, verdict: 'uncertain', reason: '', confidence: 0.4 }] }, [r1], i);
    expect(Array.isArray(res) && res[0].verdict).toBe('needs_review');
    expect(Array.isArray(res) && res[0].reason).toBe('No reason given.');
  });

  it('downgrades low confidence, unfound evidence and evidence-free violations', () => {
    const low = parseVerdicts({ verdicts: [{ rule: r1.id, verdict: 'violates', reason: 'r', evidence: 'card number', confidence: CONFIDENCE_THRESHOLD - 0.1 }] }, [r1], i);
    expect(Array.isArray(low) && low[0].verdict).toBe('needs_review');
    const fake = parseVerdicts({ verdicts: [{ rule: r1.id, verdict: 'violates', reason: 'r', evidence: 'stores CVV in redis', confidence: 0.95 }] }, [r1], i);
    expect(Array.isArray(fake) && fake[0]).toMatchObject({ verdict: 'needs_review', evidence: null });
    const none = parseVerdicts({ verdicts: [{ rule: r1.id, verdict: 'violates', reason: 'r', confidence: 0.95 }] }, [r1], i);
    expect(Array.isArray(none) && none[0].verdict).toBe('needs_review');
    // A "must include" rule may be violated by absence.
    const absent = parseVerdicts({ verdicts: [{ rule: r2.id, verdict: 'violates', reason: 'No flag.', confidence: 0.9 }] }, [r2], i);
    expect(Array.isArray(absent) && absent[0].verdict).toBe('violates');
  });

  it('rejects unusable output', () => {
    expect(parseVerdicts(undefined, [r1], i)).toBe('arguments are not an object');
    expect(parseVerdicts({ verdicts: {} }, [r1], i)).toBe('verdicts is not an array');
    expect(parseVerdicts({ verdicts: [{ rule: 'unknown', verdict: 'violates' }, null, { rule: r1.id, verdict: 'maybe' }] }, [r1], i)).toBe('no usable verdicts');
  });

  it('ignores duplicate verdicts and bad confidence values', () => {
    const res = parseVerdicts(
      { verdicts: [{ rule: r1.id, verdict: 'complies', reason: 'ok', confidence: 7 }, { rule: r1.id, verdict: 'violates', reason: 'x', confidence: 1 }] },
      [r1],
      i,
    );
    expect(Array.isArray(res) && res[0]).toMatchObject({ verdict: 'complies', confidence: null });
  });

  it('builds a prompt with rules, hints and the issue', () => {
    const p = buildJudgePrompt(i, [r1, r2]);
    expect(p).toContain('<work_item key="PAY-1">');
    expect(p).toContain(`id: ${r1.id}`);
    expect(p).toContain('violation hints: log* card|pan');
    expect(p).toContain('compliant only if it shows: flag*');
    expect(p).toContain('Components: (none)');
  });
});

describe('judgeIssue', () => {
  const r1 = rule();
  const i = issue({ key: 'PAY-1', description: 'Log the card number.' });

  it('returns nothing for no rules and uses signals without a provider', async () => {
    expect(await judgeIssue(i, [], { provider: null })).toEqual([]);
    const [v] = await judgeIssue(i, [r1], { provider: null });
    expect(v.judgedBy).toBe('signals');
  });

  it('uses the LLM when available', async () => {
    const llm = new ScriptedLlm([{ verdicts: [{ rule: r1.id, verdict: 'complies', reason: 'Logs are redacted upstream.', confidence: 0.8 }] }]);
    const [v] = await judgeIssue(i, [r1], { provider: llm });
    expect(v).toMatchObject({ verdict: 'complies', judgedBy: 'llm' });
  });

  it('falls back to signals, or review, when the LLM fails twice', async () => {
    const bare = rule({ key: 'X.1', id: '1:X.1', signals: [], requires: [] });
    const llm = new ScriptedLlm([new Error('boom'), 'not json']);
    const [a, b] = await judgeIssue(i, [r1, bare], { provider: llm });
    expect(a).toMatchObject({ verdict: 'violates', judgedBy: 'signals' });
    expect(a.reason).toContain('LLM unavailable');
    expect(b).toMatchObject({ verdict: 'needs_review', judgedBy: 'none' });
    expect(b.reason).toContain('LLM judgement failed');
  });

  it('batches many rules into several calls', async () => {
    const rules = Array.from({ length: 14 }, (_, n) => rule({ key: `R.${n}`, id: `1:R.${n}` }));
    const llm = new ScriptedLlm([
      { verdicts: rules.slice(0, 12).map((r) => ({ rule: r.id, verdict: 'not_applicable', reason: 'n/a', confidence: 1 })) },
      { verdicts: rules.slice(12).map((r) => ({ rule: r.id, verdict: 'complies', reason: 'ok', confidence: 1 })) },
    ]);
    const out = await judgeIssue(i, rules, { provider: llm });
    expect(out).toHaveLength(14);
    expect(llm.calls).toHaveLength(2);
  });
});

describe('JQL', () => {
  it('quotes strings', () => {
    expect(jqlString('a"b\\c')).toBe('"a\\"b\\\\c"');
  });
  it('builds scope queries', () => {
    const jql = buildScopeJql([{ components: ['payments-api'], labels: ['pii'], keywords: ['card number'] }], ['PAY']);
    expect(jql).toBe('project in ("PAY") AND (component in ("payments-api") OR labels in ("pii") OR text ~ "card number") AND statusCategory != Done ORDER BY updated DESC');
    expect(buildScopeJql([{ components: ['x'], labels: [], keywords: [] }], [], false)).toBe('statusCategory != Done ORDER BY updated DESC');
    expect(buildScopeJql([{ components: [], labels: [], keywords: [] }, { components: ['x'], labels: [], keywords: [] }], [])).toBe(
      'statusCategory != Done ORDER BY updated DESC',
    );
  });
});
