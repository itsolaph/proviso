# Forge notes: what the docs say and how Tripwire uses it

Read on 2026-10-29 from developer.atlassian.com. The full research notes, including verbatim manifest snippets and
typings, are in [`docs/research/`](research/). This page is the short list of constraints that shaped the build.
Where docs and typings disagreed, the offline manifest validator bundled with the Forge CLI
(`npm run lint:offline`) decided.

## Platform

| Topic | Key constraints | Tripwire decision | Docs |
|---|---|---|---|
| Runtime | `nodejs24.x` recommended; memory 128 to 1024 MB; function/resource keys at most 23 chars | `nodejs24.x`, arm64, 512 MB; keys checked by `test/manifest.test.ts` | [manifest](https://developer.atlassian.com/platform/forge/manifest-reference/) |
| One app for Jira and Confluence | `app.compatibility` with exactly one `required: true` product (Jira or Confluence); Preview; install the required product first, then `forge install -p confluence`; storage lives with the required product; Marketplace listing must be paid | Jira required, Confluence optional | [app compatibility](https://developer.atlassian.com/platform/forge/app-compatibility/), [optional Jira](https://developer.atlassian.com/platform/forge/add-support-for-jira-as-an-optional-atlassian-app) |
| Timeouts | Resolvers 25 s; actions 55 s; consumers and scheduled triggers 55 s by default, up to 900 s with `timeoutSeconds` (only on functions used solely by those modules) | All LLM work and checks run in queue consumers (600 s); triggers only enqueue | [invocation limits](https://developer.atlassian.com/platform/forge/limits-invocation/) |
| Product events | Up to 3 minutes delivery delay; payloads carry no page body; `ignoreSelf` stops loops from our own property writes; delivery of events from an optional product is not documented | Fetch bodies via REST; `ignoreSelf: true`; changelog filter; hourly rescan of recently modified labelled pages as a safety net | [trigger](https://developer.atlassian.com/platform/forge/manifest-reference/modules/trigger/), [Confluence events](https://developer.atlassian.com/platform/forge/events-reference/confluence/), [Jira events](https://developer.atlassian.com/platform/forge/events-reference/jira/) |
| Async events | `new Queue({ key })`, `push({ body })` with at most 50 events / 200 KB per push; at-least-once delivery; `concurrency: { key, limit }` | Batches of 50; one concurrent check per issue; idempotent handlers | [async events](https://developer.atlassian.com/platform/forge/runtime-reference/async-events-api/) |
| Scheduled triggers | `fiveMinute`, `hour`, `day`, `week`; not retried; rare duplicate runs | Hourly waiver sweep plus page rescan (idempotent) | [scheduled trigger](https://developer.atlassian.com/platform/forge/manifest-reference/modules/scheduled-trigger/) |
| `asUser()` | Only in UI-backed modules (resolvers) and actions; not in triggers, consumers or schedules | Panels and actions read as the user; background work runs as the app | [requestJira](https://developer.atlassian.com/platform/forge/apis-reference/fetch-api-product.requestjira/) |
| `forge lint` | Needs a login (no offline mode documented) | `scripts/forge-offline-lint.cjs` runs the CLI's bundled manifest validator and client-side linters; `scripts/forge-offline-build.cjs` runs the CLI's webpack bundlers | [lint](https://developer.atlassian.com/platform/forge/cli-reference/lint/) |

## Data

| Topic | Key constraints | Tripwire decision | Docs |
|---|---|---|---|
| Forge SQL | One database per installation (MySQL-compatible, TiDB); `sql: - key, engine: mysql`; SELECT 5 s, DML 10 s, DDL 20 s; 25 DDL per minute; no foreign keys; one statement per call; BIGINT/DATE/JSON come back as strings | Timestamps stored as ISO strings; JSON in TEXT; upserts via `REPLACE INTO` (also valid in SQLite, so the same SQL runs in tests); migrations via `migrationRunner` from a queue consumer, plus a lazy "missing table" retry | [SQL](https://developer.atlassian.com/platform/forge/storage-reference/sql/), [limits](https://developer.atlassian.com/platform/forge/limits-sql/), [schema](https://developer.atlassian.com/platform/forge/storage-reference/sql-api-schema/) |
| Issue entity properties | `PUT /rest/api/3/issue/{key}/properties/{prop}`; value up to 32 KB | `tripwire` property: `{v, open, warn, review, waived, top, checkedAt, rulesVersion}` (about 200 bytes) | [entity properties](https://developer.atlassian.com/cloud/jira/platform/jira-entity-properties/) |
| KVS | Legacy `storage` removed from `@forge/api` 8 | Not used; everything is in Forge SQL | [KVS](https://developer.atlassian.com/platform/forge/storage-reference/kvs/) |

## Forge LLM

- GA since July 2026; `llm: - key, model: [claude]`; adding it is a major-version change. Apps using it keep the
  "Runs on Atlassian" badge. ([API](https://developer.atlassian.com/platform/forge/runtime-reference/forge-llms-api/),
  [models](https://developer.atlassian.com/platform/forge/runtime-reference/forge-llms-models/),
  [limits](https://developer.atlassian.com/platform/forge/limits-llm/))
- `chat({ model, messages, tools, tool_choice, max_completion_tokens, temperature? })`. There is no JSON mode, so
  Tripwire forces a single tool call (`tool_choice: { type: 'function', function: { name } }`) and validates the
  arguments itself (`src/llm/provider.ts`).
- Sonnet 5 and Opus 4.7+ reject `temperature`/`top_p`; the adapter omits them for those models.
- Limits per installation: 100 requests/min, 500K tokens/min. Inference up to 5 minutes, but only inside a consumer.
- No free tier: the developer pays per token. The admin page can switch LLM extraction and judgement off; the
  product then runs on deterministic extraction (Constraints tables) and rule signals.

## Jira modules

- **`jira:workflowValidator`** (Preview): exactly one of `expression` or `function`. An expression validator passes
  only on boolean `true`; a returned string becomes the error message; evaluation errors fail closed.
  `issue.properties['tripwire']?.open ?? 0` is documented syntax; at most 10 "expensive operations" per evaluation.
  `projectTypes: [company-managed, team-managed]` enables team-managed projects. The config UI is optional and
  Custom-UI-only, so Tripwire has none.
  ([module](https://developer.atlassian.com/platform/forge/manifest-reference/modules/jira-workflow-validator/),
  [Jira expressions](https://developer.atlassian.com/cloud/jira/platform/jira-expressions/))
- **Adding the validator by API**: `GET /rest/api/3/workflows/capabilities` lists Forge rules (`ruleKey`
  `forge:expression-validator`, id ARI); `POST /rest/api/3/workflows` reads; `POST /rest/api/3/workflows/update`
  writes, with all rule parameters as strings. The docs don't say whether a Forge app may call it, so Tripwire
  tries it and falls back to manual steps.
  ([workflows API](https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-workflows/))
- **`jira:issuePanel`** (UI Kit, `render: native`); only users with edit permission see the "add panel" button.
  **`jira:issueContext`** with `dynamicProperties` shows a status lozenge to everyone (replaces the deprecated
  issue glance). **`jira:adminPage`**: one main page; subpages are Custom-UI-only, so Tripwire uses tabs.

## Confluence modules

- **`confluence:contentBylineItem`**: `title`, `tooltip`, `icon`, `dynamicProperties` (title from a function),
  `viewportSize` in `small | medium | large | fullscreen | resizable` (the validator rejects `xlarge`). The
  context has the content id but not its version, so the version comes from REST.
  ([byline item](https://developer.atlassian.com/platform/forge/manifest-reference/modules/confluence-content-byline-item/))
- REST v2 for pages (`?body-format=storage`), labels and spaces; v1 for adding labels, creating/deleting spaces,
  CQL search and content permission checks.

## Rovo and MCP

- **`rovo:agent`**: `name` up to 30 chars, `prompt` inline or `resource:<key>;<path>`, `actions`, `skills`,
  `conversationStarters`. ([agent](https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-agent/))
- **`action`**: `actionVerb` GET/CREATE/UPDATE/DELETE/TRIGGER; inputs are `string | integer | number | boolean`
  only; the handler gets `(payload, context)` with `payload.context.jira.issueKey` from the issue view; inputs come
  from an LLM and must be validated. Automation-invoked agents only run GET actions, so all Tripwire actions are GET.
  ([action](https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-action/))
- **`rovo:skill`** (Preview): `source.dir` with a `SKILL.md` whose `name` equals the directory name;
  `dependencies.tools` lists action keys. ([skill](https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-skill/))
- **`rovo:mcp`** (Preview; external clients are EAP): one per app, `name` up to 30 chars, `tools` = action keys
  (at most 50). Admins must expose the tools under Atlassian Administration > Apps > Sites > (site) > Connected apps
  > (app) > Tools. Endpoint `https://mcp.atlassian.com/forge/<appId>`, OAuth 2.1. `asUser()` can fail for remote
  calls without an app consent entry, so Tripwire falls back to `asApp()` plus an explicit permission check.
  ([rovo:mcp](https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-mcp/),
  [tutorial](https://developer.atlassian.com/platform/forge/build-a-hello-world-rovo-mcp/))

## Teamwork Graph

- Preview. `api.asUser().requestTeamworkGraph(query, variables)`; there is no `asApp` variant.
- Raw `cypherQuery` is closed to new apps. Use curated GraphQL fields (for example
  `jiraWorkItemLinkedExternalPullRequests(id)`, `confluencePageOwners(id)`) or persisted Cypher queries.
- Scopes are per object type (`read:graph:issue:jira`, `read:graph:page:confluence`,
  `read:graph:pull-request:external`, `read:graph:user:atlassian`). A missing scope returns empty results, not an
  error. Installing an app with these scopes needs an org admin.
- Node field selections for the curated unions are not documented, so Tripwire queries in two tiers (details, then
  `__typename` only) and falls back to the local graph on any error.
  ([call the TWG API](https://developer.atlassian.com/platform/forge/call-the-teamwork-graph-api/),
  [curated queries](https://developer.atlassian.com/platform/teamwork-graph/curated-queries/),
  [scopes](https://developer.atlassian.com/platform/teamwork-graph/scopes/))

## Runs on Atlassian

Eligible apps declare no external egress (`permissions.external`), no `remotes`, no Connect modules, no `providers`.
Tripwire has none of these, and uses Forge SQL and Forge LLM.
([Runs on Atlassian](https://developer.atlassian.com/platform/forge/runs-on-atlassian/); check with
`forge eligibility` after login.)

## Bitbucket (stretch, not built)

`bitbucket:mergeCheck` exists, but `app.compatibility` only allows Jira, Confluence and Compass, so a merge check
would have to be a separate app sharing the rules through an API. See README "Known gaps".
