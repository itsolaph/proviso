# Tripwire

**Build with context. Ship with confidence.**

Tripwire turns the constraints written in your Confluence decision records (ADRs, specs and post-mortems) into live
tripwires on Jira work. When a work item would break a documented decision, the Jira panel shows the decision record
passage it breaks, and a workflow validator keeps the work item out of Done until it is fixed or someone owns the
risk with an expiry date. Coding agents can ask the same rules "is this allowed?" through MCP before writing any
code.

An Atlassian Forge app for Jira and Confluence, with Rovo and MCP. Codegeist 2026, Apps for Software Teams.

> Screenshot placeholders (to be captured on the dev site):
> `docs/img/issue-panel.png` (blocked work item with the ADR quote), `docs/img/gate-error.png` (transition refused),
> `docs/img/byline.png` (rule review in Confluence), `docs/img/admin.png` (sample workspace), `docs/img/rovo.png`
> (Rovo agent), `docs/img/claude-code-mcp.png` (Claude Code calling `check_plan`).

## Why

Teams write down hard-won decisions: "never log card numbers", "auth-worker must not write to the accounts
database", "retries to the card processor must back off". Then the pages sit in Confluence while new work is
planned in Jira, and the same incidents come back. Reviews catch some of it, late. Tripwire puts the decision next
to the work at the moment it matters: when the work is planned, when it changes, and when it ships.

## What it does

1. **Extracts rules from Confluence.** Pages labelled `adr`, `spec` or `postmortem` (configurable) are read when
   they are published or changed. A "Constraints" or "Rules" table or list is parsed deterministically. Pages
   without one are read by Forge LLM. Every rule keeps an exact quote and the page version it came from. Quotes
   that cannot be found verbatim in the page are flagged.
2. **People confirm rules.** The Tripwire byline item on the page lists the extracted rules. Anyone who can edit the
   page confirms, edits or rejects each one. Only confirmed rules are enforced. When the page changes, rules whose
   meaning changed go back to review, with a field-by-field diff against the confirmed version. Rules removed from
   the page are retired.
3. **Checks Jira work.** On create and on relevant edits (summary, description, components, labels, links), and on
   demand, Tripwire takes the confirmed rules whose scope matches the work item (components, labels, keywords, or a
   link to the source page). Only those in-scope rules are judged:
   - **Forge LLM judgement:** the verdict must cite text from the work item. If the cited text is not in the issue,
     the confidence is low, or the output is malformed after one retry, the result becomes "needs human review",
     which never blocks.
   - **Deterministic fallback:** each rule's violation signals and "compliant when" phrases, with negation handling.
4. **Shows violations in the issue panel.** Each violation shows the rule, the quoted decision record passage with a
   link to that page version, the evidence from the work item, and why it violates the rule. Actions:
   - **Re-check.**
   - **Mark fixed:** the gate stays closed until a re-check confirms the fix.
   - **Accept risk:** a waiver with an owner, a reason and an expiry date, all required.

   A badge on every issue shows the gate status.
5. **Closes the ship gate.** A `jira:workflowValidator` Jira expression reads the `tripwire` issue property. It is
   instant and deterministic, with no LLM call. It refuses the transition with a readable message such as
   *"Tripwire: 1 open blocking violation (ADR-007.1 No PII in payments service logs). See the Tripwire panel."*
6. **Expires waivers.** An hourly job reopens violations whose waiver has expired, closes the gate again and comments
   on the issue mentioning the waiver owner.
7. **Rovo agent.** "Tripwire" explains why a work item is blocked, lists the rules for a component or service, checks
   a free-text plan ("I'm about to do X, is that allowed?") and proposes a compliant rewrite of a work item. Its task
   guidance is packaged as a `rovo:skill`.
8. **MCP for coding agents.** `rovo:mcp` exposes `check_plan`, `get_rules` and `explain_issue`, so Claude Code,
   Cursor and other MCP clients can check a plan before writing code. [`skill.md`](skill.md) tells a coding agent
   how and when to call them.
9. **Teamwork Graph.** Related context for an issue comes from one of two backends:
   - **Teamwork Graph** (feature flag): linked pull requests and the owners of the rule's source page.
   - **Local graph** (always available): Jira links, remote links and Confluence page owners. The product is fully
     functional with only the local graph.
