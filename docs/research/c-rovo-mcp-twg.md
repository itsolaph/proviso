# Part C: Rovo agent, action, skill, MCP, Teamwork Graph, Runs on Atlassian

Sources are the official docs on developer.atlassian.com, read on 2026-10-29. Text in quotes is verbatim from those docs.
Status labels are the ones the docs give at that date.

---

## 1. `rovo:agent` module

Docs:
- https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-agent/
- https://developer.atlassian.com/platform/forge/build-a-hello-world-rovo-agent/
- https://developer.atlassian.com/platform/forge/manifest-reference/manifest-size-best-practices/
- https://developer.atlassian.com/platform/forge/apis-reference/ui-api-bridge/rovo/

Key constraints:
- `key`: required, must be unique in the manifest, regex `^[a-zA-Z0-9_-]+$`.
- `name`: required, "Must not exceed 30 characters."
- `description`: optional. It is shown to users to describe what the agent can do.
- `icon`: optional. Accepts a resource path (`resource:<resourceKey>;<path>`) or an absolute URL. If the icon is missing or fails to load, a generic avatar is shown.
- `prompt`: required. Either an inline string or `resource:<resourceKey>;<relative path>`. The resource form needs Forge CLI >= 10.6.0. The resource file is plain text.
- `conversationStarters`: optional `string[]`.
- `actions`: optional `string[]` of `action` module keys. This is how an agent references actions.
- `skills`: optional `string[]` of `rovo:skill` keys, each unique. This is part of the rovo:skill Preview.
- `followUpPrompt`: optional string, "used to generate follow up suggestions once the user's original query has been answered."
- Prompt length: the docs give **no per-prompt character limit**. The only hard limit is the manifest file size, a maximum of 200 KB, with a recommended internal budget of about 150 KB. Long inline prompts are named as a main cause of manifest growth, so move them into a prompt resource or into skills.
- Data access: "app-based Agents only have access to the data in the workspace that the app is installed in." Reading across Jira and Confluence needs multiple-app compatibility, which is in Preview (see section 6).
- Interaction points: Chat side panel (Jira and Confluence), the `/ai` editor toolbar (Confluence and Jira), Automation rules (Jira and Confluence), and `rovo.open()` from `@forge/bridge`.
- Atlassian safety-screens agents at its discretion and may block deployment or suspend Rovo API use. The Acceptable Use Policy applies.

Manifest structure (verbatim):
```
modules {}
└─ rovo:agent []
   ├─ key (string) [Mandatory]
   ├─ name (string) [Mandatory]
   ├─ description (string) [Optional]
   ├─ icon (string) [Optional]
   ├─ prompt (string) [Mandatory]
   ├─ conversationStarters [] [Optional]
   │  └─ conversationStarter (string)
   ├─ actions [] [Optional]
   │  └─ action (string)
   ├─ skills [] [Optional]
   │  └─ skill (string)
   └─ followUpPrompt (string) [Optional]

resources []
└─ key (string) [Mandatory]
└─ path (string) [Mandatory]
```

Example with the prompt as a resource (verbatim):
```yaml
modules:
  rovo:agent: 
    - key: risk-agent
      name: "My Risk Register Assistant"
      description: A Rovo Agent that helps you manage your project risks
      icon: resource:example-resource;icons/risk-agent.svg
      prompt: resource:agent-resource;prompts/agent-prompt.txt
      conversationStarters:
        - Fetch my active project risks
        - Fetch my highest priority risks
        - Create a new risk
      actions:
        - fetch-all-risks
        - fetch-risk-by-priority
        - create-risk
        - update-risk
resources:
  - key: example-resource
    path: static/hello-world/build
  - key: agent-resource
    path: resource/agent
```
This resolves to the file `resource/agent/prompts/agent-prompt.txt`. Inline form: `prompt: |` followed by the text.

Prompt guidance from the docs: define the role, list the jobs the agent does, split long prompts with `---` delimiters, say which action to call at each step (for example "using the fetch-risk-by-priority action"), and define the output format.

Opening the agent from UI code with `@forge/bridge`:
```ts
import { rovo } from "@forge/bridge";
if (await rovo.isEnabled()) {
  await rovo.open({ type: "forge", agentName: "My agent", agentKey: "my-agent-key", prompt: "Optional prompt" });
}
```
`rovo` APIs work in all Jira modules, all Confluence modules, and the JSM modules `organizationPanel` and `queuePage`. A Forge agent can only be opened from the app that defines it.

