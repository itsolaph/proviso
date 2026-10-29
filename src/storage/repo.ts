/**
 * Repository: all SQL lives here. Every function takes the Db port so tests can run it on SQLite.
 */
import { Rule, RuleSnapshot, RuleStatus, normaliseScope } from '../rules/schema';
import { Violation, ViolationStatus } from '../check/violations';
import { Waiver, WaiverStatus } from '../check/waivers';
import { Verdict } from '../check/judge';
import { Db } from './db';

// ---------- helpers ----------

const json = (v: unknown) => JSON.stringify(v);
function parseJson<T>(s: string | null | undefined, fallback: T): T {
  if (!s) return fallback;
  try {
    return JSON.parse(s) as T;
  } catch {
    return fallback;
  }
}
const num = (v: unknown, fallback = 0) => {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : fallback;
};
const placeholders = (n: number) => Array.from({ length: n }, () => '?').join(', ');

export function newId(): string {
  return globalThis.crypto.randomUUID();
}

// ---------- rules ----------

interface RuleRow {
  id: string;
  rule_key: string;
  page_id: string;
  page_version: number | string;
  page_title: string;
  space_key: string;
  statement: string;
  quote: string;
  severity: string;
  scope_json: string;
  signals_json: string;
  requires_json: string;
  status: string;
  previous_json: string | null;
  quote_verified: number | string;
  extracted_by: string;
  reviewed_by: string | null;
  reviewed_at: string | null;
  updated_at: string;
}

function toRule(r: RuleRow): Rule {
  return {
    id: r.id,
    key: r.rule_key,
    pageId: r.page_id,
    pageVersion: num(r.page_version),
    pageTitle: r.page_title,
    spaceKey: r.space_key,
    statement: r.statement,
    quote: r.quote,
    severity: r.severity === 'block' ? 'block' : 'warn',
    scope: normaliseScope(parseJson(r.scope_json, {})),
    signals: parseJson<string[]>(r.signals_json, []),
    requires: parseJson<string[]>(r.requires_json, []),
    status: r.status as RuleStatus,
    previous: parseJson<RuleSnapshot | null>(r.previous_json, null),
    quoteVerified: num(r.quote_verified) === 1,
    extractedBy: (r.extracted_by as Rule['extractedBy']) ?? 'llm',
    reviewedBy: r.reviewed_by,
    reviewedAt: r.reviewed_at,
    updatedAt: r.updated_at,
  };
}

export async function upsertRules(db: Db, rules: Rule[]): Promise<void> {
  for (const r of rules) {
    await db.execute(
      `REPLACE INTO rules (id, rule_key, page_id, page_version, page_title, space_key, statement, quote, severity,
        scope_json, signals_json, requires_json, status, previous_json, quote_verified, extracted_by, reviewed_by,
        reviewed_at, updated_at) VALUES (${placeholders(19)})`,
      [
        r.id, r.key, r.pageId, r.pageVersion, r.pageTitle.slice(0, 255), r.spaceKey, r.statement, r.quote, r.severity,
        json(r.scope), json(r.signals), json(r.requires), r.status, r.previous ? json(r.previous) : null,
        r.quoteVerified ? 1 : 0, r.extractedBy, r.reviewedBy, r.reviewedAt, r.updatedAt,
      ],
    );
  }
}

export async function getRule(db: Db, id: string): Promise<Rule | null> {
  const rows = await db.select<RuleRow>('SELECT * FROM rules WHERE id = ?', [id]);
  return rows[0] ? toRule(rows[0]) : null;
}

export async function rulesForPage(db: Db, pageId: string): Promise<Rule[]> {
  const rows = await db.select<RuleRow>('SELECT * FROM rules WHERE page_id = ? ORDER BY rule_key', [pageId]);
  return rows.map(toRule);
}

