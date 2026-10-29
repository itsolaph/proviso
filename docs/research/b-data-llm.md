# Notes B: Forge data (SQL, KVS), LLM, flags, versions, testing

Researched 2026-10-29. Sources: developer.atlassian.com pages (last-updated dates noted) and the published
npm tarballs (`npm pack`, `.d.ts` read only, no package code executed). Anything not stated in the docs is
marked "not stated".

---

## 4. Package versions to pin (npm `latest`, all published 2026-10-26)

| package | version |
|---|---|
| @forge/api | 8.4.0 |
| @forge/bridge | 7.2.1 |
| @forge/resolver | 2.0.2 |
| @forge/react | 12.4.0 |
| @forge/events | 3.0.9 |
| @forge/sql | 4.0.9 (dep: `@forge/api ^8.4.0`) |
| @forge/llm | 1.0.9 (dep: `@forge/api ^8.4.0`; optional peer `typescript >=5.0.0`) |
| @forge/kvs | 2.1.1 |
| @forge/feature-flags | 2.0.9 |
| @forge/cli | 15.0.0 (`engines.node: ^22.23.4 \|\| ^24.22.1 \|\| >=26.12.1`) |

Runtime (https://developer.atlassian.com/platform/forge/function-reference/nodejs-runtime/,
https://developer.atlassian.com/platform/forge/manifest-reference/):
- `nodejs24.x` is "(recommended)"; `nodejs22.x` and `nodejs20.x` remain valid. Node 20 reached EOL on April 30, 2026.
- Changing `runtime.name` alone does NOT trigger a major upgrade.
- `memoryMB`: default 512, range 128 to 1,024. `architecture`: `arm64` or `x86_64` (default `x86_64`).

```yaml
app:
  runtime:
    name: nodejs24.x
```

Invocation limits (https://developer.atlassian.com/platform/forge/limits-invocation/, updated Sep 1, 2026):
- UI resolvers / user invocations: 25 s runtime. Web trigger, action, rovo:agentConnector: 55 s.
- Async event consumers and scheduled triggers: default 55 s, up to 900 s via `timeoutSeconds`.
- Memory up to 1,024 MB. `/tmp` 512 MB. Payload 5 MB. Front-end `invoke` request 500 KB, response 5 MB.
- Rate limits: 1,200 per user per minute; 7,000 per minute and 300 per second per install.
- Egress: 100 requests per runtime minute per invocation (excludes requestJira/requestConfluence).

Gotchas:
- @forge/api 8.0.0 changelog: "Remove "storage" module from "@forge/api"". `import { storage } from '@forge/api'`
  no longer exists. Use @forge/kvs.
- All Forge packages above share the `@forge/api ^8.4.0` dependency. Pin them together to avoid duplicate copies.

---

## 1. Forge SQL (`@forge/sql`)

Docs:
- https://developer.atlassian.com/platform/forge/storage-reference/sql/ (Jun 17, 2026)
- https://developer.atlassian.com/platform/forge/storage-reference/sql-api/ (execute)
- https://developer.atlassian.com/platform/forge/storage-reference/sql-api-schema/ (migrations)
- https://developer.atlassian.com/platform/forge/storage-reference/sql-query-policy/
- https://developer.atlassian.com/platform/forge/storage-reference/sql-data-types/ (Jul 14, 2026)
- https://developer.atlassian.com/platform/forge/storage-reference/sql-handling-errors/
- https://developer.atlassian.com/platform/forge/manifest-reference/modules/sql/
- https://developer.atlassian.com/platform/forge/limits-sql/

Key constraints:
- "Forge SQL provisions a single database instance per installation." Data is isolated per install, per
  environment, and per Atlassian app. A Jira install cannot read a Confluence install's data.
- The SQL dialect is MySQL-compatible: "currently based on a self-hosted TiDB implementation". The docs say to use
  ANSI SQL and to avoid TiDB-specific features.
- No GA or preview label appears on the pages. The feature is unsupported in Atlassian Government Cloud.
- Scope: the SQL pages don't mention a required scope (KVS pages require `storage:app`, but SQL pages don't).
- Adding the `sql` module to an existing app triggers a major version upgrade, so admins must consent.
- Only one `sql` module is allowed per app.
- Dev, staging, and production all work. Storage caps differ by environment (see limits).
- The data is backed up periodically. Developer console > STORAGE > SQL has "Monitor" and "Manage" (schema viewer).

Per-install limits:
- Stored data: 1 GiB in production, 256 MiB in staging, 128 MiB in development or custom environments.
- Tables: 200. DML: 150 requests per second. DDL: 25 requests per minute.
- Row size: 6 MiB. Total query execution time: 62.5 s within each minute.

Per-query limits:
- Memory: 16 MiB. Request size: 1 MiB. Response size: 4 MiB.
- Timeouts: SELECT 5 s; INSERT, UPDATE, and DELETE 10 s; DDL 20 s.

Unsupported features:
- Foreign keys are not supported. JOIN works, but DELETE does not cascade.
- Each statement may contain only one query.

Query policy: requests that break it are rejected with `SQL_POLICY_VIOLATION`.
- Not allowed: SQL-level `PREPARE`/`EXECUTE`/`DEALLOCATE`, `USE`, multiple statements, and cross-install schema references.
- `SET` is allowed only for `SET @var=...`.
- `SHOW` is allowed only as `SHOW TABLES`, `SHOW COLUMNS`, and `SHOW INDEXES`/`KEYS`.
- Only a whitelist of optimizer hints is allowed.
- These functions trigger an audit: `SLEEP`, `BENCHMARK`, `AES_*`, `SHA2`, `COMPRESS`, and `LOCK TABLES`.
- `INFORMATION_SCHEMA` is allowed.

Manifest (verbatim from the module page):
```yaml
modules:
  sql:
    - key: main
      engine: mysql
```
`engine` is required, and its only value is `mysql`. `key` must match `^[a-zA-Z0-9_-]+$`.

Exact typings (@forge/sql 4.0.9, `out/index.d.ts`):
```ts
export type { Result, UpdateQueryResponse };
export { errorCodes, migrationRunner, sql, ForgeError, ForgeSQLAPIError };
export default sql;

export declare class SqlClient {
    prepare<DataType>(query: string, endpoint?: SqlAPIEndPoints): SqlStatement<Result<DataType>>;
    executeRaw<DataType>(query: string): Promise<Result<DataType>>;
    _provision(): Promise<void>;
    executeDDL<DataType>(query: string): Promise<Result<DataType>>;
}
export declare class SqlStatement<APIResponse> {
    readonly query: string;
    get params(): SqlParameters;           // SqlParameters = any[]
    bindParams(...args: SqlParameters): this;
    execute(): Promise<APIResponse>;
}
export interface UpdateQueryResponse {
    affectedRows: number; fieldCount: number; info: string;
    insertId: number; serverStatus: number; warningStatus: number;
}
export interface Result<DataType = any> {
    rows: DataType extends UpdateQueryResponse ? UpdateQueryResponse : DataType[];
    metadata?: Record<string, any>;
}
export declare class MigrationRunner {
    initialize(): Promise<void>;
    enqueue(name: string, statement: string): MigrationRunner;
    getEnqueued(): MigrationRecord[];               // { name; statement }
    list(): Promise<MigrationVersion[]>;            // { id: number; name: string; migratedAt: Date }
    run(): Promise<string[]>;                       // names of migrations applied
}
export declare const errorCodes: {
    readonly UNKNOWN_ERROR: "UNKNOWN_ERROR";
    readonly SQL_EXECUTION_ERROR: "SQL_EXECUTION_ERROR";
    readonly INVALID_SQL_QUERY: "INVALID_SQL_QUERY";
    readonly QUERY_TIMED_OUT: "QUERY_TIMED_OUT";
    readonly APP_NOT_ENABLED: "APP_NOT_ENABLED";
};
export declare class ForgeSQLAPIError extends ForgeSQLError {
    responseDetails: { status: number; statusText: string; traceId?: string | null };
    code: string; message: string; suggestion?: string; context?: Record<string, unknown>;
}
// also: MigrationExecutionError / MigrationCheckPointError { migrationName; migrationsYetToRun: string[]; cause? }
```

Usage (documented):
```ts
import sql, { UpdateQueryResponse } from '@forge/sql';
const results = await sql
  .prepare<UpdateQueryResponse>(`INSERT INTO cities VALUES (?, ?)`)
  .bindParams('New york', 'USA')
  .execute();

const r = await sql.prepare<City>(`SELECT * FROM cities WHERE name = ?`).bindParams('New York').execute();
r.rows[0].country;
```

Migration pattern (verbatim manifest from the sql-api-schema page). The page recommends an async consumer, which
gets up to 900 s, with enqueueing on install and upgrade:
```yaml
modules:
  consumer:
    - key: schema-migration-consumer
      queue: schema-migration-queue
      function: runMigration
  trigger:
    - key: app-installed-trigger
      function: enqueueMigration
      events:
        - avi:forge:installed:app
        - avi:forge:upgraded:app
  function:
    - key: runMigration
      handler: index.runMigration
      timeoutSeconds: 900
    - key: enqueueMigration
      handler: index.enqueueMigration
```
```ts
import { Queue } from '@forge/events';
const queue = new Queue({ key: 'schema-migration-queue' });
export const enqueueMigration = async () => { await queue.push({}); };
```
The docs show `queue.push({})`, but the @forge/events 3.0.9 typing is
`push(events: PushEvent<T> | PushEvent<T>[])` with `PushEvent { body: T; delayInSeconds?; concurrency? }`.
In TypeScript, use `queue.push({ body: {} })`.
```ts
import { migrationRunner } from '@forge/sql';
const createDBobjects = migrationRunner
  .enqueue('v001_create_users_table', CREATE_USERS_TABLE)
  .enqueue('v002_create_books_table', CREATE_BOOKS_TABLE);
// consumer: retry migrationRunner.run() in a loop for up to RETRY_TIMEOUT_MS = 60000, 2 s backoff, then rethrow
```
Alternative or safety net (verbatim):
```yaml
modules:
  scheduledTrigger:
    - key: my-db-schema
      function: runMigration
      interval: hour
  function:
    - key: runMigration
      handler: index.trigger
```

Data types (all results are JSON-normalised):
- BIGINT and DECIMAL come back as strings. Bind BIGINT values as strings.
- DATE, DATETIME, TIMESTAMP, and TIME come back as strings. BOOLEAN comes back as 0 or 1.
- JSON comes back as a string, and "JSON data types may not be supported in future versions". Store JSON in
  TEXT/VARCHAR instead.

Gotchas:
- `avi:forge:upgraded:app` fires only on MAJOR upgrades. DDL added in minor or patch releases needs a scheduled
  trigger or another mechanism. Run the hourly scheduledTrigger as a backstop.
- The migration code must call `.enqueue(...)` for every migration (all history) before `.run()`. The runner
  tracks applied names (`list()`), so names act as permanent IDs. Never rename or reorder them. Immutability is
  implied but not stated explicitly.
- Make DDL idempotent (`IF NOT EXISTS` / `IF EXISTS`). The 25-DDL-per-minute limit makes retries necessary.
- Avoid `AUTO_INCREMENT` because it causes hotspots. Use `AUTO_RANDOM(S,R)` or UUID as `BINARY(16)`. Note that
  the docs' own example still uses AUTO_INCREMENT.
- The docs show `import migrationRunner from '@forge/sql'`, but the default export is `sql`. Use the named import
  `{ migrationRunner }`.
- Docs list a `SQL_POLICY_VIOLATION` error code, but `errorCodes` in 4.0.9 does NOT include it. Compare
  `err.code === 'SQL_POLICY_VIOLATION'` as a string literal.
- `executeDDL` exists in the typings but isn't documented on the execute or schema pages. Prefer migrationRunner.
- `QUERY_TIMED_OUT`: "the query will continue executing at the database level".
- The DataType generic is not validated. It is a cast only.
- Keep schema changes backward compatible. Old app versions still installed on sites must keep working.

---

## 2. Forge LLMs (`@forge/llm`)

Docs:
- https://developer.atlassian.com/platform/forge/runtime-reference/forge-llms-api/ (Jul 23, 2026)
- https://developer.atlassian.com/platform/forge/runtime-reference/forge-llms-api-reference/ (Aug 3, 2026)
- https://developer.atlassian.com/platform/forge/runtime-reference/forge-llms-models/ (Aug 3, 2026)
- https://developer.atlassian.com/platform/forge/runtime-reference/forge-llms-api-pricing/
- https://developer.atlassian.com/platform/forge/runtime-reference/forge-llms-api-errors/
- https://developer.atlassian.com/platform/forge/manifest-reference/modules/llm/
- https://developer.atlassian.com/platform/forge/limits-llm/ (Sep 30, 2026)
- GA blog (Jul 29, 2026): https://www.atlassian.com/blog/development/forge-llms-api-is-now-ga-heres-how-you-can-build-ai-native-apps-on-atlassian

Status:
- GA. The blog says it "is now generally available for all developers". Preview started in June 2026.
- The current doc pages carry no Preview or EAP label. No opt-in or EAP enrollment is mentioned.
- "Apps using this API are badged as Runs on Atlassian." Adding the `llm` module keeps eligibility.
- Models are hosted on Amazon Bedrock (per the blog).

Manifest (verbatim):
```yaml
modules:
  llm:
    - key: main-llm
      model:
        - claude
```
- `model` is `string[]` of model families. Currently only `claude`.
- Only one `llm` module is allowed per app.
- Adding the module, or a new model family, triggers a major version upgrade with admin approval.
- Using the SDK without the module fails `forge lint`. The error is "LLM package is used but 'llm' module is not
  defined in the manifest". Lint can auto-fix it.

Models (models page, Aug 3, 2026). All are ACTIVE.

| Model ID | Tentative retirement date ("not sooner than") |
|---|---|
| `claude-haiku-4-5-20251001` | Oct 15, 2026 |
| `claude-sonnet-4-5-20250929` | Sep 29, 2026 |
| `claude-sonnet-4-6` | Feb 17, 2027 |
| `claude-sonnet-5` | Jun 30, 2027 |
| `claude-opus-4-6` | Feb 5, 2027 |
| `claude-opus-4-7` | Apr 16, 2027 |
| `claude-opus-4-8` | May 28, 2027 |
| `claude-opus-5` | Jul 24, 2027 |

- Use `list()` at runtime to get live status (`active` | `deprecated`).
- Only text input and output is supported. There is no multimodal support.
- `temperature` and `top_p` cannot be sent together.
- `claude-opus-4-7`, `claude-opus-4-8`, `claude-opus-5`, and `claude-sonnet-5` do NOT support `temperature` or
  `top_p` at all. Omit both for these models.

Limits (per installation):
- 100 requests per minute.
- 500,000 tokens per minute (per model).
- Context window (input / output): Haiku 200K / 64K; Sonnet and Opus 1M / 128K.
- Inference time: 5 min max. That is reachable only from an async events consumer with `timeoutSeconds` >= 300.
  Otherwise the function's own timeout applies: 25 s for a UI resolver, 55 s for a web trigger.

Pricing:
- There is no free allowance. All tokens are billed to the app developer on the Forge bill.
- Credits per 1M tokens: Opus 4.6 = 50, Sonnet 4.5 = 30, Haiku 4.5 = 10.
- Credit rates: input $0.10 per credit, output $0.50 per credit. That works out to $5/$25, $3/$15, and $1/$5 per
  1M input/output tokens.
- The pricing table lists only those three models.
- Requests go through the same moderation as Atlassian first-party AI. High-risk messages are blocked.

Exact typings (@forge/llm 1.0.9):
```ts
import { chat, stream, list } from '@forge/llm';
// index.d.ts
declare const chat:   (prompt: Prompt) => Promise<LlmResponse>;
declare const stream: (prompt: Prompt) => Promise<StreamResponse>;
declare const list:   () => Promise<ModelListResponse>;
export type Prompt = LlmRequest & { model: string };
export type ChatResponse = LlmResponse;
export type ToolSchema = Tool;
export type { Message, ToolCall, Usage, ModelListResponse, ModelDetails, StreamResponse };
export { ForgeLlmError, PromptValidationError };

interface LlmRequest {
    messages: Message[];
    temperature?: number;
    max_completion_tokens?: number;
    top_p?: number;
    tools?: Tool[];
    tool_choice?: ToolChoice;
}
type Message = SystemMessage | UserMessage | AssistantMessage | ToolMessage;
interface SystemMessage    { content: Content; role: 'system' }
interface UserMessage      { content: Content; role: 'user' }
interface ToolMessage      { content: Content; role: 'tool'; tool_call_id?: string; name?: string }
interface AssistantMessage { content: Content; role: 'assistant'; tool_calls?: ToolCall[] }
type Content = string | ContentPart[];
type ContentPart = TextPart;
interface TextPart { type: 'text'; text: string }
interface Tool { type: 'function'; function: { name: string; description: string; parameters: Record<string, unknown> } }
type ToolChoice = 'auto' | 'none' | 'required' | { type: 'function'; function: { name: string } };
interface ToolCall { id: string; type: 'function'; index: number; function: { name: string; arguments: object } }
interface LlmResponse { choices: Choice[]; usage?: Usage }
interface Choice { finish_reason: string; index?: number; message: AssistantMessage }
interface Usage { input_tokens?: number; output_tokens?: number; total_tokens?: number }
interface ModelListResponse { models: ModelDetails[] }
interface ModelDetails { model: string; status: 'active' | 'deprecated' }
declare class StreamResponse implements AsyncIterable<ChatResponse> {
    [Symbol.asyncIterator](): AsyncIterator<ChatResponse>;
    close(): Promise<void> | undefined;
}
// errors.d.ts
class ForgeLlmError extends Error {}
class PromptValidationError extends ForgeLlmError {}          // client-side validation
class ForgeLlmAPIError extends ForgeLlmError { code?: string; status: number; statusText: string; traceId?: string | null }
class StreamResponseError extends ForgeLlmError {}
// validators.d.ts: ChatRoles = ['system','user','assistant','tool']
```
`ForgeLlmAPIError` and `StreamResponseError` are not re-exported from the index. Detect them with
`err instanceof ForgeLlmError` plus `status`/`code` duck-typing.

Documented example:
```ts
const response = await chat({
  model: "claude-opus-4-6",
  messages: [{ role: "user", content: "Write a short poem about Forge LLMs." }],
});
// on error the docs log err.context?.responseText
```
In the README, a response with a tool call has `finish_reason: "tool_use"`, and `tool_calls[].function.arguments`
arrives as an already-parsed object.

JSON / structured output:
- The typings have no `response_format`, JSON mode, or schema option.
- The only typed mechanism is tool calling. The idea is to define one `Tool` whose `parameters` is a JSON Schema,
  set `tool_choice: { type: 'function', function: { name } }`, and read `choices[0].message.tool_calls[0].function.arguments`.
  This is inferred from the typings. The docs do not describe it as a structured-output feature.
- Always validate the result (for example with zod), because `arguments` is typed `object`.

Gotchas:
- `message.content` may be a string OR `TextPart[]`. Normalize both shapes.
- `usage` and its fields are optional.
- `claude-sonnet-4-5-20250929` and `claude-haiku-4-5-20251001` may be retired soon after Sep/Oct 2026. Prefer
  `claude-sonnet-4-6`, `claude-sonnet-5`, or `claude-haiku-4-5` (check `list()`). Make the model ID config-driven.
- Don't send `temperature` to sonnet-5 or opus-4-7+, or the request fails validation.
- A UI resolver (25 s) is too short for long generations. Run LLM work in a `consumer` with
  `timeoutSeconds: 300` or more and report progress. Docs have a tutorial: "Handling long-running LLM processes
  with Forge Realtime".
- Streams can end without a `finish_reason`, and no exception is thrown for incomplete streams. Check for
  `finish_reason` and retry with accumulated context. Always call `close()` in `finally`.
- The README examples put the `system` message after `user`. The docs don't state any ordering rule.
- Every token costs money, and there is no free tier. Log `usage` per call.

---

## 3. Storage: KVS / Custom Entity Store (`@forge/kvs`) and feature flags

Docs:
- https://developer.atlassian.com/platform/forge/storage-reference/kvs/ (Aug 21, 2026)
- https://developer.atlassian.com/platform/forge/storage-reference/storage-api-custom-entities/
- https://developer.atlassian.com/platform/forge/storage-reference/entities-manifest/ (May 19, 2026)
- https://developer.atlassian.com/platform/forge/storage-reference/kvs-migration-from-legacy/
- https://developer.atlassian.com/platform/forge/limits-kvs-ce/ (Sep 28, 2026)

Key constraints:
- Scope `storage:app` is required:
  ```yaml
  permissions:
    scopes:
      - storage:app
  ```
- Legacy `storage` from @forge/api has received no feature updates since Mar 17, 2025, and was removed in
  @forge/api 8.0.0. Transactions exist only in @forge/kvs.
- Data is namespaced per app, installation, environment, and Atlassian app. Keys don't need install IDs.
- Values can be any JSON type except `null` (serialized with `JSON.stringify`). Writes default to last-write-wins,
  and single-key writes are atomic.
- Keys: max 500 characters, regex `/^(?!\s+$)[a-zA-Z0-9:._\s-#]+$/`, ordered lexicographically.
- Values: max 240 KiB, object depth 31.
- Per-install throughput: 1000 RPS. Reads 4000 and writes 4000 per minute, in 10 KB units (each request rounded
  up to 10 KB, so batching helps).
- Per-key throughput: reads 12 MB/s, writes 1 MB/s.
- Transactions: max 25 operations, unique keys, 4 MB payload. A transaction counts as one write.
- Custom entities: max 20 entities per app, 7 custom indexes and 50 attributes per entity.
- Entity names: 3 to 60 characters. Attribute names: max 30 characters. Index names: 3 to 50 characters.
- Index value sizes: range values up to 900 bytes, partition values up to 1700 bytes.
- Queries: max 100 conditions per query.
- Entity attribute types: `string`, `integer` (int32), `float`, `boolean`, `any`. Types are strictly enforced.
- KVS reads and writes are billable above the free monthly allowance. Writes are "significantly more expensive".

Entity manifest (syntax, verbatim). It goes under `app:`:
```yaml
app:
  storage:
    entities:
      - name: <custom entity name>
        attributes:
          <attribute1>:
            type: <type>
        indexes:
          - <attributeN>
          - name: <by-any-name>
            partition:
              - <attribute1>
            range:
              - <attributeN>
```

Exact typings (@forge/kvs 2.1.1):
```ts
import { kvs, WhereConditions, FilterConditions, Filter, Sort, MetadataField } from '@forge/kvs'; // also default export kvs
interface Kvs {
  get<T>(key: string): Promise<T | undefined>;
  get<T>(key: string, options: GetOptions): Promise<GetResult<T> | undefined>;
  set<T>(key: string, value: T, options?: SetOptions): Promise<void>;          // SetOptions { ttl?: { value: number; unit: 'SECONDS'|'MINUTES'|'HOURS'|'DAYS' } }
  set<T>(key: string, value: T, options: PolicySetOptions): Promise<void>;     // { keyPolicy: 'OVERRIDE' | 'FAIL_IF_EXISTS', ttl? }
  set<T, U = T>(key: string, value: T, options: OverrideAndReturnSetOptions): Promise<SetResult<U> | undefined>;
  batchSet<T>(items: Array<{ key: string; value: T; entityName?: string; options?: SetOptions }>): Promise<BatchResult>;
  batchGet<T>(items: Array<{ key: string; entityName?: string }>): Promise<BatchGetResult<T>>;
  batchDelete(items: Array<{ key: string; entityName?: string }>): Promise<BatchResult>;
  delete(key: string): Promise<void>;
  query(options?: QueryOptions): QueryBuilder;
  getSecret<T>(key: string): Promise<T | undefined>;
  setSecret<T>(key: string, value: T, options?: SetOptions): Promise<void>;
  deleteSecret(key: string): Promise<void>;
  entity<T>(entityName: string): KvsEntity<T>;
  transact(): TransactionBuilder;
}
interface QueryBuilder {
  where(property: 'key', condition: BeginsWithClause): QueryBuilder;
  cursor(cursor: string): QueryBuilder;
  limit(limit: number): QueryBuilder;
  getMany<T>(): Promise<ListResult<T>>;            // { results: { key; value; expireTime? }[]; nextCursor?: string }
  getOne<T>(): Promise<Result<T> | undefined>;
}
interface KvsEntity<T> {
  get(key: string): Promise<T | undefined>;
  set(key: string, value: T, options?: SetOptions): Promise<void>;
  delete(key: string): Promise<void>;
  query(options?: QueryOptions): IndexQueryBuilder<T>;   // .index(name, { partition?: unknown[] })
}
interface EntityQueryBuilder<T> {
  where(condition: EntityWhereClauses): this;
  filters(filters: AndFilter<T> | OrFilter<T>): this;
  sort(sort: Sort): this; cursor(cursor: string): this; limit(limit: number): this;
  getOne(): Promise<Result<T> | undefined>; getMany(): Promise<ListResult<T>>;
}
interface TransactionBuilder {
  set<T>(key: string, value: T, entity?: EntityConditions<T>, options?: SetOptions): this;
  delete<T>(key: string, entity?: EntityConditions<T>): this;
  check<T>(key: string, entity: EntityRequiredConditions<T>): this;
  execute(): Promise<void>;
}
// WhereConditions: beginsWith, between, equalTo, greaterThan(EqualTo), lessThan(EqualTo)
// FilterConditions: + contains, notContains, notEqualTo, exists, notExists
// errors: ForgeKvsError, ForgeKvsAPIError { responseDetails; code; context }
```
Examples (docs):
```ts
await kvs.set('foo', 'bar');
await kvs.query().where('key', WhereConditions.beginsWith('fo')).getMany();
await kvs.entity('employee').query().index('by-age').where(WhereConditions.greaterThan(30)).sort(Sort.DESC).getMany();
```

KVS gotchas:
- Use `beginsWith`, not the legacy `startsWith`. `SortOrder` is now `Sort`. `andFilter`/`orFilter` are replaced
  by `new Filter<T>().and(...)` and `.filters(...)`.
- Cursors are unstable. Do not persist them. Reuse identical query params when paging.
- Entities and attributes can't be deleted after deploy. Indexes deployed to staging or production can't be
  deleted.
- `forge deploy --major-version` ignores the `storage` section, and entity changes can't be backported.
- Store secrets with `setSecret` or encrypted env vars only. Don't store files.
- `null` values are not allowed. `undefined` fields are dropped.

Feature flags (official, server SDK `@forge/feature-flags`):
- Docs:
  - https://developer.atlassian.com/platform/forge/feature-flags/overview/
  - .../feature-flags/featureflags-quickstart (Mar 25, 2026)
  - .../feature-flags/feature-flags-sdk/
  - .../feature-flags/limitations/
- Flags are created in Developer Console > app > Manage > Feature flags. Toggling them needs no redeploy.
- No manifest entry or scope is mentioned.
- Evaluation is local against cached config. There is no network call per check.
- Limits: 10 flags per app, 10 rules per flag, 10 conditions per rule, 100 values per condition.
- Only app admins can manage flags.
- No analytics, experiments, or scheduled rollouts. Flags can't be used in `displayConditions`.
- Not available in Government Cloud or Isolated Cloud, where checks silently return the default value.

```ts
import { FeatureFlags } from '@forge/feature-flags';
class FeatureFlags {
  initialize(config?: { environment: 'development' | 'staging' | 'production' }): Promise<void>;
  checkFlag(user: User, flagId: string, defaultValue?: boolean): boolean;
  getFlag(user: User, flagId: string): FlagEvaluationDetails | undefined;
  getAllFlagIds(): string[]; refresh(): Promise<void>; isInitialized(): boolean; shutdown(): void;
}
interface User { attributes?: Record<string, string | number>; identifiers?: { installContext?: string; accountId?: string } }
// doc pattern, INSIDE the handler (never global, or flags go stale):
const ff = new FeatureFlags();
await ff.initialize({ environment: getAppContext().environmentType?.toLowerCase() || 'development' });
const on = ff.checkFlag({ identifiers: { installContext: context?.installContext } }, 'my_flag', false);
ff.shutdown();
```

Environment variables (static config / kill switches):
- Set with `forge variables set [--encrypt] [-e <env>] KEY value` and read with `process.env.KEY`.
- Changes take effect only after `forge deploy`.
- Variables are per-environment and are not copied between environments.
- Under `forge tunnel`, env vars must be set locally.
- Manifest `environment.variables` with `${VAR}` substitution is CLI/build-time only. It is NOT available at
  runtime. Docs: https://developer.atlassian.com/platform/forge/manifest-reference/variables/ and
  https://developer.atlassian.com/platform/forge/cli-reference/variables-set/

---

## 5. Testing Forge apps

- developer.atlassian.com has no official unit-testing or mocking guide for @forge/api, sql, kvs, or llm. The
  Forge docs navigation only has debugging (VS Code/IntelliJ), `forge tunnel`, and `forge lint`.
- Community threads on community.developer.atlassian.com (not official) describe two approaches:
  - Jest manual mocks in `__mocks__/@forge/api.ts` and `__mocks__/@forge/bridge.ts`, or `moduleNameMapper`.
  - Dependency injection or a port/adapter design to isolate Forge SDKs.
- What the packaged JS shows (read, not run):
  - `@forge/kvs` and `@forge/llm` call `global.__forge_fetch__`. `kvs` reads `global.__forge_runtime__`. `llm`
    calls `__getRuntime()` from @forge/api.
  - `@forge/sql` sends requests through @forge/api internals.
  - So these SDKs cannot work outside the Forge runtime. Mock at the module boundary:
    `vi.mock('@forge/sql')`, `vi.mock('@forge/kvs')`, `vi.mock('@forge/llm')`, and `vi.mock('@forge/api')` (or
    the jest equivalents). Better still, wrap each SDK in a thin adapter and inject a fake.
  - `sql.prepare(...).bindParams(...).execute()` is a fluent chain, so a fake needs `prepare` to return an object
    whose `bindParams` returns `this` and whose `execute` resolves `{ rows }`.
  - For KVS, an in-memory `Map` fake that implements `get`/`set`/`delete`/`query().where().limit().cursor().getMany()`
    covers most of the code.
- Tunnel caveats (https://developer.atlassian.com/platform/forge/tunneling/):
  - Tunnelled resolvers do not time out.
  - `forge logs` doesn't show tunnel output.
  - Manifest changes need `forge deploy`, and sometimes `forge install --upgrade`.
- Test the 25 s and 55 s timeouts against a real deploy.

Gotchas:
- The Forge runtime forbids keeping tenant data in globals or memory between invocations. This also explains why
  FeatureFlags must be initialized inside the handler.
- `@forge/bridge` is browser-only, so mock it in UI tests.
- Use `--ignore-scripts` when installing or packing Forge packages in CI if you only need the typings.