10. **One-click sample workspace.** Creates a Confluence space with four realistic decision records and a Jira project
    with nine work items, five of which break a decision. It then confirms the rules, checks everything and adds the
    ship gate to the workflow. A Reset button removes it all.

## Setup for judges (about 2 minutes)

1. **Install** Tripwire from the installation link: `<installation link, added after deployment>`. Choose your
   Jira site. Tripwire also uses Confluence on the same site. If Confluence is not connected automatically, connect
   it in Atlassian Administration > Apps > Sites > (your site) > Connected apps > Tripwire.
2. **Create the sample workspace.** In Jira, open **Settings (gear) > Apps > Tripwire** and click
   **Create sample workspace**. It takes about a minute and shows each step.
3. **Hit the tripwire.** Open **PAY-1** "Log full charge payload on payment failures":
   - The Tripwire panel shows the ADR-007 passage it breaks. If the panel is not visible yet, click the Tripwire
     button under the issue summary to add it.
   - Try to move PAY-1 to **Done**. The transition is refused with the Tripwire message.
4. **Resolve it** in either of two ways:
   - **Fix:** edit the description to "log the payment intent id and the masked PAN only", change the summary
     accordingly, and click **Mark fixed**.
   - **Waive:** click **Accept risk** and pick an owner, a reason and an expiry date.

   Either way the transition now succeeds.
5. **See the source.** Open the "Tripwire Demo: Payments Platform" space in Confluence, open an ADR and click
   **Tripwire** in the byline. Confirm the proposed rule SPEC-004.2, or edit the page's Constraints table and watch
   the rule come back for review with a diff.
6. **Ask Rovo.** Open Rovo Chat > Agents > Tripwire (enable it the first time) and ask "Why is PAY-1 blocked?" or
   "I'm about to add retries to the card gateway. Is that allowed?".

If the automatic ship-gate step reports that it could not edit the workflow, add the validator by hand:

1. Open **Project settings > Workflows** (or Work types) for the PAY project and edit the workflow.
2. Select the transition into **Done**.
3. Add a rule: **Validate details** (validators), choose **Tripwire ship gate**.
4. Save or publish.

The admin page has a "Add to transitions into Done" button for any project key, and the same steps.

### Use Tripwire on your own pages

1. Label a decision record `adr`, `spec` or `postmortem`.
2. Give it a **Constraints** section, either as a table:

   | ID | Rule | Severity | Scope | Violation signals | Compliant when |
   |---|---|---|---|---|---|
   | ADR-007.1 | The payments service must never write cardholder data to logs. | block | component: payments-api; keyword: card number | log* card\|pan\|cvv | |
   | SPEC-004.1 | Every checkout change must ship behind a feature flag. | block | component: checkout-web | | flag*\|toggle* |

   or as a list of `MUST` / `SHOULD` statements, optionally ending in `(scope: component: x; label: y)`. Without
   either, Forge LLM extracts the rules from the prose.
3. Confirm the rules in the page's Tripwire byline.

Signal syntax: `log* card|pan` means a word starting with "log" within 12 words of "card" or "pan". `_` joins words
into a phrase (`dark_launch`). A nearby "not", "never", "without", "redact" or "mask" cancels the match.

## Architecture

