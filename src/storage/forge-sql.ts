/**
 * Forge SQL adapter and migration runner. Excluded from unit-test coverage (needs the Forge runtime).
 */
import sql, { migrationRunner, UpdateQueryResponse } from '@forge/sql';
import { Db, MIGRATIONS, withSchema } from './db';

const raw: Db = {
  async select<T>(query: string, params: unknown[] = []): Promise<T[]> {
    const res = await sql.prepare<T>(query).bindParams(...params).execute();
    return res.rows as T[];
  },
  async execute(query: string, params: unknown[] = []) {
    const res = await sql.prepare<UpdateQueryResponse>(query).bindParams(...params).execute();
    return { affectedRows: res.rows.affectedRows };
  },
};

// The runner is a module singleton; enqueue the (immutable) migration list once per runtime instance.
// This flag holds no tenant data, so sharing it across invocations is safe.
let enqueued = false;

export async function runMigrations(): Promise<string[]> {
  if (!enqueued) {
    for (const [name, ddl] of MIGRATIONS) migrationRunner.enqueue(name, ddl);
    enqueued = true;
  }
  return migrationRunner.run();
}

export const forgeDb: Db = withSchema(raw, async () => {
  await runMigrations();
});
