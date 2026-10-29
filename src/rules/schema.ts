/**
 * Rule schema: the shape of a Tripwire rule, plus validation and normalisation.
 * Pure module: no Forge imports.
 */

export type Severity = 'block' | 'warn';
export type RuleStatus = 'proposed' | 'confirmed' | 'rejected' | 'retired';
export type ExtractedBy = 'table' | 'list' | 'llm';

export interface RuleScope {
  /** Jira component names (case-insensitive match). */
  components: string[];
  /** Jira labels (case-insensitive match). */
  labels: string[];
  /** Free-text keywords or service names matched against summary/description. */
  keywords: string[];
}

/** A rule as produced by an extractor, before it is stored. */
export interface RuleDraft {
  /** Author-visible id, e.g. "ADR-007.1". Stable across page versions when the page provides it. */
  key: string;
  statement: string;
  severity: Severity;
  scope: RuleScope;
  /** Phrases that indicate a violation (deterministic judge). See check/signals.ts for the grammar. */
  signals: string[];
  /** Phrases that indicate compliance; when set and none match an in-scope issue, the rule is violated. */
  requires: string[];
  /** Exact passage from the source page. */
  quote: string;
  /** True when `quote` was found verbatim (whitespace-normalised) in the page text. */
  quoteVerified: boolean;
  extractedBy: ExtractedBy;
}

/** A stored rule. */
export interface Rule extends RuleDraft {
  /** Internal id: `${pageId}:${key}`. */
  id: string;
  pageId: string;
  pageVersion: number;
  pageTitle: string;
  spaceKey: string;
  status: RuleStatus;
  /** Snapshot of the confirmed rule before the page changed it; drives the diff view. */
  previous: RuleSnapshot | null;
  reviewedBy: string | null;
  reviewedAt: string | null;
  updatedAt: string;
}

export type RuleSnapshot = Pick<
  RuleDraft,
  'statement' | 'severity' | 'scope' | 'signals' | 'requires' | 'quote'
> & { pageVersion: number };

export const SEVERITIES: readonly Severity[] = ['block', 'warn'];
export const RULE_STATUSES: readonly RuleStatus[] = ['proposed', 'confirmed', 'rejected', 'retired'];

export const LIMITS = {
  statement: 500,
  quote: 1000,
  scopeItems: 20,
  scopeItem: 80,
  signals: 20,
  signal: 120,
  key: 40,
} as const;

export function emptyScope(): RuleScope {
  return { components: [], labels: [], keywords: [] };
}

export function normaliseWhitespace(s: string): string {
  return s.replace(/[\s ]+/g, ' ').trim();
}

function cleanList(values: unknown, maxItems: number, maxLen: number): string[] {
  if (!Array.isArray(values)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const v of values) {
    if (typeof v !== 'string') continue;
    const s = normaliseWhitespace(v).slice(0, maxLen);
    const k = s.toLowerCase();
    if (!s || seen.has(k)) continue;
    seen.add(k);
    out.push(s);
    if (out.length >= maxItems) break;
  }
  return out;
}

export function parseSeverity(value: unknown, fallback: Severity = 'warn'): Severity {
  if (typeof value !== 'string') return fallback;
  const v = value.trim().toLowerCase();
  if (['block', 'blocking', 'blocker', 'must', 'critical', 'high', 'error'].includes(v)) return 'block';
  if (['warn', 'warning', 'should', 'medium', 'low', 'info', 'advisory'].includes(v)) return 'warn';
  return fallback;
}

export function normaliseScope(value: unknown): RuleScope {
  const v = (value ?? {}) as Record<string, unknown>;
  return {
    components: cleanList(v.components, LIMITS.scopeItems, LIMITS.scopeItem),
    labels: cleanList(v.labels, LIMITS.scopeItems, LIMITS.scopeItem).map((l) => l.replace(/\s+/g, '-')),
    keywords: cleanList(v.keywords, LIMITS.scopeItems, LIMITS.scopeItem),
  };
}

export function isGlobalScope(scope: RuleScope): boolean {
  return scope.components.length === 0 && scope.labels.length === 0 && scope.keywords.length === 0;
}

/** Make a rule key safe for storage and display. */
export function sanitiseKey(key: string): string {
  return key
    .trim()
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, LIMITS.key);
}

export type DraftValidation = { ok: true; draft: RuleDraft } | { ok: false; error: string };

/**
 * Validate an untrusted rule-shaped object (from an LLM, a UI edit, or a table row).
 * `pageText` is used to verify the quote.
 */