export async function rulesByStatus(db: Db, statuses: RuleStatus[]): Promise<Rule[]> {
  const rows = await db.select<RuleRow>(
    `SELECT * FROM rules WHERE status IN (${placeholders(statuses.length)}) ORDER BY page_title, rule_key`,
    statuses,
  );
  return rows.map(toRule);
}

export async function rulesByIds(db: Db, ids: string[]): Promise<Rule[]> {
  if (!ids.length) return [];
  const rows = await db.select<RuleRow>(`SELECT * FROM rules WHERE id IN (${placeholders(ids.length)})`, ids);
  return rows.map(toRule);
}

export async function deleteRulesForPage(db: Db, pageId: string): Promise<void> {
  await db.execute('DELETE FROM rules WHERE page_id = ?', [pageId]);
}

// ---------- pages ----------

export interface PageRecord {
  pageId: string;
  title: string;
  spaceKey: string;
  pageVersion: number;
  labels: string[];
  status: 'extracted' | 'no_rules' | 'error' | 'ignored';
  error: string | null;
  extractedBy: string | null;
  extractedAt: string;
}

export async function upsertPage(db: Db, p: PageRecord): Promise<void> {
  await db.execute(
    `REPLACE INTO pages (page_id, title, space_key, page_version, labels_json, status, error, extracted_by, extracted_at)
     VALUES (${placeholders(9)})`,
    [p.pageId, p.title.slice(0, 255), p.spaceKey, p.pageVersion, json(p.labels), p.status, p.error, p.extractedBy, p.extractedAt],
  );
}

interface PageRow {
  page_id: string;
  title: string;
  space_key: string;
  page_version: number | string;
  labels_json: string;
  status: string;
  error: string | null;
  extracted_by: string | null;
  extracted_at: string;
}

const toPage = (r: PageRow): PageRecord => ({
  pageId: r.page_id,
  title: r.title,
  spaceKey: r.space_key,
  pageVersion: num(r.page_version),
  labels: parseJson(r.labels_json, []),
  status: r.status as PageRecord['status'],
  error: r.error,
  extractedBy: r.extracted_by,
  extractedAt: r.extracted_at,
});

export async function getPage(db: Db, pageId: string): Promise<PageRecord | null> {
  const rows = await db.select<PageRow>('SELECT * FROM pages WHERE page_id = ?', [pageId]);
  return rows[0] ? toPage(rows[0]) : null;
}

export async function listPages(db: Db): Promise<PageRecord[]> {
  return (await db.select<PageRow>('SELECT * FROM pages ORDER BY title')).map(toPage);
}

export async function deletePage(db: Db, pageId: string): Promise<void> {
  await db.execute('DELETE FROM pages WHERE page_id = ?', [pageId]);
}

// ---------- violations ----------

interface ViolationRow {
  id: string;
  issue_id: string;
  issue_key: string;
  rule_id: string;
  rule_key: string;
  severity: string;
  status: string;
  verdict: string;
  reason: string;
  evidence: string | null;
  judged_by: string;
  confidence: number | string | null;
  page_version: number | string;
  first_seen_at: string;
  last_checked_at: string;
  resolved_at: string | null;
  note: string | null;
  waiver_id: string | null;
}

const toViolation = (r: ViolationRow): Violation => ({
  id: r.id,
  issueId: r.issue_id,
  issueKey: r.issue_key,
  ruleId: r.rule_id,
  ruleKey: r.rule_key,
  severity: r.severity === 'block' ? 'block' : 'warn',
  status: r.status as ViolationStatus,
  verdict: r.verdict as Violation['verdict'],
  reason: r.reason,
  evidence: r.evidence,
  judgedBy: r.judged_by as Violation['judgedBy'],
  confidence: r.confidence === null || r.confidence === undefined ? null : num(r.confidence),
  pageVersion: num(r.page_version),
  firstSeenAt: r.first_seen_at,
  lastCheckedAt: r.last_checked_at,
  resolvedAt: r.resolved_at,
  note: r.note,
  waiverId: r.waiver_id,
});