Gotchas:
- Hello-world flow: open Chat, then Browse Agents, find the agent, and click **Enable** before using it. Users have to opt in.
- If Rovo is activated after the app was installed, the agent may not appear until you redeploy. This comes from a community report, not the official docs.
- Every inline prompt counts toward the 200 KB manifest limit. Use a prompt resource (Forge CLI >= 10.6.0).
- There is no i18n support for agent `name` or `prompt` in the docs.
- For CLI versions: the agent tutorial needs `@forge/cli` >= 10.3.0, and the "Rovo Agent and Actions" templates need >= 10.8.0.

---

## 2. `action` module (Rovo actions)

Docs:
- https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-action/
- https://developer.atlassian.com/platform/forge/function-reference/arguments/
- https://developer.atlassian.com/platform/forge/limits-invocation/

Key constraints:
- `key`: required, regex `^[a-zA-Z0-9_-]+$`, unique in the manifest.
- `name`: required, human-friendly, "displayed in the user interface".
- `function`: the key of a `function` module. Alternatively `endpoint` (a Forge Remote endpoint key). One of the two is required.
- `actionVerb`: required, one of `GET`, `CREATE`, `UPDATE`, `DELETE`, `TRIGGER`.
- `description`: required. "The description that the Agent will use to decide when to invoke this action."
- `inputs`: required object keyed by `inputName`. Each input has:
  - `title` (string, required)
  - `type` (required): one of `string`, `integer`, `number`, `boolean`. **There are no array or object types.**
  - `required` (boolean; the table says "string", but the examples use `true`/`false`)
  - `description` (the structure tree says optional, the table says Yes, so always set it)
- Data limit: "can only handle data up to 5 MB due to a dependency size limit".
- Runtime limit: **55 s** for "web trigger, action and rovo:agentConnector modules" (limits-invocation page).
- "Agents triggered by automation rules will not invoke actions with actionVerb `CREATE`, `UPDATE`, `DELETE`, and `TRIGGER`." So only `GET` runs from Automation.
- A section on `actionType` / `targetEntity` "predefined action types" exists only as an **HTML comment** in the doc source. It is not published, so don't use it.

Manifest structure (verbatim):
```
modules {}
└─ action []
   ├─ key (string) [Mandatory]
   ├─ name (string) [Mandatory]
   ├─ function (string) [Mandatory]
   ├─ actionVerb (string) [Mandatory]
   ├─ description (string) [Mandatory]
   ├─ inputs {} [Mandatory]
   │  └─ inputName {}
   │     ├─ title (string) [Mandatory]
   │     ├─ type (string) [Mandatory]
   │     ├─ required (boolean) [Mandatory]
   │     └─ description (string) [Optional]
function []
└─ key (string) [Mandatory]
└─ handler (string) [Mandatory]
```

Example (verbatim):
```yaml
modules:
  action:
    - key: fetch-timesheet-by-date
      name: Fetch timesheet by date
      function: getTimesheetByDate
      actionVerb: GET
      description: |
        Retrieve a user's timesheet based on a date
      inputs:
        timesheetDate:
          title: Timesheet Date
          type: string
          required: true
          description: "The date that the user wants a timesheet for"
  function:
    - key: getTimesheetByDate
      handler: index.getTimesheetByDate
```

Handler signature: `export async function handler(payload, context)`.
- `payload` holds the action inputs as top-level keys, plus `payload.context` "in certain contexts (e.g. viewing a Jira issue, Confluence page)".
- The second argument `context` follows the Forge Context schema:
  - `installContext: string` (ARI)
  - `principal?: { accountId }`
  - `license?`
  - `installation?: { ari: { installationId }, contexts: [{ cloudId?, workspaceId? }] }`
  - `workspaceId?`
- The docs say: "The context contains the user's accountId." Read it from `context.principal.accountId`.

Jira issue-view payload (verbatim from the docs; the types are as published):
```json
"payload": {
    "input1ToYourAction": 1241,
    "input2ToYourAction": 12412,
    "context": {
        "cloudId":"<cloudId>",
        "moduleKey":"sum-2-numbers-new-action",
        "jira": {
          "url": "https://<site>.atlassian.net/browse/FAA-1",
          "resourceType": "issue",
          "issueKey": 1,
          "issueId": 123,
          "issueType": "story",
          "issueTypeId": 1234,
          "projectKey": "FAA",
          "projectId": 5678
      }
    }
}
```

Confluence form: `payload.context.confluence` = `{ url, resourceType: "page"|"blog"|..., contentId, spaceKey, spaceId }`, plus `cloudId` and `moduleKey`.

