# A. Forge platform notes (researched 2026-10-29)

Sources: developer.atlassian.com Forge docs (fetched), plus the official OpenAPI specs
(`/cloud/jira/platform/swagger-v3.v3.json`, `/cloud/confluence/openapi-v2.v3.json`,
`/cloud/confluence/swagger.v3.json`) queried with jq for REST paths, bodies and scopes.
The fetch tool sometimes condensed YAML. Snippets marked (condensed) were rebuilt
from the documented property tables. Everything else was copied as-is.

---

## 1. Manifest basics + multi-product apps

URLs:
- https://developer.atlassian.com/platform/forge/manifest-reference/
- https://developer.atlassian.com/platform/forge/manifest-reference/modules/function/
- https://developer.atlassian.com/platform/forge/manifest-reference/resources/
- https://developer.atlassian.com/platform/forge/manifest-reference/permissions/
- https://developer.atlassian.com/platform/forge/app-compatibility/
- https://developer.atlassian.com/platform/forge/add-support-for-jira-as-an-optional-atlassian-app
- https://developer.atlassian.com/platform/forge/migrating-a-forge-app-to-support-multiple-atlassian-apps/

Key constraints:
- Required top-level keys: `app`, `modules`, `permissions`. Optional keys: `resources`, `remotes`, `providers`,
  `endpoint`, `environment`, `translations`, `connectModules`, `services` (EAP).
- `app` keys: `id` (required, ARI), `runtime` (required: `name`, `architecture`, `memoryMB`), `licensing.enabled`,
  `access.userAccess`, `package` (`extraFiles`, `bundler`, `path`), `storage`, `connect`, `compatibility`.
- `app.runtime.name` values: `nodejs24.x` (recommended), `nodejs22.x`, `nodejs20.x`.
- `architecture`: `x86_64` (default) or `arm64`. `memoryMB` defaults to 512, range 128 to 1024.
- The docs list no `app.features` key.
- Function `key`: unique, max **23 chars**, `^[a-zA-Z0-9_-]+$`. `handler` = `file.exportName` (file is under `src/`).
- `timeoutSeconds` (1-900) applies **only** to functions referenced only by `consumer` / `scheduledTrigger`.
  If a shared function has several timeouts, the lowest one applies.
- Per-function `runtime:` override: only `memoryMB` is allowed.
- Resource `key`: max 23 chars. Up to 50 `entry` points per resource, referenced as `resource: <key>/<entry>`.
- **UI Kit**: the module has `render: native`, and `resource.path` points to a `.jsx`/`.tsx` file or directory.
- **Custom UI**: no `render`, and `resource.path` points to a build dir containing `index.html`.

```yaml
app:
  id: "ari:cloud:ecosystem::app/00000000-0000-0000-0000-000000000000"
  runtime:
    name: nodejs24.x        # nodejs22.x / nodejs20.x also listed
    # architecture: arm64   # default x86_64
    # memoryMB: 512         # 128..1024
  licensing:
    enabled: true
```

```yaml
modules:
  function:
    - key: main
      handler: index.run
      runtime:
        memoryMB: 1024
```

UI Kit module plus resolver (verbatim, from the Forge resolver and resources pages):
```yaml
modules:
  jira:issuePanel:
    - key: hello-world-panel
      resource: example-resource
      resolver:
        function: issue-panel-resolver
      render: native          # omit for Custom UI
      title: Hello world!
      icon: https://example.com/icon.svg
  function:
    - key: issue-panel-resolver
      handler: index.handler
resources:
  - key: example-resource
    path: src/frontend/index.jsx      # Custom UI: static/hello-world/build (dir with index.html)
```

Permissions (verbatim forms):
```yaml
permissions:
  scopes:
    - "read:confluence-content.summary"
    - "write:jira-work"
  external:
    fetch:
      backend:
        - "*.example-dev.com"
      client:
        - "*.example-dev.com"
```
Map form, used for offline impersonation via `asUser(accountId)`:
```yaml
permissions:
  scopes:
    read:confluence-content.summary:
      allowImpersonation: true
    write:jira-work: {}
```