export function validateDraft(input: unknown, pageText: string | null, fallbackKey: string): DraftValidation {
  if (!input || typeof input !== 'object') return { ok: false, error: 'rule is not an object' };
  const r = input as Record<string, unknown>;
  const statement = typeof r.statement === 'string' ? normaliseWhitespace(r.statement) : '';
  if (statement.length < 8) return { ok: false, error: 'statement is missing or too short' };
  if (statement.length > LIMITS.statement) return { ok: false, error: 'statement is too long' };
  const quoteRaw = typeof r.quote === 'string' ? normaliseWhitespace(r.quote).slice(0, LIMITS.quote) : '';
  const quote = quoteRaw || statement;
  const key = sanitiseKey(typeof r.key === 'string' && r.key.trim() ? r.key : fallbackKey) || fallbackKey;
  const extractedBy: ExtractedBy =
    r.extractedBy === 'table' || r.extractedBy === 'list' || r.extractedBy === 'llm' ? r.extractedBy : 'llm';
  return {
    ok: true,
    draft: {
      key,
      statement,
      severity: parseSeverity(r.severity),
      scope: normaliseScope(r.scope),
      signals: cleanList(r.signals, LIMITS.signals, LIMITS.signal),
      requires: cleanList(r.requires, LIMITS.signals, LIMITS.signal),
      quote,
      quoteVerified: pageText === null ? false : containsNormalised(pageText, quote),
      extractedBy,
    },
  };
}

/** Case-insensitive, whitespace-normalised substring test. Also ignores typographic quote differences. */
export function containsNormalised(haystack: string, needle: string): boolean {
  const n = canonicalText(needle);
  if (!n) return false;
  return canonicalText(haystack).includes(n);
}

export function canonicalText(s: string): string {
  return normaliseWhitespace(
    s
      .toLowerCase()
      .replace(/[‘’‚‛]/g, "'")
      .replace(/[“”„‟]/g, '"')
      .replace(/[–—]/g, '-')
      .replace(/≥/g, '>=')
      .replace(/≤/g, '<='),
  );
}

export function snapshotOf(rule: Pick<Rule, keyof RuleSnapshot | 'pageVersion'>): RuleSnapshot {
  return {
    statement: rule.statement,
    severity: rule.severity,
    scope: rule.scope,
    signals: rule.signals,
    requires: rule.requires,
    quote: rule.quote,
    pageVersion: rule.pageVersion,
  };
}

/** True when the enforceable meaning of a rule changed (used to send confirmed rules back to review). */
export function materiallyDifferent(a: RuleSnapshot, b: RuleSnapshot): boolean {
  const norm = (xs: string[]) => xs.map((x) => x.toLowerCase()).sort().join('\u0000');
  return (
    canonicalText(a.statement) !== canonicalText(b.statement) ||
    a.severity !== b.severity ||
    norm(a.scope.components) !== norm(b.scope.components) ||
    norm(a.scope.labels) !== norm(b.scope.labels) ||
    norm(a.scope.keywords) !== norm(b.scope.keywords) ||
    norm(a.signals) !== norm(b.signals) ||
    norm(a.requires) !== norm(b.requires)
  );
}

export interface FieldDiff {
  field: 'statement' | 'severity' | 'components' | 'labels' | 'keywords' | 'signals' | 'requires' | 'quote';
  before: string;
  after: string;
}

/** Human-readable field diff between two snapshots, for the review UI. */
export function diffSnapshots(before: RuleSnapshot, after: RuleSnapshot): FieldDiff[] {
  const out: FieldDiff[] = [];
  const push = (field: FieldDiff['field'], b: string, a: string) => {
    if (canonicalText(b) !== canonicalText(a)) out.push({ field, before: b, after: a });
  };
  push('statement', before.statement, after.statement);
  push('severity', before.severity, after.severity);
  push('components', before.scope.components.join(', '), after.scope.components.join(', '));
  push('labels', before.scope.labels.join(', '), after.scope.labels.join(', '));
  push('keywords', before.scope.keywords.join(', '), after.scope.keywords.join(', '));
  push('signals', before.signals.join('; '), after.signals.join('; '));
  push('requires', before.requires.join('; '), after.requires.join('; '));
  push('quote', before.quote, after.quote);
  return out;
}

export function ruleId(pageId: string, key: string): string {
  return `${pageId}:${key}`;
}

/** Derive a short document prefix such as "ADR-007" or "PM-12" from a page title. */
export function docPrefixFromTitle(title: string, pageId: string): string {
  const m = /\b(ADR|RFC|SPEC|PM|PIR|INC|DR)[-\s_#]?(\d{1,5})\b/i.exec(title);
  if (m) return `${m[1].toUpperCase()}-${m[2].padStart(3, '0')}`;
  return `P${pageId}`;
}