Return value: "any string or JSON object, which the Agent will interpret and transform into a natural-language response".

Suggested TS typing (derived from the docs, not an official type):
```ts
type ActionPayload<I> = I & { context?: { cloudId: string; moduleKey: string;
  jira?: { url: string; resourceType: string; issueKey: string|number; issueId: string|number;
           issueType: string; issueTypeId: string|number; projectKey: string; projectId: string|number };
  confluence?: { url: string; resourceType: string; contentId: string; spaceKey: string; spaceId: string } } };
export async function handler(payload: ActionPayload<{ issueKey?: string }>, context: { principal?: { accountId: string } }): Promise<string | object>;
```

Confirmation behaviour:
- **The official docs do not describe any confirmation step** for any verb.
- The public Atlassian issue ECO-1654 ("Allow developers to customize or control the contents of the confirmation card in Rovo Action", status Gathering Interest, created 2026-07) says "the platform auto-generates a confirmation ("preview") card" that shows the action title and input values. It also says there is "no partner-facing API to customize" the card.
- Which verbs trigger that card is **not documented**. Assume write verbs may prompt the user. Return clear text either way.

Gotchas:
- Inputs come from the LLM: "subject to hallucination". "Your app should never rely on values passed as inputs to perform critical checks like authorization." Check an `issueKey` from inputs against `payload.context.jira.issueKey` and fall back to the context value. The docs suggest exactly this regex-and-fallback.
- Doc example bug: the `logTime` sample reads `minutes` while the input is named `time`. Input names must match exactly.
- Sharing one function across many actions: branch on `payload.context.moduleKey` (the action key). The manifest-size guide recommends a shared handler to keep the manifest small.
- Scopes for any product API the handler calls go in `permissions.scopes`. Changing scopes means you must deploy and then reinstall.
- With Forge Remote (`endpoint`, `remotes`), the app loses Runs on Atlassian eligibility (section 7).

---

## 3. `rovo:skill`: it exists (Preview)

Docs:
- https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-skill/

Status: "Rovo Skill is now in Preview, and therefore fully supported", with possibly shorter deprecation windows. It can be deployed to the development, staging and production environments.

Manifest structure (verbatim):
```
modules {}
└─ rovo:skill []
   ├─ key (string) [Mandatory]
   ├─ source {} [Mandatory]
   │  └─ dir (string) [Mandatory]
   └─ dependencies {} [Optional]
      └─ tools [] [Mandatory if dependencies is specified]
         └─ action (string)
```

Key constraints:
- `source.dir`: a path relative to `manifest.yml`. The directory must exist, contain a `SKILL.md`, and be unique among the app's skills.
- `dependencies.tools`: action keys from the same app. Each must exist, and duplicates are not allowed.
- `SKILL.md` follows the Agent Skills spec: YAML frontmatter, then Markdown.
  - `name`: required, 1–64 characters, lowercase letters, digits and single hyphens, and it **must equal the directory name**.
  - `description`: required, 1–1024 characters. At least 50 characters is recommended.
  - Optional fields: `compatibility` (1–500 characters), `metadata` (string to string), `license`, `allowed-tools` (a space-separated list that must include every `dependencies.tools` entry).
- Keep the body to 500 lines or fewer; the CLI warns above that. Put longer material in `references/`.
- The skill directory can be at most 100 MB uncompressed. Executable scripts are not supported. Skill-to-skill dependencies are not supported.
- An agent only sees the skills listed in its `skills:` property. The agent selects a skill from its description; "Explicit invocation by name isn't supported during Preview."
- No extra scopes or consent are involved. Declare the scopes the actions need.

Example (verbatim):
```yaml
modules:
  function:
    - key: get-project-issues-function
      handler: src/index.getProjectIssues
  action:
    - key: get-project-issues
      name: Get project issues
      function: get-project-issues-function
      actionVerb: GET
      description: Retrieve Jira issues for a project
      inputs:
        projectKey:
          title: Project key
          type: string
          required: true
          description: The key of the Jira project to retrieve issues from
  rovo:skill:
    - key: jira-issue-analyst
      source:
        dir: skills/jira-issue-analyst
      dependencies:
        tools:
          - get-project-issues
  rovo:agent:
    - key: issue-analyst-agent
      name: Issue analyst
      description: An Agent that analyzes work in a Jira project
      prompt: Help users understand the status of work in their Jira projects.
      skills:
        - jira-issue-analyst
```

