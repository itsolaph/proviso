/**
 * Reconcile freshly extracted drafts with the rules already stored for a page.
 *
 *  - Unchanged rules keep their status (confirmed stays confirmed) and move to the new page version.
 *  - Changed confirmed rules go back to "proposed" with a snapshot of the confirmed version, so reviewers see a diff.
 *  - Rules no longer on the page are "retired".
 *  - New drafts land as "proposed".
 *
 * Matching: by key when the page supplies explicit ids (tables), otherwise by statement similarity.
 */
import {
  Rule,
  RuleDraft,
  RuleSnapshot,
  canonicalText,
  materiallyDifferent,
  ruleId,
  snapshotOf,
} from './schema';

export interface PageMeta {
  pageId: string;
  pageVersion: number;
  pageTitle: string;
  spaceKey: string;
}

export type ReconcileChange =
  | { kind: 'added'; rule: Rule }
  | { kind: 'unchanged'; rule: Rule }
  | { kind: 'changed'; rule: Rule; wasConfirmed: boolean }
  | { kind: 'retired'; rule: Rule; wasConfirmed: boolean };

export interface ReconcileResult {
  upserts: Rule[];
  changes: ReconcileChange[];
  /** True when the set of enforced (confirmed) rules changed, so affected issues must be re-checked. */
  enforcementChanged: boolean;
}

const tokens = (s: string) => new Set(canonicalText(s).split(/[^a-z0-9>=<]+/).filter((t) => t.length > 2));

export function similarity(a: string, b: string): number {
  const A = tokens(a);
  const B = tokens(b);
  if (!A.size || !B.size) return 0;
  let inter = 0;
  for (const t of A) if (B.has(t)) inter++;
  return inter / (A.size + B.size - inter);
}

export const SIMILARITY_THRESHOLD = 0.5;

function match(existing: Rule[], drafts: RuleDraft[]): Map<RuleDraft, Rule> {
  const pairs = new Map<RuleDraft, Rule>();
  const taken = new Set<string>();
  // 1. Exact key match for structured rules.
  for (const d of drafts) {
    if (d.extractedBy === 'llm') continue;
    const e = existing.find((r) => r.key === d.key && !taken.has(r.id));
    if (e) {
      pairs.set(d, e);
      taken.add(e.id);
    }
  }
  // 2. Statement similarity for the rest (greedy, best first).
  const candidates: Array<{ d: RuleDraft; e: Rule; s: number }> = [];
  for (const d of drafts) {
    if (pairs.has(d)) continue;
    for (const e of existing) {
      if (taken.has(e.id)) continue;
      const s = canonicalText(d.statement) === canonicalText(e.statement) ? 1 : similarity(d.statement, e.statement);
      if (s >= SIMILARITY_THRESHOLD) candidates.push({ d, e, s });
    }
  }
  candidates.sort((x, y) => y.s - x.s);
  for (const c of candidates) {
    if (pairs.has(c.d) || taken.has(c.e.id)) continue;
    pairs.set(c.d, c.e);
    taken.add(c.e.id);
  }
  return pairs;
}

function uniqueKey(base: string, used: Set<string>): string {
  let key = base;
  let i = 2;
  while (used.has(key)) key = `${base}-${i++}`;
  used.add(key);
  return key;
}

export function reconcile(existing: Rule[], drafts: RuleDraft[], page: PageMeta, now: string): ReconcileResult {
  const pairs = match(existing, drafts);
  const upserts: Rule[] = [];
  const changes: ReconcileChange[] = [];
  let enforcementChanged = false;
  const usedKeys = new Set(existing.map((r) => r.key));
  const matched = new Set<string>();

  for (const d of drafts) {
    const prev = pairs.get(d);
    if (prev) {
      matched.add(prev.id);
      const before: RuleSnapshot = snapshotOf(prev);
      const after: RuleSnapshot = { ...snapshotOf({ ...d, pageVersion: page.pageVersion }) };
      const changed = materiallyDifferent(before, after);
      const revived = prev.status === 'retired';
      const base: Rule = {
        ...prev,
        ...d,
        key: prev.key,
        id: prev.id,
        pageVersion: page.pageVersion,
        pageTitle: page.pageTitle,
        spaceKey: page.spaceKey,
        updatedAt: now,
      };
      if (!changed && !revived) {
        // Quote wording may move without changing meaning; keep status.
        const rule = { ...base, status: prev.status, previous: prev.previous };
        upserts.push(rule);
        changes.push({ kind: 'unchanged', rule });
        continue;
      }
      const wasConfirmed = prev.status === 'confirmed';
      if (wasConfirmed) enforcementChanged = true;
      const rule: Rule = {
        ...base,
        // A rejected rule that did not materially change stays rejected; otherwise it needs review again.
        status: prev.status === 'rejected' && !changed ? 'rejected' : 'proposed',
        previous: wasConfirmed ? before : prev.previous,
        reviewedBy: null,
        reviewedAt: null,
      };
      upserts.push(rule);
      changes.push({ kind: 'changed', rule, wasConfirmed });
    } else {
      const key = uniqueKey(d.key, usedKeys);
      const rule: Rule = {
        ...d,
        key,
        id: ruleId(page.pageId, key),
        pageId: page.pageId,
        pageVersion: page.pageVersion,
        pageTitle: page.pageTitle,
        spaceKey: page.spaceKey,
        status: 'proposed',
        previous: null,
        reviewedBy: null,
        reviewedAt: null,
        updatedAt: now,
      };
      upserts.push(rule);
      changes.push({ kind: 'added', rule });
    }
  }

  for (const e of existing) {
    if (matched.has(e.id) || e.status === 'retired') continue;
    const wasConfirmed = e.status === 'confirmed';
    if (wasConfirmed) enforcementChanged = true;
    const rule: Rule = { ...e, status: 'retired', previous: wasConfirmed ? snapshotOf(e) : e.previous, updatedAt: now };
    upserts.push(rule);
    changes.push({ kind: 'retired', rule, wasConfirmed });
  }

  return { upserts, changes, enforcementChanged };
}
