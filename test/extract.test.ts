import { describe, expect, it } from 'vitest';
import { blocksToText, parseStorage } from '../src/confluence/storage-format';
import {
  extractDeterministic,
  findConstraintSections,
  mapHeader,
  parseScopeCell,
  splitList,
} from '../src/rules/extract-deterministic';
import { MAX_RULES, extractWithLlm, validateRulesArgs } from '../src/rules/extract-llm';
import { SAMPLE_PAGES } from '../src/seed/content';
import { ScriptedLlm } from './helpers';

const extract = (xml: string, prefix = 'ADR-001') => {
  const blocks = parseStorage(xml);
  return extractDeterministic(blocks, blocksToText(blocks), prefix);
};

describe('deterministic extraction', () => {
  it('maps header names to columns', () => {
    expect(mapHeader(['ID', 'Rule', 'Severity', 'Scope', 'Violation signals', 'Compliant when'])).toEqual({
      key: 0, statement: 1, severity: 2, scope: 3, signals: 4, requires: 5,
    });
    expect(mapHeader(['Constraint', 'Components', 'Labels', 'Services'])).toEqual({ statement: 0, components: 1, labels: 2, keywords: 3 });
  });

  it('parses scope cells', () => {
    expect(parseScopeCell('component: payments-api, ledger; label: PII; keyword: card number; service: auth-worker; loose')).toEqual({
      components: ['payments-api', 'ledger', 'auth-worker'],
      labels: ['PII'],
      keywords: ['card number', 'auth-worker', 'loose'],
    });
    expect(parseScopeCell(undefined)).toEqual({ components: [], labels: [], keywords: [] });
  });

  it('splits signal lists', () => {
    expect(splitList('a; b\nc')).toEqual(['a', 'b', 'c']);
    expect(splitList(undefined)).toEqual([]);
  });

  it('extracts every sample page with the expected keys', () => {
    for (const page of SAMPLE_PAGES) {
      const blocks = parseStorage(page.body);
      const drafts = extractDeterministic(blocks, blocksToText(blocks), 'X');
      expect(drafts.length).toBeGreaterThan(0);
      for (const key of page.confirm) expect(drafts.map((d) => d.key)).toContain(key);
      for (const d of drafts) {
        expect(d.quoteVerified).toBe(true);
        expect(d.extractedBy).toBe('table');
      }
    }
  });

  it('reads severity, scope, signals and requires from the sample ADR', () => {
    const [r1, r2] = extract(SAMPLE_PAGES[0].body);
    expect(r1.key).toBe('ADR-007.1');
    expect(r1.severity).toBe('block');
    expect(r1.scope.components).toEqual(['payments-api']);
    expect(r1.signals[0]).toBe('log* card|pan|cvv|cardholder');
    expect(r2.severity).toBe('warn');
    expect(r2.scope.labels).toEqual(['analytics']);
    const spec = extract(SAMPLE_PAGES[3].body);
    expect(spec[0].requires).toEqual(['flag*|toggle*|dark_launch|launchdarkly']);
  });

  it('numbers rows without ids and normalises bare numbers', () => {
    const xml = '<h2>Constraints</h2><table><tr><th>#</th><th>Rule</th></tr><tr><td>1</td><td>Services must not share databases.</td></tr><tr><td></td><td>Services should publish events.</td></tr></table>';
    const drafts = extract(xml, 'ADR-020');
    expect(drafts.map((d) => d.key)).toEqual(['ADR-020.1', 'ADR-020.2']);
    expect(drafts[0].severity).toBe('block');
    expect(drafts[1].severity).toBe('warn');
  });

  it('skips tables without a rule column and rows without a statement', () => {
    expect(extract('<h2>Constraints</h2><table><tr><th>Owner</th></tr><tr><td>x</td></tr></table>')).toEqual([]);
    expect(extract('<h2>Constraints</h2><table><tr><th>Rule</th></tr><tr><td></td></tr></table>')).toEqual([]);
  });

  it('extracts normative bullet lists with modal verbs and trailing scope', () => {
    const xml =
      '<h2>Invariants</h2><ul>' +
      '<li>MUST NOT call the ledger synchronously (scope: component: checkout-web; label: ledger)</li>' +
      '<li>SHOULD emit an audit event for every refund.</li>' +
      '<li>[warn] Reports are generated nightly and must be retained.</li>' +
      '<li>Background reading: see the wiki.</li>' +
      '</ul><h2>Other</h2><ul><li>MUST be ignored outside the section</li></ul>';
    const drafts = extract(xml, 'ADR-030');
    expect(drafts.map((d) => [d.key, d.severity])).toEqual([
      ['ADR-030.1', 'block'],
      ['ADR-030.2', 'warn'],
      ['ADR-030.3', 'warn'],
    ]);
    expect(drafts[0].scope).toEqual({ components: ['checkout-web'], labels: ['ledger'], keywords: [] });
    expect(drafts[0].statement).toBe('MUST NOT call the ledger synchronously');
    expect(drafts[2].statement).toBe('Reports are generated nightly and must be retained.');
    expect(drafts[0].extractedBy).toBe('list');
  });

  it('finds sections by heading and stops at the next heading of the same level', () => {
    const blocks = parseStorage('<h2>Rules</h2><p>a</p><h3>Sub</h3><p>b</p><h2>End</h2><p>c</p>');
    const [s] = findConstraintSections(blocks);
    expect(s.heading).toBe('Rules');
    expect(s.blocks.map((b) => ('text' in b ? b.text : ''))).toEqual(['a', 'Sub', 'b']);
  });

  it('returns nothing for a page without a constraints section', () => {
    expect(extract('<h2>Context</h2><p>We must do things.</p>')).toEqual([]);
  });
});