**Multi-product (Jira + Confluence in one app)**. The feature is in Preview. Syntax is `app.compatibility`, not `requiredProducts`:
```yaml
app:
  id: '<app id>'
  compatibility:
    confluence:
      required: true
    jira:
      required: false
```
- The app needs exactly one `required: true`. Only `jira` or `confluence` can be required. `compass` can only be optional.
- You can add any number of optional products.
- The app must be installed in the required product first. The installation ID is shared across products.
- Uninstalling from the required product also removes the app from the optional products.
- Install order: `forge deploy`, then `forge install` (installs into the required product), then `forge install -p jira`
  to add the optional product. After a scope change, run `forge install --upgrade`.
- In production, optional products aren't connected by default. Admins connect them in Atlassian Administration.
- Forge Storage data for all products lives with the required product. Data residency follows the required product.
- `@forge/api` >= 5.1.1 is required for cross-app storage calls.
- Marketplace: multi-product apps can only be listed as **paid**, and are limited to a single site.
- To change the required product, or to go back to single-product, the app must have no existing installations.
- The tutorial adds a Jira module (`jira:issuePanel`) and Jira scope (`read:jira-work`) to a Confluence-required app.
  Frontend calls use `requestJira` from `@forge/bridge`.
- `context.extension.issue?.id` gives the Jira issue ID and `context.extension.content?.id` gives the Confluence page ID.
- **Not found in the docs:** whether product-event triggers from the optional product are delivered, and how backend
  `requestJira` behaves from a Confluence-required install.
  - A community report (not official) says calls to a product the app isn't installed in return 403
    "not installed on this instance".
  - Plan: install in both products and declare both products' scopes.

Gotchas:
- Function and resource keys longer than 23 chars fail validation. Watch generated names.
- `timeoutSeconds` on a function also used by a resolver or trigger does not extend it beyond 25s or 55s.
- Domain wildcards: `*.x.com` does not include `x.com`. Calls to undeclared egress domains are rejected at runtime.
- Manifest changes can take about 5 minutes to appear. `forge tunnel` only serves the CLI-logged-in user.
- Custom UI assets must use relative paths: CRA `"homepage": "./"`, Vite `base: './'`. Inline styles need `permissions.content`.

---

## 2. Product events (`trigger`) + `scheduledTrigger`

URLs:
- https://developer.atlassian.com/platform/forge/manifest-reference/modules/trigger/
- https://developer.atlassian.com/platform/forge/events-reference/confluence/
- https://developer.atlassian.com/platform/forge/events-reference/jira/
- https://developer.atlassian.com/platform/forge/manifest-reference/modules/scheduled-trigger/

Trigger syntax (condensed from the property table; the docs example uses the same keys):
```yaml
modules:
  trigger:
    - key: issue-updated-trigger          # ^[a-zA-Z0-9_-]+$
      function: main                      # or endpoint: <remote endpoint key>
      events:
        - avi:jira:updated:issue
      filter:                             # optional; needs >=1 of appIsLicensed|ignoreSelf|expression
        ignoreSelf: true
        appIsLicensed: true
        expression: <string>              # e.g. restrict to project / issue type
        onError: RECEIVE_AND_LOG          # IGNORE_AND_LOG (default) | IGNORE | RECEIVE_AND_LOG | RECEIVE
      # payload:
      #   include:
      #     propertyPaths: ["issue.properties['key'].field"]
  function:
    - key: main
      handler: index.run
```
Handler: `export const run = async (event, context) => {}`. `context` holds `principal`, `installContext`,
`workspaceId`, `license`, `installation`. `license` is undefined for free, dev or staging apps.