`skills/jira-issue-analyst/SKILL.md` (verbatim):
```
---
name: jira-issue-analyst
description: Retrieve and summarize Jira issues for a project or sprint when users need an issue analysis.
allowed-tools: get-project-issues
---

# Jira issue analysis

Use `get-project-issues` to retrieve the issues for the project or sprint requested by the user.

Summarize the result by status and priority. Highlight blocked work and issues without an assignee.
```

Gotchas: the docs do not say whether skills can be exposed through `rovo:mcp`. `rovo:mcp` `tools` takes **action** keys only.

Other Rovo modules on the same "Rovo modules" index page (not researched in depth):
- `rovo:agentConnector`: remote A2A 1.0 agents in Jira.
- A Rovo index module, and the Teamwork Graph `graph:connector` and smart-link modules.

---

## 4. `rovo:mcp` module (Preview) and the external MCP client path (EAP)

Docs:
- https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-mcp/
- https://developer.atlassian.com/platform/forge/build-a-hello-world-rovo-mcp/
- https://developer.atlassian.com/platform/forge/read-jira-issues-with-a-rovo-mcp-tool/
- Admin side: https://support.atlassian.com/organization-administration/docs/configure-tools-for-an-external-mcp-server/

Status:
- The module is in **Preview**. Its tools are usable by custom agents in Rovo Studio.
- Connecting a third-party MCP client is **EAP**: "experimental, unsupported, not recommended for use in production environments, and subject to change without notice."
- The tutorial heading calls this "(Preview)", but its warning box says EAP.

Key constraints:
- An app can have at most one `rovo:mcp` module.
- `name`: at most 30 characters.
- `tools`: action keys. Each "must have a unique key under 64 characters, and there can be at most 50 actions."
- Requirements: Rovo must be activated on the site, and `@forge/cli` must be >= 13.3.0. `forge module add`, then the Rovo product, then `rovo:mcp`, scaffolds a starter module.
- Data access covers the installed workspace only. "When multiple products have different versions of the same app installed, the exposed tools reflect those from the latest app version."
- Tool metadata: "The tool `name`, `description`, and `inputs` are what the agent reads to decide when to call each tool, so write them clearly." There are no extra MCP-specific fields; the same action input types apply (scalars only).

Manifest structure (verbatim):
```
modules {}
└─ rovo:mcp []
   ├─ key (string) [Mandatory]
   ├─ name (string) [Mandatory]
   ├─ tools [] [Mandatory]
   │  └─ action (string)
```

Example from the Jira reader tutorial (verbatim):
```yaml
modules:
  rovo:mcp:
    - key: issue-reader-mcp
      name: Issue reader MCP
      tools:
        - get-issue
  action:
    - key: get-issue
      name: Get a Jira issue
      function: resolver
      actionVerb: GET
      description: >
        Fetches a Jira issue's summary and status by its issue key.
      inputs:
        issueKey:
          title: Issue key
          type: string
          required: true
          description: The Jira issue key, for example PROJ-123.
  function:
    - key: resolver
      handler: issue-reader-mcp.getIssue
permissions:
  scopes:
    - read:jira-work
app:
  runtime:
    name: nodejs24.x
    memoryMB: 256
    architecture: arm64
  id: <your app id>
```

Handler: same as an action (payload inputs, `payload.context`, string or JSON return). Example:
```js
import api, { route } from '@forge/api';
export async function getIssue(payload) {
  const { issueKey } = payload;
  const response = await api.asUser().requestJira(route`/rest/api/3/issue/${issueKey}?fields=summary,status`);
  if (!response.ok) return `Could not fetch issue ${issueKey} (status ${response.status}).`;
  const issue = await response.json();
  return `${issueKey}: "${issue.fields.summary}" — status: ${issue.fields.status.name}`;
}
```

Use inside Rovo:
1. Ask Rovo
2. Agent selector, then Create agent, then "skip to manual step"
3. Tools, then Add tools
4. In Connected apps, pick the app and its tool, then Publish

Connecting an external client (EAP):
1. "External MCP exposure is disabled by default." A site or org admin goes to Atlassian Administration: **Apps > Sites > your site > Connected apps**. They select the app, open View app details, and in the **Tools** (Tools selection) tab turn on the tools to expose. This is set per app installation, per site.
2. Endpoint: `https://mcp.atlassian.com/forge/<appId>`. `<appId>` is the UUID part of `app.id`, after `ari:cloud:ecosystem::app/`.
3. Claude Code (verbatim): `claude mcp add --transport http hello-world-mcp https://mcp.atlassian.com/forge/<appId>`. Then run `/mcp` in a session to connect and complete OAuth.
4. Auth: an **OAuth 2.1** consent screen. The user picks the site (only sites where the app is installed and exposure is enabled), reviews scopes and tools, and approves. Tools then run "subject to the invoking user's own permissions on that site."
5. Billing: MCP calls consume Rovo credits from the org's shared pool (support doc).

