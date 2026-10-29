/**
 * Deterministic rule extraction from a "Constraints" section of a Confluence page.
 *
 * Recognised layouts, under a heading whose text contains Constraints / Invariants / Rules / Guardrails / Provisos / Tripwires:
 *  1. A table with a header row. Columns are matched by name:
 *     ID | Rule (or Constraint, Statement) | Severity | Scope | Violation signals | Compliant when
 *  2. A bullet list. Each item may start with "MUST" / "MUST NOT" (block) or "SHOULD" / "SHOULD NOT" (warn),
 *     and may end with "(scope: component payments-api; label pii)".
 *
 * Scope cell grammar: `component: a, b; label: c; keyword: d, e; service: f`. Bare values become keywords.
 * Signal cell grammar: phrases separated by ";" or new lines (see check/signals.ts for matching rules).
 */
import { Block } from '../confluence/storage-format';
import { RuleDraft, RuleScope, emptyScope, normaliseScope, parseSeverity, sanitiseKey, validateDraft } from './schema';

const SECTION_RE = /\b(constraints?|invariants?|rules|guardrails?|tripwires?|provisos?|non-negotiables?)\b/i;

type Column = 'key' | 'statement' | 'severity' | 'scope' | 'signals' | 'requires' | 'components' | 'labels' | 'keywords';

