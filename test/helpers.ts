import initSqlJs, { Database } from 'sql.js';
import { Db, MIGRATIONS } from '../src/storage/db';
import type { ConfluencePage, Deps, IssueRef, JiraPort, CheckRequest } from '../src/ports';
import type { IssueSnapshot } from '../src/check/scope';
import type { LlmProvider, ToolRequest } from '../src/llm/provider';
import { Rule, RuleDraft, emptyScope } from '../src/rules/schema';

let SQL: Awaited<ReturnType<typeof initSqlJs>> | null = null;

/** A real SQL database (SQLite via WASM) behind the Db port, with all migrations applied. */
export async function sqliteDb(): Promise<Db & { raw: Database }> {
  SQL ??= await initSqlJs();
  const raw = new SQL.Database();
  for (const [, ddl] of MIGRATIONS) raw.run(ddl.replace(/DOUBLE/g, 'REAL'));
  const norm = (p: unknown[] = []) => p.map((v) => (v === undefined ? null : typeof v === 'boolean' ? (v ? 1 : 0) : v)) as never[];
  return {
    raw,
    async select<T>(sql: string, params?: unknown[]): Promise<T[]> {
      const stmt = raw.prepare(sql);
      stmt.bind(norm(params));
      const out: T[] = [];
      while (stmt.step()) out.push(stmt.getAsObject() as T);
      stmt.free();
      return out;
    },
    async execute(sql: string, params?: unknown[]) {
      raw.run(sql, norm(params));
      return { affectedRows: raw.getRowsModified() };
    },
  };
}

export function issue(partial: Partial<IssueSnapshot> & { key: string }): IssueSnapshot {
  return {
    id: partial.id ?? String(10000 + Number(partial.key.split('-')[1] ?? 0)),
    projectKey: partial.key.split('-')[0],
    summary: '',
    description: '',
    components: [],
    labels: [],
    linkedPageIds: [],
    linkedPageTitles: [],
    ...partial,
  };
}

export function draft(partial: Partial<RuleDraft> = {}): RuleDraft {
  return {
    key: 'ADR-007.1',
    statement: 'The payments service must not log card numbers.',
    severity: 'block',
    scope: { ...emptyScope(), components: ['payments-api'] },
    signals: ['log* card|pan'],
    requires: [],
    quote: 'The payments service must not log card numbers.',
    quoteVerified: true,
    extractedBy: 'table',
    ...partial,
  };
}

export function rule(partial: Partial<Rule> = {}): Rule {
  const d = draft(partial);
  return {
    ...d,
    id: `100:${d.key}`,
    pageId: '100',
    pageVersion: 1,
    pageTitle: 'ADR-007: No PII in payment logs',
    spaceKey: 'TW',
    status: 'confirmed',
    previous: null,
    reviewedBy: null,
    reviewedAt: null,
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...partial,
  };
}

export class FakeJira implements JiraPort {
  issues = new Map<string, IssueSnapshot>();
  properties = new Map<string, Record<string, unknown>>();
  comments: Array<{ issue: string; body: unknown }> = [];
  searches: string[] = [];
  searchResult: IssueRef[] = [];
  failSearchWhen: (jql: string) => boolean = () => false;

  add(i: IssueSnapshot) {
    this.issues.set(i.id, i);
    return i;
  }
  private find(idOrKey: string) {
    return this.issues.get(idOrKey) ?? [...this.issues.values()].find((i) => i.key === idOrKey) ?? null;
  }
  async getIssue(idOrKey: string) {
    return this.find(idOrKey);
  }
  async setIssueProperty(idOrKey: string, key: string, value: unknown) {
    const i = this.find(idOrKey);
    const id = i?.id ?? idOrKey;
    this.properties.set(`${id}/${key}`, value as Record<string, unknown>);
  }
  property(id: string) {
    return this.properties.get(`${id}/tripwire`) as Record<string, unknown> | undefined;
  }
  async addComment(issue: string, body: unknown) {
    this.comments.push({ issue, body });
  }
  async searchIssues(jql: string) {
    this.searches.push(jql);
    if (this.failSearchWhen(jql)) throw new Error('400 bad jql');
    return this.searchResult;
  }
}

export class FakeConfluence {
  pages = new Map<string, ConfluencePage>();
  async getPage(id: string) {
    return this.pages.get(id) ?? null;
  }
}

export class FakeQueue {
  items: CheckRequest[] = [];
  async enqueueChecks(items: CheckRequest[]) {
    this.items.push(...items);
  }
}

/** Scripted LLM: returns queued responses in order (objects, strings, or Errors to throw). */
export class ScriptedLlm implements LlmProvider {
  name = 'scripted';
  calls: ToolRequest[] = [];
  constructor(public responses: unknown[]) {}
  async callTool(req: ToolRequest) {
    this.calls.push(req);
    const next = this.responses.shift();
    if (next instanceof Error) throw next;
    return next;
  }
}

export async function makeDeps(opts: { llm?: LlmProvider | null; now?: string } = {}) {
  const db = await sqliteDb();
  const jira = new FakeJira();
  const confluence = new FakeConfluence();
  const queue = new FakeQueue();
  let now = new Date(opts.now ?? '2026-11-02T10:00:00.000Z');
  const deps: Deps = {
    db,
    jira,
    confluence,
    queue,
    llm: () => opts.llm ?? null,
    now: () => now,
  };
  return { deps, db, jira, confluence, queue, setNow: (s: string) => (now = new Date(s)) };
}
