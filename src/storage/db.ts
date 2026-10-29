/**
 * Database port. Production uses Forge SQL (MySQL-compatible, see forge-sql.ts); tests use SQLite (sql.js).
 * Queries stay in the common subset: no ON DUPLICATE KEY, upserts use REPLACE INTO, timestamps are ISO strings.
 */
export interface Db {
  select<T>(sql: string, params?: unknown[]): Promise<T[]>;
  execute(sql: string, params?: unknown[]): Promise<{ affectedRows: number }>;
}

export const MIGRATIONS: Array<[string, string]> = [
  [
    'v001_rules',
    `CREATE TABLE IF NOT EXISTS rules (
      id VARCHAR(160) PRIMARY KEY,
      rule_key VARCHAR(64) NOT NULL,
      page_id VARCHAR(40) NOT NULL,
      page_version INT NOT NULL,
      page_title VARCHAR(255) NOT NULL,
      space_key VARCHAR(64) NOT NULL,
      statement TEXT NOT NULL,
      quote TEXT NOT NULL,
      severity VARCHAR(8) NOT NULL,
      scope_json TEXT NOT NULL,
      signals_json TEXT NOT NULL,
      requires_json TEXT NOT NULL,
      status VARCHAR(16) NOT NULL,
      previous_json TEXT,
      quote_verified INT NOT NULL,
      extracted_by VARCHAR(16) NOT NULL,
      reviewed_by VARCHAR(128),
      reviewed_at VARCHAR(32),
      updated_at VARCHAR(32) NOT NULL
    )`,
  ],
  ['v002_rules_page_idx', 'CREATE INDEX idx_rules_page ON rules (page_id)'],
  ['v003_rules_status_idx', 'CREATE INDEX idx_rules_status ON rules (status)'],
  [
    'v004_violations',
    `CREATE TABLE IF NOT EXISTS violations (
      id VARCHAR(200) PRIMARY KEY,
      issue_id VARCHAR(32) NOT NULL,
      issue_key VARCHAR(64) NOT NULL,
      rule_id VARCHAR(160) NOT NULL,
      rule_key VARCHAR(64) NOT NULL,
      severity VARCHAR(8) NOT NULL,
      status VARCHAR(16) NOT NULL,
      verdict VARCHAR(16) NOT NULL,
      reason TEXT NOT NULL,
      evidence TEXT,
      judged_by VARCHAR(16) NOT NULL,
      confidence DOUBLE,
      page_version INT NOT NULL,
      first_seen_at VARCHAR(32) NOT NULL,
      last_checked_at VARCHAR(32) NOT NULL,
      resolved_at VARCHAR(32),
      note TEXT,
      waiver_id VARCHAR(64)
    )`,
  ],
  ['v005_violations_issue_idx', 'CREATE INDEX idx_violations_issue ON violations (issue_id)'],
  ['v006_violations_rule_idx', 'CREATE INDEX idx_violations_rule ON violations (rule_id)'],
  [
    'v007_waivers',
    `CREATE TABLE IF NOT EXISTS waivers (
      id VARCHAR(64) PRIMARY KEY,
      violation_id VARCHAR(200) NOT NULL,
      issue_id VARCHAR(32) NOT NULL,
      issue_key VARCHAR(64) NOT NULL,
      rule_id VARCHAR(160) NOT NULL,
      owner_account_id VARCHAR(128) NOT NULL,
      reason TEXT NOT NULL,
      expires_on VARCHAR(10) NOT NULL,
      status VARCHAR(16) NOT NULL,
      created_by VARCHAR(128) NOT NULL,
      created_at VARCHAR(32) NOT NULL
    )`,
  ],
  ['v008_waivers_due_idx', 'CREATE INDEX idx_waivers_due ON waivers (status, expires_on)'],
  [
    'v009_pages',
    `CREATE TABLE IF NOT EXISTS pages (
      page_id VARCHAR(40) PRIMARY KEY,
      title VARCHAR(255) NOT NULL,
      space_key VARCHAR(64) NOT NULL,
      page_version INT NOT NULL,
      labels_json TEXT NOT NULL,
      status VARCHAR(16) NOT NULL,
      error TEXT,
      extracted_by VARCHAR(16),
      extracted_at VARCHAR(32) NOT NULL
    )`,
  ],
  [
    'v010_issue_checks',
    `CREATE TABLE IF NOT EXISTS issue_checks (
      issue_id VARCHAR(32) PRIMARY KEY,
      issue_key VARCHAR(64) NOT NULL,
      project_key VARCHAR(32) NOT NULL,
      state VARCHAR(16) NOT NULL,
      requested_at VARCHAR(32) NOT NULL,
      checked_at VARCHAR(32),
      rules_version INT NOT NULL,
      open_blocking INT NOT NULL,
      open_warn INT NOT NULL,
      needs_review INT NOT NULL,
      results_json TEXT,
      error TEXT
    )`,
  ],
  ['v011_settings', 'CREATE TABLE IF NOT EXISTS settings (k VARCHAR(64) PRIMARY KEY, v TEXT NOT NULL)'],
  [
    'v012_audit',
    `CREATE TABLE IF NOT EXISTS audit (
      id VARCHAR(64) PRIMARY KEY,
      created_at VARCHAR(32) NOT NULL,
      actor VARCHAR(128) NOT NULL,
      action VARCHAR(64) NOT NULL,
      subject VARCHAR(200) NOT NULL,
      detail TEXT
    )`,
  ],
  ['v013_audit_time_idx', 'CREATE INDEX idx_audit_time ON audit (created_at)'],
];

const MISSING_TABLE = /doesn'?t exist|no such table|unknown table/i;

/** Wrap a Db so that a "table does not exist" error runs migrations once and retries the statement. */
export function withSchema(db: Db, migrate: () => Promise<void>): Db {
  const retry = async <T>(fn: () => Promise<T>): Promise<T> => {
    try {
      return await fn();
    } catch (err) {
      if (!MISSING_TABLE.test(String((err as Error)?.message ?? err))) throw err;
      await migrate();
      return fn();
    }
  };
  return {
    select: (q, p) => retry(() => db.select(q, p)),
    execute: (q, p) => retry(() => db.execute(q, p)),
  };
}