describe('LLM extraction', () => {
  const pageText = 'Decision: The ledger service must not call the card processor directly. It should use the gateway.';

  it('validates rules, verifies quotes and assigns keys', () => {
    const res = validateRulesArgs(
      {
        rules: [
          { statement: 'The ledger must not call the card processor directly.', severity: 'block', quote: 'The ledger service must not call the card processor directly.', scope: { components: ['ledger'] } },
          { statement: 'Use the gateway for processor calls.', severity: 'warn', quote: 'not in the page', scope: {} },
          { statement: 'x' },
          'garbage',
        ],
      },
      pageText,
      'ADR-009',
    );
    expect(typeof res).toBe('object');
    if (typeof res === 'string') return;
    expect(res.drafts.map((d) => d.key)).toEqual(['ADR-009.1', 'ADR-009.2']);
    expect(res.drafts[0].quoteVerified).toBe(true);
    expect(res.drafts[1].quoteVerified).toBe(false);
    expect(res.drafts[0].extractedBy).toBe('llm');
    expect(res.dropped).toBe(2);
  });

  it('rejects malformed arguments', () => {
    expect(validateRulesArgs(null, pageText, 'P')).toBe('arguments are not an object');
    expect(validateRulesArgs({ rules: 'x' }, pageText, 'P')).toBe('rules is not an array');
  });

  it('caps the number of rules', () => {
    const rules = Array.from({ length: MAX_RULES + 5 }, (_, i) => ({ statement: `Rule number ${i} must hold.`, severity: 'warn', quote: '', scope: {} }));
    const res = validateRulesArgs({ rules }, pageText, 'P');
    expect(typeof res !== 'string' && res.drafts.length).toBe(MAX_RULES);
  });

  it('retries once on invalid output then succeeds', async () => {
    const llm = new ScriptedLlm([
      'I think the rules are...',
      { rules: [{ statement: 'The ledger must not call the processor.', severity: 'block', quote: 'should use the gateway', scope: {} }] },
    ]);
    const res = await extractWithLlm(llm, 'ADR-009', pageText, 'ADR-009');
    expect(res.drafts).toHaveLength(1);
    expect(llm.calls).toHaveLength(2);
    expect(llm.calls[1].user).toContain('previous answer was rejected');
    expect(llm.calls[0].user).toContain('<document>');
  });

  it('gives up after two failures and reports the reason', async () => {
    const llm = new ScriptedLlm([new Error('rate limited'), new Error('rate limited')]);
    const res = await extractWithLlm(llm, 'T', 'x'.repeat(70_000), 'P');
    expect(res.drafts).toEqual([]);
    expect(res.error).toContain('rate limited');
    expect(llm.calls[0].user.length).toBeLessThan(61_000);
  });
});