export async function upsertViolations(db: Db, vs: Violation[]): Promise<void> {
  for (const v of vs) {
    await db.execute(
      `REPLACE INTO violations (id, issue_id, issue_key, rule_id, rule_key, severity, status, verdict, reason, evidence,
        judged_by, confidence, page_version, first_seen_at, last_checked_at, resolved_at, note, waiver_id)
       VALUES (${placeholders(18)})`,
      [
        v.id, v.issueId, v.issueKey, v.ruleId, v.ruleKey, v.severity, v.status, v.verdict, v.reason, v.evidence,
        v.judgedBy, v.confidence, v.pageVersion, v.firstSeenAt, v.lastCheckedAt, v.resolvedAt, v.note, v.waiverId,
      ],
    );
  }
}

export async function violationsForIssue(db: Db, issueId: string): Promise<Violation[]> {
  const rows = await db.select<ViolationRow>('SELECT * FROM violations WHERE issue_id = ? ORDER BY rule_key', [issueId]);
  return rows.map(toViolation);
}

export async function getViolation(db: Db, id: string): Promise<Violation | null> {
  const rows = await db.select<ViolationRow>('SELECT * FROM violations WHERE id = ?', [id]);
  return rows[0] ? toViolation(rows[0]) : null;
}

export async function activeViolationsForRules(db: Db, ruleIds: string[]): Promise<Violation[]> {
  if (!ruleIds.length) return [];
  const rows = await db.select<ViolationRow>(
    `SELECT * FROM violations WHERE rule_id IN (${placeholders(ruleIds.length)}) AND status <> 'resolved'`,
    ruleIds,
  );
  return rows.map(toViolation);
}

export async function countViolationsByStatus(db: Db): Promise<Record<string, number>> {
  const rows = await db.select<{ status: string; n: number | string }>(
    'SELECT status, COUNT(*) AS n FROM violations GROUP BY status',
  );
  return Object.fromEntries(rows.map((r) => [r.status, num(r.n)]));
}

export async function recentViolations(db: Db, limit = 50): Promise<Violation[]> {
  const rows = await db.select<ViolationRow>(
    `SELECT * FROM violations WHERE status <> 'resolved' ORDER BY last_checked_at DESC LIMIT ${Math.max(1, Math.min(200, limit | 0))}`,
  );
  return rows.map(toViolation);
}

// ---------- waivers ----------

interface WaiverRow {
  id: string;
  violation_id: string;
  issue_id: string;
  issue_key: string;
  rule_id: string;
  owner_account_id: string;
  reason: string;
  expires_on: string;
  status: string;
  created_by: string;
  created_at: string;
}

const toWaiver = (r: WaiverRow): Waiver => ({
  id: r.id,
  violationId: r.violation_id,
  issueId: r.issue_id,
  issueKey: r.issue_key,
  ruleId: r.rule_id,
  ownerAccountId: r.owner_account_id,
  reason: r.reason,
  expiresOn: r.expires_on,
  status: r.status as WaiverStatus,
  createdBy: r.created_by,
  createdAt: r.created_at,
});

export async function upsertWaiver(db: Db, w: Waiver): Promise<void> {
  await db.execute(
    `REPLACE INTO waivers (id, violation_id, issue_id, issue_key, rule_id, owner_account_id, reason, expires_on, status,
      created_by, created_at) VALUES (${placeholders(11)})`,
    [w.id, w.violationId, w.issueId, w.issueKey, w.ruleId, w.ownerAccountId, w.reason, w.expiresOn, w.status, w.createdBy, w.createdAt],
  );
}

export async function waiversForIssue(db: Db, issueId: string): Promise<Waiver[]> {
  return (await db.select<WaiverRow>('SELECT * FROM waivers WHERE issue_id = ? ORDER BY created_at DESC', [issueId])).map(toWaiver);
}