Gotchas:
- **`asUser()` from external clients is unreliable.** The docs say the user "must have an app consent entry for this app in their Connected apps (id.atlassian.com/manage-profile/apps). Without this consent entry, `asUser()` calls can fail when invoked remotely. This is a known issue... use `asApp()` if you can't guarantee the user has this consent entry."
  - This conflicts with Teamwork Graph, which is asUser only (section 5).
- **Whether the app must be in the production environment is not documented.** The tutorials use `forge deploy` and `forge install` to a development site and say nothing about production. The general EAP policy is: "Whenever possible, EAP features will only be enabled on a participant's development environment."
- The docs mention **no allowlist or sign-up form** for the external MCP EAP.
- Don't confuse these different servers:
  - `https://mcp.atlassian.com/forge/<appId>` is the server for your app's tools.
  - The Atlassian Rovo MCP Server is Atlassian's own Jira/Confluence tools: `https://mcp.atlassian.com/v2/mcp`. A v1 URL `https://mcp.atlassian.com/v1/mcp` is still referenced, and the support page says v1 users get v2 tools from 2027-03-01.
  - The Forge docs MCP server is `https://mcp.atlassian.com/v1/forge/mcp`, per a community post.
  - The Rovo MCP Server support page does not say it exposes Forge app tools.
- `rovo:mcp` tools take **actions only**, not skills or agents.

---

## 5. Teamwork Graph (TWG) API for Forge

Docs:
- https://developer.atlassian.com/platform/forge/call-the-teamwork-graph-api/
- https://developer.atlassian.com/platform/teamwork-graph/scopes/
- https://developer.atlassian.com/platform/teamwork-graph/curated-queries/
- https://developer.atlassian.com/platform/teamwork-graph/persisted-cypher-queries/
- https://developer.atlassian.com/platform/teamwork-graph/migrate-from-raw-cypher/
- https://developer.atlassian.com/platform/teamwork-graph/graphql-and-cypher/
- https://developer.atlassian.com/platform/teamwork-graph/limitations-and-considerations/
- https://developer.atlassian.com/platform/teamwork-graph/api-reference/relationship-types/overview/
- https://developer.atlassian.com/platform/forge/apis-reference/ui-api-bridge/requestTeamworkGraph/

Status: the TWG API pages say **Preview**, with breaking changes on at least 1 month's notice. The `@forge/bridge` `requestTeamworkGraph` page still says "(EAP)" and links an interest form, so it is stale or inconsistent.

Packages and functions (checked against the published `@forge/api` 8.4.0 `.d.ts`):
- Backend:
  ```ts
  import api from '@forge/api';
  api.asUser().requestTeamworkGraph(query: string, variables?: any, operationName?: string, extensions?: any, headers?: Record<string, any>): Promise<Response>
  ```
  - It POSTs to `/graphql/twg` and adds an `X-Query-Context: <contextAri>` header automatically.
  - Read the result with `await res.json()`, which gives `{ data, errors }`.
  - **It exists only on `asUser()`; `asApp()` has no `requestTeamworkGraph`.** The docs say: "Forge apps can't call the Teamwork Graph API as the app."
- Frontend:
  ```ts
  import { requestTeamworkGraph } from '@forge/bridge';
  requestTeamworkGraph(query: string, variables?: Record<string, unknown>): Promise<{ data?: Record<string, unknown> | null; errors?: Array<Record<string, unknown>> }>
  ```
- The GraphQL endpoint for testing is `https://<site>.atlassian.net/gateway/api/graphql/twg`. The schema SDL is at `.../graphql/twg/schema`. Query builder: `https://teamwork-graph.atlassian.com/query-builder` (TWG Labs).
- Connectivity check: `query { echo(myString: "Hello World!") }`.