Event names:
- Jira issue (scope `read:jira-work`): `avi:jira:created:issue`, `avi:jira:updated:issue`, `avi:jira:deleted:issue`,
  `avi:jira:assigned:issue`, `avi:jira:viewed:issue`, `avi:jira:mentioned:issue`.
- Confluence page (scope `read:confluence-content.summary`): `avi:confluence:created:page`,
  `avi:confluence:updated:page`.
  - Also: `trashed`, `restored`, `deleted`, `moved`, `copied`, `archived`, `unarchived`, `viewed`, `liked`,
    `permissions_updated`, `children_reordered`, all as `avi:confluence:<verb>:page`.
  - Live docs: `initialized`, `started`, `snapshotted`, `published` (`:page`).
- Confluence labels (scopes `read:confluence-content.summary` and `read:confluence-space.summary`):
  `avi:confluence:added:label`, `avi:confluence:removed:label`, `avi:confluence:created:label`,
  `avi:confluence:deleted:label`.
- Confluence spaces: `avi:confluence:created:space:V2`, `avi:confluence:updated:space:V2`, and others (note the `:V2` suffix).

Confluence page created/updated payload (shape as documented):
```json
{ "eventType": "avi:confluence:updated:page", "atlassianId": "string",
  "eventCreatedDate": "ISO", "suppressNotifications": false, "selfGenerated": false,
  "updateTrigger": "string",
  "content": { "id": "string", "type": "page", "subType": "live", "status": "current",
    "title": "string",
    "space": { "id": 0, "key": "string", "alias": "string", "name": "string", "type": "global", "status": "current" },
    "history": { "latest": true, "createdBy": {}, "ownedBy": {}, "createdDate": "ISO" },
    "version": { "by": {}, "when": "ISO", "number": 1 } } }
```
- `updateTrigger` appears only on update events.
- `content.status` is one of `current`, `trashed`, `historical`, `draft`, `archived`.
- `subType: "live"` appears only for live docs.
- The payload contains **no body**. Fetch the page via REST (section 6) to get it.

Confluence label added/removed payload:
```json
{ "eventType": "avi:confluence:added:label", "atlassianId": "string", "eventCreatedDate": "ISO",
  "selfGenerated": false,
  "label": { "id": "string", "name": "string", "prefix": "global" },
  "content": { "id": "string", "type": "page", "title": "string", "status": "current",
    "space": {}, "version": { "number": 1 },
    "labels": [ { "id": "string", "name": "string", "prefix": "team" } ] } }
```
- Exactly one of `content`, `space` or `template` is present.
- `content.labels` lists the labels on the item at the time of the event.

Jira issue created/updated payload (documented top-level fields):
- Created: `eventType`, `timestamp`, `selfGenerated`, `issue`, `atlassianId?`, `associatedUsers?`,
  `clonedFrom? {id,key}`, `jiraEventTypeName?`.
- Updated: the above, plus `changelog`, which is "A list of changes".
  - Each item has `from`, `to` (raw values), `fromString` and `toString`.
  - `associatedStatuses?` is present on status changes.
  - `jiraEventTypeName` examples: `issue_resolved`, `issue_moved`, `issue_generic`.
- `fromString`/`toString` are filled only for `status`, `resolution`, `priority`, `description`, `issuetype`,
  `versions`, `fixVersions`, `components`, `duedate`, `timeoriginalestimate`, `IssueParentAssociation` and `project`.
  For all other fields they are null (to keep PII out of events).
- **The docs page does not define the `Issue` / `Changelog` type internals.**
  - The `issue.id`, `issue.key` and `issue.fields.*` layout is not confirmed from the docs.
  - Code defensively. Re-fetch the issue with `GET /rest/api/3/issue/{id}` if you need fields.

scheduledTrigger (condensed, same keys as the docs example):
```yaml
modules:
  scheduledTrigger:
    - key: example-scheduled-trigger
      function: my-scheduled-function
      interval: hour          # fiveMinute | hour | day | week
      # filter:
      #   appIsLicensed: true # only filter option for scheduled triggers
  function:
    - key: my-scheduled-function
      handler: index.trigger
      timeoutSeconds: 60      # 1..900, default 55
```