export async function waiversDue(db: Db, today: string, limit = 100): Promise<Waiver[]> {
  const rows = await db.select<WaiverRow>(
    `SELECT * FROM waivers WHERE status = 'active' AND expires_on < ? ORDER BY expires_on LIMIT ${Math.max(1, Math.min(500, limit | 0))}`,
    [today],
  );
  return rows.map(toWaiver);
}

export async function activeWaivers(db: Db): Promise<Waiver[]> {
  return (await db.select<WaiverRow>("SELECT * FROM waivers WHERE status = 'active' ORDER BY expires_on")).map(toWaiver);
}

// ---------- issue checks ----------

export type CheckState = 'queued' | 'done' | 'error';

export interface IssueCheck {
  issueId: string;
  issueKey: string;
  projectKey: string;
  state: CheckState;
  requestedAt: string;
  checkedAt: string | null;
  rulesVersion: number;
  openBlocking: number;
  openWarn: number;
  needsReview: number;
  results: CheckResultEntry[];
  error: string | null;
}

/** Per-rule outcome of the last check, including passing rules (violations only stores failures). */
export interface CheckResultEntry {
  ruleId: string;
  verdict: Verdict['verdict'];
  judgedBy: Verdict['judgedBy'];
  scopeReasons: string[];
}

interface IssueCheckRow {
  issue_id: string;
  issue_key: string;
  project_key: string;
  state: string;
  requested_at: string;
  checked_at: string | null;
  rules_version: number | string;
  open_blocking: number | string;
  open_warn: number | string;
  needs_review: number | string;
  results_json: string | null;
  error: string | null;
}

const toCheck = (r: IssueCheckRow): IssueCheck => ({
  issueId: r.issue_id,
  issueKey: r.issue_key,
  projectKey: r.project_key,
  state: r.state as CheckState,
  requestedAt: r.requested_at,
  checkedAt: r.checked_at,
  rulesVersion: num(r.rules_version),
  openBlocking: num(r.open_blocking),
  openWarn: num(r.open_warn),
  needsReview: num(r.needs_review),
  results: parseJson(r.results_json, []),
  error: r.error,
});

export async function upsertIssueCheck(db: Db, c: IssueCheck): Promise<void> {
  await db.execute(
    `REPLACE INTO issue_checks (issue_id, issue_key, project_key, state, requested_at, checked_at, rules_version,
      open_blocking, open_warn, needs_review, results_json, error) VALUES (${placeholders(12)})`,
    [
      c.issueId, c.issueKey, c.projectKey, c.state, c.requestedAt, c.checkedAt, c.rulesVersion, c.openBlocking,
      c.openWarn, c.needsReview, json(c.results), c.error,
    ],
  );
}

export async function getIssueCheck(db: Db, issueId: string): Promise<IssueCheck | null> {
  const rows = await db.select<IssueCheckRow>('SELECT * FROM issue_checks WHERE issue_id = ?', [issueId]);
  return rows[0] ? toCheck(rows[0]) : null;
}

export async function markCheckQueued(db: Db, issueId: string, issueKey: string, projectKey: string, now: string): Promise<void> {
  const prev = await getIssueCheck(db, issueId);
  await upsertIssueCheck(db, {
    issueId,
    issueKey,
    projectKey,
    state: 'queued',
    requestedAt: now,
    checkedAt: prev?.checkedAt ?? null,
    rulesVersion: prev?.rulesVersion ?? 0,
    openBlocking: prev?.openBlocking ?? 0,
    openWarn: prev?.openWarn ?? 0,
    needsReview: prev?.needsReview ?? 0,
    results: prev?.results ?? [],
    error: null,
  });
}

export async function checkStats(db: Db): Promise<{ checked: number; blocked: number }> {
  const rows = await db.select<{ checked: number | string; blocked: number | string | null }>(
    "SELECT COUNT(*) AS checked, SUM(CASE WHEN open_blocking > 0 THEN 1 ELSE 0 END) AS blocked FROM issue_checks WHERE state = 'done'",
  );
  return { checked: num(rows[0]?.checked), blocked: num(rows[0]?.blocked) };
}