**Critical: raw Cypher is closed to new apps.** From migrate-from-raw-cypher: "Raw `cypherQuery` is unavailable to new apps. Apps that used it during the Early Access Program keep access for a limited migration window." A new app has two options:
1. **Curated queries.** Typed GraphQL fields with no registration step. `first` is at most 25, which is also the default. Pagination uses `after` and `pageInfo { hasNextPage endCursor }`. Relevant fields:
   - `jiraWorkItemLinkedExternalPullRequests(id: ID!)`
   - `jiraWorkItemLinkedExternalDeployments(id)`
   - `jiraWorkItemLinkedExternalDesigns(id)`
   - `jiraWorkItemGoals(id)`
   - `jiraWorkItemComments(id, since = "P30D")`
   - `confluencePageLinkedConfluencePages(id)`
   - `confluencePageContributors` / `confluencePageCreator` / `confluencePageOwners(id)`
   - `atlassianUserAssignedJiraWorkItems(userId)`
   - `atlassianUserPullRequests(userId, roles, since)`
   - `atlassianUserInTeams(userId)`
   - `atlassianTeamMembers(teamAri)`
   - `jiraSpaceWorkItems(spaceAri)`
   - `atlassianUserRecentlyViewed(userId, since)`
   - `atlassianUserWorkQuery(userId)`
   - and others
   
   Arguments are ARIs; `since`/`window` are ISO-8601 durations. The response is a Relay connection whose `node` is a union, so use inline fragments.
2. **Persisted Cypher queries.** Register the Cypher once and run it with `customQuery(queryKey, queryParams, first<=25, after)`.
   - Register through TWG Labs, or with `POST https://<site>.atlassian.net/gateway/api/twg/cypher-queries` and body `{ appId: "ari:cloud:ecosystem::app/<id>", name, cypher, paramsSchema?: [{name, type: ARI|STRING|INTEGER|FLOAT|BOOLEAN|JSON, required}] }`. The response is `201 { queryKey, version, contentHash, status }`.
   - Resubmitting is idempotent (200 with the same key). Queries are immutable; a new text gets a new key. It takes about 1 minute to propagate; until then you get `QUERY_NOT_FOUND`.
   - Only a contributor on the app can register a query. Only the owning app can execute it, otherwise `NOT_OWNER`.
   - The text cannot be built dynamically. Use `$params`.
   - Execution errors come back as HTTP 200 with `data.customQuery: null` and `errors[].extensions.code`. Codes: INVALID_REQUEST, QUERY_NOT_FOUND, QUERY_NOT_ACTIVE, QUERY_MALFORMED, INSTALLATION_NOT_FOUND, NOT_OWNER, FEATURE_UNAVAILABLE, STORAGE_UNAVAILABLE.
   - **Not documented:** whether a Forge **development** environment app ID can register queries. The docs only say queries are owned by an app (`appId`).

Curated query example (verbatim):
```graphql
query companyName_assignedWork($userId: ID!) {
  atlassianUserAssignedJiraWorkItems(userId: $userId, first: 25) {
    edges { node { ... on JiraWorkItem { id title status { name } } } }
    pageInfo { hasNextPage endCursor }
  }
}
```

Persisted query execution (from the docs; the result shape is the same as legacy `cypherQuery`):
```graphql
query companyName_assignedWork($queryKey: String!, $queryParams: CypherRequestParams) {
  customQuery(queryKey: $queryKey, queryParams: $queryParams, first: 25) {
    edges { node { columns { key value { __typename
      ... on CypherQueryResultNode { id data { __typename ... on JiraWorkItem { id } } }
      ... on CypherQueryResultListNode { nodes { id data { __typename } } } } } } }
    pageInfo { hasNextPage endCursor }
  }
}
```
- Variables: `{ "queryKey": "<uuid>", "queryParams": { "userId": "ari:cloud:identity::user/<accountId>" } }`.
- Each column `key` is the `RETURN` alias.
- `value` is `CypherQueryResultRowItemUnion`, one of:
  - `CypherQueryResultNode` (id plus hydrated `data`)
  - `CypherQueryResultListNode` (`nodes`)
  - `CypherQueryResultString/Int/Float/Boolean/TimestampObject` (`value`)
  - `CypherQueryResultPathObject` (`elements`)

Cypher syntax:
- Node labels are object types: `JiraWorkItem`, `ConfluencePage`, `ExternalPullRequest`, `AtlassianUser` / `IdentityUser` (both appear in the docs), `AtlassianTeam` / `IdentityTeam`, `JiraSpace`, ...
- Edge labels are snake_case relationship names. Examples:
  ```cypher
  MATCH (item:JiraWorkItem {ari: $id})-[:jira_work_item_links_external_commit]->(commit:ExternalCommit) RETURN commit
  MATCH (user:AtlassianUser {ari: $userId})-[:atlassian_user_assigned_jira_work_item]->(item:JiraWorkItem) RETURN item
  ```
- Supported: `OPTIONAL MATCH`, `WHERE NOT (pattern)`, `collect(DISTINCT x)`, `datetime() - duration('P7D')` on edge `lastUpdated`/`createdAt`, and the multi-type pipe `-[:a|b]->`.