Gotchas:
- Event delivery can take **up to 3 minutes**. Design the UX for this delay.
- Prevent loops with `filter.ignoreSelf: true` and/or by checking `event.selfGenerated`.
  - This matters when the app writes issue properties or comments, because those emit `updated:issue`.
- `onError` applies only with `expression`. Its default silently skips the event and logs it.
- Assigning an issue emits both `assigned:issue` and `updated:issue`.
- `viewed:*` events are high volume.
- Cascading deletes don't emit child events.
- Live docs emit `initialized:page`, not `created:page`.
- scheduledTrigger: max **5** per manifest.
  - The first run is about 5 minutes after deploy.
  - Changing any scheduledTrigger resets all of their schedules.
  - Return values are ignored and failures are not retried.
  - Rare duplicate runs can happen, so handlers must be idempotent.
  - `principal` is not a user, so `asUser()` is unavailable. Use `asApp()`, or `asUser(accountId)` with impersonation.
- Product-event `trigger` timeout: the limits page does not name it explicitly.
  - Assume the 25s user-invocation limit.
  - `timeoutSeconds` doesn't apply. Push long work to an async queue.

---

## 3. Async events (`@forge/events`)

URL: https://developer.atlassian.com/platform/forge/runtime-reference/async-events-api/

```ts
import { Queue, AsyncEvent, InvocationError, InvocationErrorCode } from '@forge/events';

const queue = new Queue({ key: 'queue-name' });            // or new Queue<IssueEventBody>({ key })
// export interface PushEvent { body: Body; delayInSeconds?: number; concurrency?: { key: string; limit: number } }
const { jobId } = await queue.push({ body: { hello: 'world' } });            // or PushEvent[]
await queue.push([{ body: { a: 1 } }, { body: { b: 2 } }]);
await queue.push({ body: { hello: 'world' }, delayInSeconds: 5 });
await queue.push({ body: {}, concurrency: { key: 'my-key', limit: 1 } });

const job = queue.getJob(jobId);
const { success, inProgress, failed } = await job.getStats();
await job.cancel();
```
Consumer (verbatim):
```yaml
modules:
  consumer:
    - key: queue-consumer
      # Name of the queue for which this consumer will be invoked
      queue: queue-name
      # Function that processes each queued event
      function: consumer-function
  function:
    - key: consumer-function
      handler: consumer.handler
      timeoutSeconds: 600
```
```ts
export async function handler(event: AsyncEvent, context: { installContext: string; workspaceId?: string }) {
  const data = event.body;   // NOT event.payload
}
// retry:
return new InvocationError({ retryAfter: 60, retryReason: InvocationErrorCode.FUNCTION_UPSTREAM_RATE_LIMITED,
  retryData: { userName } });
// on retry: event.retryContext = { retryCount, retryReason, retryData, retentionWindow?: { startTime, remainingTimeMs } }
```
- `AsyncEvent` fields: `body`, `jobId`, `eventId`, `queueName`, `delayInSeconds`, `concurrency`, `retryContext?`.
- `InvocationErrorCode` values: `FUNCTION_RETRY_REQUEST`, `FUNCTION_UPSTREAM_RATE_LIMITED`.

Key constraints / gotchas:
- Per `push()`: max **50 events** and **200 KB** combined payload.
- `delayInSeconds` goes up to 900 (15 minutes).
- Consumer timeout defaults to 55s, up to **900s** with `timeoutSeconds`. A single outbound request can last up to 180s.
- `body` must be an object. Since 2.0.0, a non-object body throws "Event body must be an object."
- Delivery is **at least once**, so handlers must be idempotent.
- Retention is 24h, extendable to 96h total. Retries use exponential backoff (about 15 minutes max between attempts).
- `retryAfter` max is 900. `retryData` max is 4 KB.
- `concurrency` counters are scoped per installation, across all queues.
- The second `context` argument differs from `event.context`.