```mermaid
flowchart LR
  subgraph Confluence
    P[ADR / spec / post-mortem page<br/>label adr, spec, postmortem]
    B[Byline: review rules<br/>confirm / edit / reject, diffs]
  end
  subgraph Jira
    I[Work item]
    PANEL[Issue panel + context badge]
    V[Workflow validator<br/>Jira expression]
    ADMIN[Admin page<br/>sample workspace, settings]
  end
  subgraph Forge app
    T1[trigger: page events] --> QP[(queue: tripwire-pages)]
    T2[trigger: issue events] --> QC[(queue: tripwire-checks)]
    QP --> EX[Extraction<br/>table/list parser, Forge LLM fallback]
    EX --> REC[Reconcile with stored rules<br/>proposed / confirmed / retired + diff]
    QC --> SC[Scope filter<br/>components, labels, keywords, links]
    SC --> J[Judge<br/>Forge LLM with cited evidence<br/>or rule signals]
    J --> VS[Violation state machine<br/>open, fix pending, waived, review]
    VS --> PROP[issue property 'tripwire'<br/>open, top, checkedAt, rulesVersion]
    S[scheduledTrigger hourly] --> W[Expire waivers + comment<br/>rescan recent pages]
    SQL[(Forge SQL<br/>rules, violations, waivers,<br/>pages, checks, audit)]
    G[Graph: Teamwork Graph flag<br/>or local Jira/Confluence links]
    R[Rovo agent + skill<br/>actions: explain_issue, get_rules,<br/>check_plan, propose_rewrite]
    M[rovo:mcp<br/>check_plan, get_rules, explain_issue]
  end
  P -- avi:confluence:* --> T1
  I -- avi:jira:created/updated --> T2
  REC --- SQL
  VS --- SQL
  PROP --> V
  B --- REC
  PANEL --- VS
  PANEL --- G
  R --- SC
  M --- SC
  CC[Claude Code / Cursor<br/>reads skill.md] -- MCP --> M
```

**Design choices**

- **Deterministic ship gate.** The validator reads only the entity property, so a transition never waits on, or
  depends on, an LLM.
- **LLM output is never trusted blindly.** Every call uses a forced tool call with a JSON schema, strict
  validation and one retry. Quotes must exist in the page and evidence must exist in the issue. Anything else
  becomes "needs human review", which never blocks.
- **Long work runs in queue consumers** (600 s timeout); triggers and resolvers only enqueue and read.
- **Idempotent everywhere.** Extraction is keyed by page version and checks are re-runnable. Queue delivery is
  at least once, and there is one concurrent check per issue.
- **Permission-aware reads.** Panels and Rovo actions read Jira and Confluence as the user. Quotes from pages the
  user cannot open are withheld. Rule review requires edit permission on the source page. Admin features require
  Jira admin. Remote MCP calls that cannot run as the user fall back to an explicit permission check for that
  user.
- **Zero egress.** There is no `permissions.external`, no remotes and no Connect. Storage is Forge SQL and the LLM
  is Forge LLM, so the app is designed to qualify for "Runs on Atlassian".

### Code layout

| Path | What |
|---|---|
| `src/rules` | Rule schema and validation, deterministic and LLM extraction, reconciliation across page versions, review service |
| `src/check` | Scope filter, signal matcher, judge (LLM + deterministic), violation state machine and entity property, waivers, check service, JQL builders |
| `src/jira` | Validator expression, ADF helpers, issue parsing, REST client, workflow automation, panel view model |
| `src/confluence` | Storage-format parser, REST client |
| `src/graph` | Teamwork Graph and local graph backends with fallback |
| `src/rovo` | Rovo actions / MCP tools and their formatting |
| `src/seed` | Sample workspace content and the resumable seeding step machine |
| `src/resolvers`, `src/events`, `src/forge` | Forge entry points, triggers, consumers, queues and runtime wiring |
| `src/storage` | Database port, migrations, repository (Forge SQL in production, SQLite in tests) |
| `src/frontend` | UI Kit frontends: issue panel, Confluence byline, admin page |
| `rovo/`, `skills/` | Agent prompt and icon; the `rovo:skill` |
| `skill.md` | Open-source skill for third-party coding agents using the MCP tools |

## Forge modules and APIs used

| Module / API | Purpose |
|---|---|
| `app.compatibility` (Jira required, Confluence optional) | One app across Jira and Confluence |
| `jira:issuePanel`, `jira:issueContext` (`dynamicProperties`) | Violations panel and gate badge |
| `jira:workflowValidator` (expression, company- and team-managed) | Ship gate |
| `jira:adminPage` | Sample workspace, ship-gate setup, rules, activity, settings |
| `confluence:contentBylineItem` (`dynamicProperties`) | Rule review on the source page |
| `trigger` (Jira issue, Confluence page and label, app lifecycle) | Event-driven extraction and checks |
| `consumer` + `@forge/events` queues | Long-running extraction and checks |
| `scheduledTrigger` (hourly) | Waiver expiry, page rescan, migrations |
| `sql` (`@forge/sql`) | Rules, violations, waivers, pages, checks, audit |
| `llm` (`@forge/llm`, Claude) | Rule extraction from prose, judgement, rewrite proposals |
| `rovo:agent`, `action`, `rovo:skill` | Tripwire agent |
| `rovo:mcp` | MCP tools for external coding agents |
| Teamwork Graph (`requestTeamworkGraph`, curated queries) | Related pull requests and page owners (feature flag) |
| Jira REST (issues, entity properties, search, projects, components, workflows) | Checks, seeding, gate setup |
| Confluence REST v1/v2 (pages, labels, spaces, CQL, permissions) | Extraction, seeding, permission checks |