export async function issueChecksByKeys(db: Db, keys: string[]): Promise<IssueCheck[]> {
  if (!keys.length) return [];
  const rows = await db.select<IssueCheckRow>(`SELECT * FROM issue_checks WHERE issue_key IN (${placeholders(keys.length)})`, keys);
  return rows.map(toCheck);
}

// ---------- settings ----------

export async function getSetting<T>(db: Db, key: string, fallback: T): Promise<T> {
  const rows = await db.select<{ v: string }>('SELECT v FROM settings WHERE k = ?', [key]);
  return rows[0] ? parseJson<T>(rows[0].v, fallback) : fallback;
}

export async function setSetting(db: Db, key: string, value: unknown): Promise<void> {
  await db.execute('REPLACE INTO settings (k, v) VALUES (?, ?)', [key, json(value)]);
}

export async function rulesVersion(db: Db): Promise<number> {
  return num(await getSetting<number>(db, 'rules_version', 0));
}

export async function bumpRulesVersion(db: Db): Promise<number> {
  const next = (await rulesVersion(db)) + 1;
  await setSetting(db, 'rules_version', next);
  return next;
}

// ---------- audit ----------

export interface AuditEntry {
  id: string;
  createdAt: string;
  actor: string;
  action: string;
  subject: string;
  detail: string | null;
}

export async function audit(db: Db, actor: string, action: string, subject: string, detail: unknown, now: string): Promise<void> {
  await db.execute('INSERT INTO audit (id, created_at, actor, action, subject, detail) VALUES (?, ?, ?, ?, ?, ?)', [
    newId(),
    now,
    actor.slice(0, 128),
    action.slice(0, 64),
    subject.slice(0, 200),
    detail === undefined || detail === null ? null : typeof detail === 'string' ? detail : json(detail),
  ]);
}

export async function recentAudit(db: Db, limit = 30): Promise<AuditEntry[]> {
  const rows = await db.select<{ id: string; created_at: string; actor: string; action: string; subject: string; detail: string | null }>(
    `SELECT * FROM audit ORDER BY created_at DESC LIMIT ${Math.max(1, Math.min(200, limit | 0))}`,
  );
  return rows.map((r) => ({ id: r.id, createdAt: r.created_at, actor: r.actor, action: r.action, subject: r.subject, detail: r.detail }));
}

// ---------- reset ----------

/** Delete everything Tripwire stored about the given pages and issues (sample workspace reset). */
export async function purgeSample(db: Db, pageIds: string[], issueIds: string[]): Promise<void> {
  if (pageIds.length) {
    const ruleIds = (await db.select<{ id: string }>(`SELECT id FROM rules WHERE page_id IN (${placeholders(pageIds.length)})`, pageIds)).map((r) => r.id);
    if (ruleIds.length) {
      await db.execute(`DELETE FROM violations WHERE rule_id IN (${placeholders(ruleIds.length)})`, ruleIds);
      await db.execute(`DELETE FROM waivers WHERE rule_id IN (${placeholders(ruleIds.length)})`, ruleIds);
    }
    await db.execute(`DELETE FROM rules WHERE page_id IN (${placeholders(pageIds.length)})`, pageIds);
    await db.execute(`DELETE FROM pages WHERE page_id IN (${placeholders(pageIds.length)})`, pageIds);
  }
  if (issueIds.length) {
    await db.execute(`DELETE FROM violations WHERE issue_id IN (${placeholders(issueIds.length)})`, issueIds);
    await db.execute(`DELETE FROM waivers WHERE issue_id IN (${placeholders(issueIds.length)})`, issueIds);
    await db.execute(`DELETE FROM issue_checks WHERE issue_id IN (${placeholders(issueIds.length)})`, issueIds);
  }
}

export async function wipeAll(db: Db): Promise<void> {
  for (const t of ['rules', 'violations', 'waivers', 'pages', 'issue_checks', 'audit']) {
    await db.execute(`DELETE FROM ${t}`);
  }
}