---

## 4. Platform limits

URLs:
- https://developer.atlassian.com/platform/forge/limits-invocation/
- https://developer.atlassian.com/platform/forge/limits-kvs-ce/
- https://developer.atlassian.com/platform/forge/limits-resource/

Runtime:
- User-invoked functions (resolvers / UI): max **25s**.
- Web trigger, action and `rovo:agentConnector` modules: **55s**.
- Async consumer and scheduledTrigger functions: default **55s**, max **900s** via `timeoutSeconds`.
- Forge Remote event receivers: 5s.

Memory and disk:
- Memory defaults to 512 MB, max 1024 MB (`app.runtime.memoryMB`).
- `/tmp` holds up to 512 MB and may not persist between invocations.

Payloads:
- Invocation request: 5 MB.
- **Frontend `invoke` request: 500 KB.** Frontend response: 5 MB.

Network:
- Egress (non-Atlassian `fetch`) per invocation: 100 per runtime-minute, rounded up.
  This excludes `requestJira`/`requestConfluence`.
- Per app: 50,000 egress requests/min. Network requests per app per tenant: 100,000/min (includes product calls).

UI rate limits:
- 1,200 invocations/min per user.
- Per install: 7,000 invocations/min and 300/s.
- `invoke(..., { rateLimitProperties: true })` returns `rateLimitReset`.

Logs:
- 100 lines per runtime-minute, 200 KB per invocation.

KVS:
- Key max 500 chars. Value max **240 KiB**.
- 25 operations or 4 MB per transaction.
- 4,000 reads/min and 4,000 writes/min per install (counted in 10 KB units).

Resources:
- 50 resources per app, 100 MB and 5,000 files each.

Gotchas:
- Keep resolver work under 25s. For long work, enqueue and poll via KVS or job stats.
- Frontend `invoke` payloads over 500 KB fail.

---

## 5. `@forge/api`, `@forge/bridge`, `@forge/resolver`

URLs:
- https://developer.atlassian.com/platform/forge/apis-reference/fetch-api-product.requestjira/
- https://developer.atlassian.com/platform/forge/apis-reference/fetch-api-product.requestconfluence/
- https://developer.atlassian.com/platform/forge/runtime-reference/fetch-api.basic/
- https://developer.atlassian.com/platform/forge/runtime-reference/forge-resolver/
- https://developer.atlassian.com/platform/forge/apis-reference/ui-api-bridge/invoke/
- https://developer.atlassian.com/platform/forge/apis-reference/ui-api-bridge/view/
- https://developer.atlassian.com/platform/forge/apis-reference/ui-api-bridge/requestJira/

```ts
import api, { route, fetch, assumeTrustedRoute } from '@forge/api';
// api.[asApp | asUser]().requestJira(path[, options]) => Promise<Response>
// api.asUser(accountId).requestJira(path[, options])   // needs allowImpersonation scopes
// api.requestJira(path[, options])                      // unauthenticated
const res = await api.asApp().requestJira(route`/rest/api/3/issue/${issueKey}?fields=${fields}`, {
  method: 'POST', headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
  body: JSON.stringify(payload),
});
await api.asApp().requestConfluence(route`/wiki/api/v2/pages/${pageId}?body-format=${bodyFormat}`);
const q = new URLSearchParams({ fields: 'summary' });
route`/rest/api/3/issue/${issueKey}?${q}`;
const r = await fetch('https://example.net/');   // external; host must be in permissions.external.fetch.backend
```
- `route` blocks unsafe path interpolation and encodes query parameters with `encodeURIComponent`.
  Don't put `?` inside an interpolated value; the community reports it is stripped.