const COLUMN_PATTERNS: Array<[Column, RegExp]> = [
  ['key', /^(id|key|#|ref|no\.?|number)$/i],
  ['signals', /signal|violat|red.?flag|smell/i],
  ['requires', /require|compliant|unless|mitigat|must mention|evidence/i],
  ['severity', /severity|level|enforcement|gate|priority/i],
  ['components', /^components?$/i],
  ['labels', /^labels?$/i],
  ['keywords', /^(keywords?|services?)$/i],
  ['scope', /scope|applies|area/i],
  ['statement', /rule|constraint|statement|invariant|requirement|policy|guardrail/i],
];

export function mapHeader(cells: string[]): Partial<Record<Column, number>> {
  const map: Partial<Record<Column, number>> = {};
  cells.forEach((raw, i) => {
    const c = raw.trim();
    for (const [col, re] of COLUMN_PATTERNS) {
      if (map[col] === undefined && re.test(c)) {
        map[col] = i;
        return;
      }
    }
  });
  return map;
}

export function splitList(cell: string | undefined): string[] {
  if (!cell) return [];
  return cell
    .split(/[;\n]|\s•\s/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Parse "component: a, b; label: c; keyword: d" into a scope. */
export function parseScopeCell(cell: string | undefined): RuleScope {
  const scope = emptyScope();
  if (!cell) return scope;
  for (const part of cell.split(/[;\n]/)) {
    const m = /^\s*([a-z ]+?)\s*[:=]\s*(.+)$/i.exec(part);
    const values = (m ? m[2] : part)
      .split(',')
      .map((v) => v.trim().replace(/^["'`]|["'`]$/g, ''))
      .filter(Boolean);
    const kind = m ? m[1].toLowerCase().trim() : 'keyword';
    if (/^components?$/.test(kind)) scope.components.push(...values);
    else if (/^labels?$/.test(kind)) scope.labels.push(...values);
    else if (/^services?$/.test(kind)) {
      scope.components.push(...values);
      scope.keywords.push(...values);
    } else scope.keywords.push(...values);
  }
  return normaliseScope(scope);
}

interface Section {
  heading: string;
  blocks: Block[];
}

export function findConstraintSections(blocks: Block[]): Section[] {
  const sections: Section[] = [];
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    if (b.type !== 'heading' || !SECTION_RE.test(b.text)) continue;
    const body: Block[] = [];
    let j = i + 1;
    for (; j < blocks.length; j++) {
      const n = blocks[j];
      if (n.type === 'heading' && n.level <= b.level) break;
      body.push(n);
    }
    sections.push({ heading: b.text, blocks: body });
    i = j - 1;
  }
  return sections;
}

const MODAL_RE = /^\s*(?:\[(block|warn|blocking|warning)\]\s*|(MUST NOT|MUST|NEVER|SHALL NOT|SHALL|SHOULD NOT|SHOULD)\b)/i;
const TRAILING_SCOPE_RE = /\(\s*scope\s*:\s*([^)]*)\)\s*\.?\s*$/i;

function fromListItem(text: string): Omit<RuleDraft, 'key' | 'quoteVerified' | 'extractedBy'> | null {
  const quote = text.trim();
  let statement = quote;
  let scope = emptyScope();
  const sm = TRAILING_SCOPE_RE.exec(statement);
  if (sm) {
    scope = parseScopeCell(sm[1]);
    statement = statement.slice(0, sm.index).trim();
  }
  const mm = MODAL_RE.exec(statement);
  let severity = parseSeverity(undefined, 'warn');
  if (mm) {
    if (mm[1]) {
      severity = parseSeverity(mm[1]);
      statement = statement.slice(mm[0].length).trim();
    } else {
      severity = /^(must|never|shall)/i.test(mm[2]) ? 'block' : 'warn';
    }
  } else if (!/\b(must|never|shall|required|forbidden|not allowed|prohibited)\b/i.test(statement)) {
    return null; // a plain bullet without normative language is not a rule
  }
  return { statement, severity, scope, signals: [], requires: [], quote };
}

/**
 * Extract rules from parsed page blocks. Returns an empty list when there is no recognisable constraints section.
 * `prefix` is used to number rules that have no explicit id, e.g. "ADR-007" -> "ADR-007.1".
 */
export function extractDeterministic(blocks: Block[], pageText: string, prefix: string): RuleDraft[] {
  const drafts: RuleDraft[] = [];
  const usedKeys = new Set<string>();
  let n = 0;
  const nextKey = (explicit?: string) => {
    n++;
    let key = sanitiseKey(explicit ?? '') || `${prefix}.${n}`;
    // A bare number such as "1" or "R1" becomes "<prefix>.1" so keys are unique across pages for humans.
    if (/^(r|rule)?\d+$/i.test(key)) key = `${prefix}.${key.replace(/^\D+/, '')}`;
    while (usedKeys.has(key)) key = `${key}-${n}`;
    usedKeys.add(key);
    return key;
  };

  for (const section of findConstraintSections(blocks)) {
    for (const b of section.blocks) {
      if (b.type === 'table') {
        const [head, ...body] = b.rows;
        const map = mapHeader(head);
        if (map.statement === undefined) continue;
        for (const row of body) {
          const cell = (c: Column) => (map[c] === undefined ? undefined : row[map[c]!]);
          const statement = cell('statement');
          if (!statement) continue;
          const scope = parseScopeCell(cell('scope'));
          scope.components.push(...splitList(cell('components')?.replace(/,/g, ';')));
          scope.labels.push(...splitList(cell('labels')?.replace(/,/g, ';')));
          scope.keywords.push(...splitList(cell('keywords')?.replace(/,/g, ';')));
          const v = validateDraft(
            {
              key: nextKey(cell('key')),
              statement,
              severity: parseSeverity(cell('severity'), /\b(must|never)\b/i.test(statement) ? 'block' : 'warn'),
              scope,
              signals: splitList(cell('signals')),
              requires: splitList(cell('requires')),
              quote: statement,
              extractedBy: 'table',
            },
            pageText,
            `${prefix}.${n}`,
          );
          if (v.ok) drafts.push(v.draft);
        }
      } else if (b.type === 'listItem') {
        const parsed = fromListItem(b.text);
        if (!parsed) continue;
        const v = validateDraft({ ...parsed, key: nextKey(), extractedBy: 'list' }, pageText, `${prefix}.${n}`);
        if (v.ok) drafts.push(v.draft);
      }
    }
  }
  return drafts;
}