ARIs:
- user: `ari:cloud:identity::user/<accountId>`
- work item type id: `ati:cloud:jira:issue`
- page type id: `ati:cloud:confluence:page`

Relationships relevant to "Jira issue to other things" (from the relationship-types overview):
- Jira work item outgoing:
  - `jira_work_item_links_external_branch` / `_build` / `_commit` / `_design` / `_feature_flag` / `_vulnerability` / `_remote_link`
  - `jira_work_item_links_jira_work_item`, `jira_work_item_blocks_jira_work_item`, `jira_work_item_has_child_jira_work_item`
  - `jira_work_item_links_jira_work_item_remote_link`, `jira_work_item_links_confluence_whiteboard`
  - `jira_work_item_has_jira_work_item_comment`, `jira_work_item_has_changed_jira_status`
  - `jira_work_item_contributes_to_atlassian_goal`, `jira_work_item_tracks_atlassian_project`, `jira_work_item_impacts_compass_component`, `jira_work_item_links_assets_object`
- PRs: **there is no `jira_work_item_links_external_pull_request` relationship page (404).** PRs reachable from an issue come from the curated `jiraWorkItemLinkedExternalPullRequests`. Other paths are `external_pull_request_has_external_commit`, `external_repository_has_external_pull_request`, and `atlassian_user_created_pull_requests` / `_reviewed_`.
- Confluence page to Jira issue: **there is no `jira_work_item_links_confluence_page` relationship page (404).** The closest are:
  - `content_entity_links_entity`: from a Confluence page, blogpost or comment to "all types that can be extracted by Atlassian's Object Resolver Service". JiraWorkItem is in its lists. TTL is 730 days.
  - `confluence_content_has_related_entity`: ranked recommendations, an Activity relationship, TTL 180 days.
  - `confluence_space_links_jira_space` at space level.
- Teams: `atlassian_user_is_in_atlassian_team`, `atlassian_team_assigned_jira_work_item`.

Scopes (current; per object type; pattern `read:graph:<object>:<product>`; all read-only):
```yaml
permissions:
  scopes:
    - 'read:graph:issue:jira'        # JiraWorkItem
    - 'read:graph:project:jira'      # JiraSpace
    - 'read:graph:user:atlassian'    # AtlassianUser
    - 'read:graph:page:confluence'   # ConfluencePage
    - 'read:graph:team:atlassian'    # AtlassianTeam
    - 'read:graph:pull-request:external'  # ExternalPullRequest (any connector)
    - 'read:graph:commit:external'   # ExternalCommit
```
- More: `read:graph:issue-comment:jira`, `read:graph:issue-remote-link:jira`, `read:graph:issue-status:jira`, `read:graph:blogpost:confluence`, `read:graph:space:confluence`, `read:graph:whiteboard:confluence`, `read:graph:repository:external`, `read:graph:branch:external`, `read:graph:build:external`, `read:graph:deployment:external`, `read:graph:goal:atlassian`, `read:graph:project:atlassian`.
- The EAP scopes `read:graph:jira` / `read:graph:confluence` are "being retired". The Forge tutorial and the bridge page still show them, so they are stale.

Constraints and gotchas:
- **A missing scope does not cause an error.** It silently empties results, including when the missing type is an intermediate hop. You need a scope for every object type the traversal touches. Scope changes take up to about 1 minute.
- Admins can toggle individual TWG scopes under Connected Apps, then the app, then Permissions. A declined scope behaves like a missing one.
- Forge has a cap of 50 scopes per app.
- **Installing an app with TWG scopes requires an organization admin.**
- Results are permission-filtered for the calling user, so a page can return fewer than `first` rows. Drive pagination from `hasNextPage`.
- TWG API works only for apps installed in Jira or Confluence (or multiple-app compatible apps with one of those). Connect apps are not supported.
- RoA recommendation: "We recommend building apps that call the Teamwork Graph API as 'Runs on Atlassian' Forge apps. For Preview and General Availability, we will implement policies and controls to ensure data accessed via the Teamwork Graph API is not egressed."
- An older troubleshooting note says "App not allowlisted error ... Contact Atlassian support with your app ID". That predates Preview; current Preview pages say "available to all users".
- asUser only means an agent running from **Automation**, a scheduled trigger, or an external MCP client needing `asApp()` cannot use TWG. In the MCP case, use `asUser` with the consent-entry caveat.
- PR, commit and branch data exists only if the site has connectors or DevOps integrations (GitHub, Bitbucket, ...) feeding the graph.