- `assumeTrustedRoute(str)` bypasses `route`. The docs advise using it only if absolutely needed.
- Options follow undici fetch. The default header is `content-type: application/json`.
- `asUser()` is "only available in modules that support the UI kit", which means resolvers. It is not available in
  triggers, consumers or scheduled triggers.
  - If the user hasn't consented, a 401 throws and the user is prompted.
- `asApp()` acts as the app user. Issues and comments created this way show the app as author.

Resolver:
```ts
import Resolver from '@forge/resolver';
const resolver = new Resolver();
resolver.define('getText', (req) => { /* req.payload, req.context */ return 'Hello, world!'; });
export const handler = resolver.getDefinitions();
// typed alternative:
import { makeResolver } from '@forge/resolver';
export const handler2 = makeResolver<Defs>({ async getPrice(request) { /* request.payload / request.context */ } });
```
- `req.context` fields: `accountId`, `accountType` (licensed, unlicensed, customer or anonymous), `cloudId`,
  `workspaceId`, `localId`, `environmentId`, `environmentType`, `installContext`, `installation`,
  `extension`, `license?`.
- The docs say `context` "is not guaranteed to be secure" for authorization decisions.

Bridge (frontend):
```ts
import { invoke, view, requestJira, makeInvoke } from '@forge/bridge';
const data = await invoke('getText', { example: 'x' });   // invoke(functionKey: string, payload?) => Promise<any|void>
const ctx = await view.getContext();
// ctx: accountId?, cloudId?, extension, installation?, license?, localId, locale, moduleKey, siteUrl, timezone, theme?
const resp = await requestJira('/rest/api/3/issue/ISSUE-1');   // (uri: string, options?: RequestInit) => Promise<Response>
const typedInvoke = makeInvoke<Defs>();
```
- `extension` for `jira:issuePanel`: `type`, `issue.id`, `issue.key`, `issue.type`, `issue.typeId`, `project.id`,
  `project.key`, `project.type`, `isNewToIssue`, `location`.
- `extension` for Confluence content modules (e.g. `confluence:contentBylineItem`): `type`, `content.id`,
  `content.type` (`page` or `blogpost`), `content.subtype`, `space.id`, `space.key`, `location`.
- Bridge `requestJira` (and `requestConfluence`) always run **as the user**; there is no `asApp` in the bridge.
  Calls return 403 if the manifest scope or the user's permission is missing.
- Bridge requests take a plain string path, not the `route` tag.

Gotchas:
- In UI Kit, use `useProductContext` (`@forge/react`) or `view.getContext()`.
  - `@forge/react` must be major version >= 10.
  - The docs pages didn't show a verified `ForgeReconciler` snippet, so check the UI Kit getting-started page.
- Shared `Defs` type files must not import `@forge/api` or `@forge/bridge`.

---

## 6. Jira issue properties + Confluence REST

Sources: the Jira and Confluence OpenAPI specs (jq), and
https://developer.atlassian.com/cloud/jira/platform/jira-entity-properties/

Jira issue properties:
- `PUT /rest/api/3/issue/{issueIdOrKey}/properties/{propertyKey}`
  - The body is the raw JSON value. It must be valid, non-empty JSON, max **32768 characters**.
  - `propertyKey` max is 255 chars.
  - Returns 200 (updated) or 201 (created).
  - Scope: `write:jira-work` (classic). Granular (beta): `write:issue.property:jira`.
  - Permissions: *Browse projects* and *Edit issues*.
- `GET` on the same path returns `{ key, value }`. Scope `read:jira-work` (granular: `read:issue.property:jira`).
- `DELETE` on the same path returns 204. Scope `write:jira-work` (granular: `delete:issue.property:jira`).
- To make a property JQL-searchable, index it with the Forge `jira:entityProperty` module:
```yaml
modules:
  jira:entityProperty:
    - key: "jira-issue-tasklist-indexing"
      entityType: "issue"
      propertyKey: tasks
      values:
        - path: content
          type: text        # number | text | string | date
        - path: completed
          type: number
```
  JQL: `issue.property[tasks].completed = 1`