## Limits and known gaps

- **Not deployed yet.** Everything has been built, unit-tested and bundled offline, but not run on a live site. The
  live checks are listed in [`docs/deploy-checklist.md`](docs/deploy-checklist.md). The installation link and
  screenshots come after deployment.
- **Multi-product apps are a Forge Preview feature.** The docs do not say whether events from the optional product
  (Confluence) reach the app. Tripwire works either way: the hourly rescan, "Extract now" in the byline, "Rescan
  labelled pages" in the admin page, and the seeder's direct extraction all cover it.
- **Unchecked work items pass the gate.** Checks are asynchronous, and events can take up to 3 minutes, so a
  brand-new issue moved to Done straight away is not blocked. The panel shows "Not checked yet" and Re-check is one
  click away.
- **Workflow automation is best effort.** The docs do not say whether a Forge app may call the workflow bulk-update
  API. If it is refused, or the workflow is shared or read-only, the seeder and admin page show the manual steps.
- **Teamwork Graph is unverified live.** Field selections on the curated query unions are not documented, so the
  backend queries in two tiers and falls back to the local graph. The scopes require an org admin at install.
- **External MCP access is EAP.** A site admin must expose the tools. Remote calls without an app consent entry
  read as the app, with an explicit per-user permission check. That check needs the app to be allowed to check
  other users' permissions; if it is not, the tool answers "not found or no permission" rather than leaking data.
- **Deterministic judgement is heuristic.** Signals are phrase-proximity matches with negation handling. They are
  precise for the sample workspace and for well-written signals, but they are not language understanding. Rules
  with no signals and no LLM become "needs human review".
- **LLM cost** is billed to the app developer by Forge. Both LLM features can be switched off in the admin page.
- **Bitbucket merge check (stretch) is not built.** `app.compatibility` cannot include Bitbucket, so it would need
  a separate app that queries Tripwire's rules.

## Development

Requires Node 22 or 24 (the Forge CLI does not support newer majors yet).

```bash
npm install
npm test               # unit and integration tests (vitest; SQLite stands in for Forge SQL)
npm run typecheck      # tsc over backend, frontends and tests
npm run lint:offline   # manifest schema validation + client-side Forge lint, no login needed
npm run build:offline  # Forge CLI webpack bundles for all functions and UI Kit resources
npm run verify         # all of the above
```

Deployment steps are in [`docs/deploy-checklist.md`](docs/deploy-checklist.md), and the demo video script is in
[`docs/demo-script.md`](docs/demo-script.md). Platform research notes are in [`docs/forge-notes.md`](docs/forge-notes.md).

## Credits and licenses

Tripwire is MIT licensed (see [LICENSE](LICENSE)). It uses:

- Atlassian Forge SDK packages (`@forge/api`, `@forge/bridge`, `@forge/resolver`, `@forge/react`, `@forge/events`,
  `@forge/sql`, `@forge/llm`, `@forge/cli`), used under the
  [Atlassian Developer Terms](https://developer.atlassian.com/platform/marketplace/atlassian-developer-terms/).
- [React](https://react.dev) (MIT).
- Development only: [Vitest](https://vitest.dev) and `@vitest/coverage-v8` (MIT), [sql.js](https://github.com/sql-js/sql.js)
  (MIT), [TypeScript](https://www.typescriptlang.org) (Apache-2.0), [yaml](https://eemeli.org/yaml/) (ISC), and
  `@types/react` / `@types/node` (MIT).

The sample workspace content (companies, systems, incidents and figures) is fictional and written for this project.
No third-party code or data is copied into the repository.