---

## 6. Rovo availability and requirements

Docs:
- https://developer.atlassian.com/platform/forge/provision-a-demo-development-site/
- https://developer.atlassian.com/platform/forge/app-compatibility/
- The agent and MCP tutorials above

Key constraints:
- Rovo must be activated on the site (support doc "activate-or-deactivate-rovo-on-your-site"). Check at runtime with `rovo.isEnabled()` from `@forge/bridge`.
- Dev site: `forge install --demo-site` provisions a "fully featured Atlassian cloud site with realistic seeded data and enterprise editions of Jira, Confluence, Jira Service Management, and Rovo". It is active for 90 days, one per developer.
  - Whether a classic free developer site (go.atlassian.com/cloud-dev) includes Rovo is **not stated** in the Forge docs.
- No special `app:` setting is needed for Rovo modules. The tutorials use the standard `app.runtime` (`nodejs24.x`, `memoryMB`, `architecture: arm64`) and `app.id`.
- Jira and Confluence: an agent is available where the app is installed (Chat panel, `/ai` editor, Automation in both). A single installation only sees that product's workspace data. To span both, use multiple-app compatibility (Preview; Jira, Confluence or Compass; one site only; paid-only Marketplace listing; the required app must be Jira or Confluence):
  ```yaml
  app:
    id: '<app id>'
    compatibility:
      jira:
        required: true
      confluence:
        required: false
  ```
- The context passed to actions from the issue view is `payload.context.jira` with `{ url, resourceType: "issue", issueKey, issueId, issueType, issueTypeId, projectKey, projectId }`, plus `payload.context.cloudId` and `payload.context.moduleKey` (see section 2). From a Confluence page it is `payload.context.confluence`. The context key matches the product where the app is installed.
- Rovo Studio custom agents can use `rovo:mcp` tools. Forge `rovo:agent` agents use `actions:` and `skills:`.

Gotchas:
- Automation-invoked agents only run `GET` actions.
- The "share the agent with all users" approach of deploying to production and installing comes from a community answer, not the official docs.

---

## 7. Runs on Atlassian (RoA)

Docs:
- https://developer.atlassian.com/platform/forge/runs-on-atlassian/
- https://developer.atlassian.com/platform/forge/runs-on-atlassian-apps/
- https://developer.atlassian.com/platform/forge/cli-reference/eligibility/

What it addresses:
1. "Apps exclusively use Atlassian-hosted compute and storage."
2. Data residency matches the host app.
3. Customers can control external egress via admin controls.

The badge is detected and applied automatically; there is nothing to apply or opt into.

Eligible apps do **not** declare:
- External resource domains (`permissions.external.*`), except analytics with `inScopeEUD: false`
- `remotes`
- Connect modules
- `providers` (external auth)
- Dynamic web triggers (static web triggers are OK)

They must also use data-residency-enabled Forge storage, or store data in Atlassian app entity properties. EAP or Preview storage features may not support DR until GA.

Eligible egress shape (verbatim):
```yaml
permissions:
  external:
    fetch:
      backend:
        - address: '*.example-dev.com'
          category: analytics
          inScopeEUD: false
```

CLI:
- `forge eligibility [-e <env>] [--major-version <n>] [--verbose] [--non-interactive]`
- `forge deploy` also prints eligibility.
- Example output when ineligible: "App is using remote services", "App has Connect modules".

Gotchas:
- An action `endpoint:` (Forge Remote) plus `remotes:` makes the app ineligible. Use `function:` instead.
- Don't mark non-analytics egress as `category: analytics`; this is enforced by the analytics tool policy.
- Apps that adopted the EAP or Preview of Forge SQL may get inaccurate eligibility results. Redeploy to fix.
- TWG docs recommend RoA for apps that call the TWG API and say egress controls are coming.
- The docs don't say whether Rovo LLM processing or MCP exposure to external clients affects RoA. **Not addressed.**

---

## Not found or not documented
- No `prompt` character limit for `rovo:agent`. Only the 200 KB manifest limit applies.
- No official doc on confirmation cards for non-GET verbs. There is only the public issue ECO-1654.
- No `requestTeamworkGraph` on `asApp()`.
- No raw `cypherQuery` for new apps.
- No documented production-environment requirement for external `rovo:mcp` access.
- No `jira_work_item_links_confluence_page` or `jira_work_item_links_external_pull_request` relationship pages. Use the curated `jiraWorkItemLinkedExternalPullRequests`, or `content_entity_links_entity` from the page side.
- No action input types beyond `string|integer|number|boolean`.