Confluence v2 (base `/wiki/api/v2`; granular scopes only):
- `GET /pages/{id}?body-format=storage|atlas_doc_format` returns the body under `body.storage` / `body.atlas_doc_format`.
  - Also includes `version` (number).
  - Other params: `include-labels`, `include-properties`, `include-version(s)`, `version`, `get-draft`, `status`.
  - Scope `read:page:confluence`.
- `GET /pages/{id}/labels` (params `prefix`, `sort`, `cursor`, `limit`). Scope `read:page:confluence`.
- `GET /pages/{id}/versions`. Scope `read:page:confluence`.
- `POST /pages` (query params `embedded`, `private`, `root-level`). Scope `write:page:confluence`.
  Required field: `spaceId`.
```json
{ "spaceId": "123", "status": "current", "title": "T", "parentId": "456",
  "body": { "representation": "storage", "value": "<p>hi</p>" } }
```
  - `representation` is one of `storage`, `atlas_doc_format` or `wiki`.
  - A title is required when the page is published.
- `PUT /pages/{id}` requires `id`, `status`, `title`, `body` and `version.number` (current + 1). Scope `write:page:confluence`.
- `DELETE /pages/{id}` moves the page to trash. Add `purge=true` on a trashed page to delete it permanently.
  Scope `delete:page:confluence`.
- `POST /spaces` requires `name` (optional fields: `key`, `alias`, `description`, `roleAssignments`, `createPrivateSpace`,
  `templateKey`). Scope `write:space:confluence`.
  - The spec says it is "Available on tenants with Role-Based Access Control".
  - v2 has no space DELETE.
- `GET /spaces?keys=KEY` resolves a key to the numeric `spaceId` needed by `POST /pages`. Scope `read:space:confluence`.

Confluence v1 (base `/wiki/rest/api`):
- `POST /space` requires `name` (also `key`, `alias`, `description`, `permissions`).
  - Classic scope `write:confluence-space`. Granular: `write:space:confluence`, `read:space-details:confluence`,
    `write:space.permission:confluence`.
  - Labels can't be set at creation.
- `DELETE /space/{spaceKey}` deletes permanently as a long-running task, so poll the returned status link.
  Classic scope `write:confluence-space`.
- `POST /content/{id}/label` takes the body `[{ "prefix": "global", "name": "x" }]` (one object or an array).
  - Classic scope `write:confluence-content`. Granular: `read:label:confluence`, `write:label:confluence`.
  - **v2 has no add-label endpoint.**

Gotchas:
- Confluence v2 endpoints list only granular scopes (`read:page:confluence` etc.). Declare those as well as the classic
  `read:confluence-content.summary` that events need.
- A page `id` from an event is a string. Use `?body-format=` explicitly, because no body is returned by default.
- Writing an issue property fires `avi:jira:updated:issue`, so use `ignoreSelf`.

---

## 7. Jira REST for a seeder

Source: the Jira OpenAPI spec. Scopes listed as classic, then (granular beta).

- **Create project**: `POST /rest/api/3/project`. Scope `manage:jira-configuration`. Needs *Administer Jira*.
  - Required: `key`, `name`, and one of `leadAccountId` / `lead`. `lead` is deprecated; use `leadAccountId`.
  - Also needs `projectTypeKey` or `projectTemplateKey`.
  - `key`: starts with an uppercase letter, uppercase alphanumeric only, max 10 chars.
  - `projectTypeKey`: `software` | `service_desk` | `business` | `customer_service`.
  - Software templates: `com.pyxis.greenhopper.jira:gh-simplified-agility-kanban`,
    `com.pyxis.greenhopper.jira:gh-simplified-agility-scrum`, `com.pyxis.greenhopper.jira:gh-simplified-basic`,
    `...:gh-simplified-kanban-classic`, `...:gh-simplified-scrum-classic`.
  - `assigneeType`: `PROJECT_LEAD` | `UNASSIGNED`.
```json
{"key":"EX","name":"Example","leadAccountId":"<accountId>","projectTypeKey":"business",
 "projectTemplateKey":"com.atlassian.jira-core-project-templates:jira-core-simplified-process-control",
 "assigneeType":"PROJECT_LEAD","description":"Cloud migration initiative"}
```
- **Delete project**: `DELETE /rest/api/3/project/{projectIdOrKey}?enableUndo=false`. Scope `manage:jira-configuration`.
  - `enableUndo` defaults to true, which moves the project to the recycle bin.
  - Archived projects can't be deleted. Returns 204.
- **Create issue**: `POST /rest/api/3/issue` with `{ "fields": {...}, "update": {} }`. Scope `write:jira-work`.
  - Example fields: `project: {id}`, `issuetype: {id}`, `summary`, `description` (ADF), `labels: []`,
    `components: [{id}]`, `parent: {key}`.
  - `description`, `environment` and textarea custom fields require **ADF**. Single-line text fields take strings.
  - Bulk create: `POST /rest/api/3/issue/bulk`, up to **50** issues.
- **Create component**: `POST /rest/api/3/component`. Scope `manage:jira-project`.
```json
{"name":"Component 1","project":"HSP","description":"...","leadAccountId":"...","assigneeType":"PROJECT_LEAD"}
```
- **Issue link**: `POST /rest/api/3/issueLink`. Scope `write:jira-work`. Returns 201 with no body.
  - Duplicate links still report success.
  - Link type names come from `GET /rest/api/3/issueLinkType` (scope `read:jira-work`).
```json
{"type":{"name":"Duplicate"},"inwardIssue":{"key":"HSP-1"},"outwardIssue":{"key":"MKY-1"}}
```
- **Add comment**: `POST /rest/api/3/issue/{issueIdOrKey}/comment`. Scope `write:jira-work`.
```json
{"body":{"type":"doc","version":1,"content":[{"type":"paragraph","content":[{"type":"text","text":"Hello"}]}]}}
```
- **Delete issue**: `DELETE /rest/api/3/issue/{issueIdOrKey}?deleteSubtasks=true`.

Gotchas:
- Project create and delete need Jira admin and `manage:jira-configuration`; components need `manage:jira-project`.
- Under `asApp()`, the app user must hold those permissions.
- Get issue type IDs per project from `GET /rest/api/3/issue/createmeta/{projectIdOrKey}/issuetypes`, or from the
  project's `issueTypes`. Team-managed and company-managed projects have different IDs.
- `GET /rest/api/3/project` is deprecated. Use `/rest/api/3/project/search`.

---

## 8. `forge lint`

URLs:
- https://developer.atlassian.com/platform/forge/cli-reference/lint/
- https://developer.atlassian.com/platform/forge/set-up-cicd

- Usage: `forge lint [--fix] [--verbose] [--approve <rule...>] [-e, --environment <env>]`.
  Described as "check the source files for common errors".
- `--fix` auto-adds missing scopes found in code, such as `read:jira-work`.
- The docs **don't say** whether lint needs login or network access.
  - A community report (May 2024) says `forge lint` fails without `FORGE_API_TOKEN`. It got no official answer.
  - Treat lint as needing credentials. No offline mode is documented.
- CI: set the `FORGE_EMAIL` and `FORGE_API_TOKEN` env vars; the CLI then skips `forge login`.
  - Run `forge settings set usage-analytics true|false` first to avoid the interactive prompt.
  - Non-interactive install:
    `forge install --upgrade --site X.atlassian.net --product confluence --non-interactive -e staging`.

Gotchas:
- For offline CI checks, use `tsc --noEmit`, eslint and unit tests. Run `forge lint` only where credentials exist.
- `forge lint` also validates the manifest, which catches key-length and scope issues.
