# Proviso

**Build with context. Ship with confidence.**

Proviso turns the constraints written in your Confluence decision records (ADRs, specs and post-mortems) into live
checks on Jira work. When a work item would break a documented decision, the Jira panel shows the decision record
passage it breaks, and a workflow validator keeps the work item out of Done until it is fixed or someone owns the
risk with an expiry date. Coding agents can ask the same rules "is this allowed?" through MCP before writing any
code.

An Atlassian Forge app for Jira and Confluence, with Rovo and MCP. Codegeist 2026, Apps for Software Teams.

## Verification status

| Check | Status | Details |
|---|---|---|
| TypeScript & unit/integration tests | Verified | `npm run verify` — 10 test suites, 158 tests passing (`tsc`, Vitest + SQLite) |
| Manifest schema & server-side Forge lint | Verified | `forge lint` (`@forge/cli` 16.1.0) — 0 errors, 0 warnings across 51 files |
| Runtime & UI Kit webpack bundles | Verified | `npm run build:offline` — backend runtime + `issue-panel`, `byline`, `admin` |
| Production Forge deployment & sharing | Verified | Deployed (`Runs on Atlassian` eligible), **Sharing with anyone** active ([Install Proviso](https://developer.atlassian.com/console/install/a297a4da-dc47-4c2b-b4c8-953ab78301c1?signature=AYABeHGPgGSth6o4%2BhuLyfe3HgoAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucB2TEW27OhtHFySUQdbkuOkAAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDJ4pC0dKuyVGGNgZjwIBEIA7sz4blCfROku4ovde2xy98qALaTYA9FAQ7f4Rm4%2FJyX1eFP5NjvbAAmV872pBQTb%2FGgIXylhSSAtvmh0AB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgF4UPn%2FGEPXqRCe99GKmfCZAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMe6GkP%2B0wqFyexS44AgEQgDu4piNvT0a4T5a2fbU3f72O8IQ6VEavdoC3KcL5Wqb%2FOSdkXWiGEIVcnklX4tTjbUDOK9JE8NwBCIYymQAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAdBllY7MtZsUX%2B3NMVsPsuwAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAz0vID1nEDsqvcYXekCARCAO5fVO8o7FLzrXOd%2FKe4im8VVvugph7ZwfEWozR%2BCxsk%2F32w41hs8mTM%2F3W2x6Jjf2%2Bnvj95Cqc66udfBAgAAAAAMAAAQAAAAAAAAAAAAAAAAACVzQNcCbDuyX9mVPF6UM6z%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADJ0A5GTx7vyNE6X4FCHxydu%2BrdMq%2BKlFFhR%2F0rPgwrpupksL0rcem0loaGi9X5pnnjVqL6Duy04ZCW6NyTsLEdmy28%3D&product=jira&product=confluence)) |
| Live interactive QA (Jira, Confluence, Rovo, MCP, Teamwork Graph) | Verified | Verified live on Jira + Confluence: workflow validator, Forge LLM, two-party waiver guard, Confluence byline, Teamwork Graph, Rovo Agent (`check_plan`/`explain_issue`), and Claude Code OAuth 2.1 MCP |
| Live screenshots | Verified | Embedded below (`docs/img/`) from live Atlassian Cloud sites |
| 3-minute demo video | Pending recording | Script in [`docs/demo-script.md`](docs/demo-script.md) |

## Screenshots (live Atlassian Cloud)

**Jira issue panel & ship-gate refusal (`PAY-1` breaking `ADR-007.1`)**

![Proviso Confidence Shield on PAY-1](docs/img/issue-panel.png)

![Workflow validator refusing transition to Done](docs/img/gate-error.png)

**Two-party waiver governance (self-waiver blocked, max 30 days)**

![Two-party blocking waiver refusing self-approval](docs/img/waiver-two-party.png)

**Confluence decision record byline (`ADR-007`)**

![Confluence byline showing enforced rules with verified quotes](docs/img/byline.png)

**Rovo agent `check_plan` verdict receipt (`PM-031.1`) & Teamwork Graph (`PAY-3`)**

![Proviso Rovo agent returning a check_plan verdict receipt](docs/img/rovo.png)

![Related context resolved via Teamwork Graph on PAY-3](docs/img/teamwork-graph.png)

**One-click sample workspace & admin overview**

![Proviso Jira admin page with completed sample workspace](docs/img/admin.png)

## Why

Teams write down hard-won decisions: "never log card numbers", "auth-worker must not write to the accounts
database", "retries to the card processor must back off". Then the pages sit in Confluence while new work is
planned in Jira, and the same incidents come back. Reviews catch some of it, late. Proviso puts the decision next
to the work at the moment it matters: when the work is planned, when it changes, and when it ships.

## What it does

1. **Extracts rules from Confluence.** Pages labelled `adr`, `spec` or `postmortem` (configurable) are read when
   they are published or changed. A "Constraints" or "Rules" table or list is parsed deterministically. Pages
   without one are read by Forge LLM. Every rule keeps an exact quote and the page version it came from. Quotes
   that cannot be found verbatim in the page are flagged.
2. **People confirm rules.** The Proviso byline item on the page lists the extracted rules. Anyone who can edit the
   page confirms, edits or rejects each one. Only confirmed rules are enforced. When the page changes, rules whose
   meaning changed go back to review, with a field-by-field diff against the confirmed version. Rules removed from
   the page are retired.
3. **Checks Jira work.** On create and on relevant edits (summary, description, components, labels, links), and on
   demand, Proviso takes the confirmed rules whose scope matches the work item (components, labels, keywords, or a
   link to the source page). Only those in-scope rules are judged:
   - **Forge LLM judgement:** the verdict must cite text from the work item. If the cited text is not in the issue,
     the confidence is low, or the output is malformed after one retry, the result becomes "needs human review",
     which never blocks.
   - **Deterministic fallback:** each rule's violation signals and "compliant when" phrases, with negation handling.
4. **Shows violations in the issue panel.** Each violation shows the rule, the quoted decision record passage with a
   link to that page version, the evidence from the work item, and why it violates the rule. Actions:
   - **Re-check.**
   - **Mark fixed:** the gate stays closed until a re-check confirms the fix.
   - **Request waiver / Accept risk (two-party governance):** blocking rules cannot be self-waived and are capped at
     **30 days** (warnings allow up to 180 days). When two-party waivers are enabled (default), requesting a blocking
     waiver names a different risk owner and posts a mention comment on the issue while keeping the ship gate **closed**
     until the designated risk owner clicks **Approve waiver**. Single-user test sandboxes can toggle two-party sign-off
     in **Jira settings > Apps > Proviso > Settings**.

   A Confidence Shield header in the panel and a context badge on every issue show the live gate status.
5. **Closes the ship gate.** A `jira:workflowValidator` Jira expression reads the `proviso` issue property. It is
   instant and deterministic, with no LLM call. It refuses the transition with a readable message such as
   *"Proviso: 1 open blocking violation (ADR-007.1 No PII in payments service logs). See the Proviso panel."*
6. **Expires waivers.** An hourly job reopens violations whose waiver has expired, closes the gate again and comments
   on the issue mentioning the waiver owner.
7. **Rovo agent.** "Proviso" explains why a work item is blocked, lists the rules for a component or service, checks
   a free-text plan ("I'm about to do X, is that allowed?") and proposes a compliant rewrite of a work item. Its task
   guidance is packaged as a `rovo:skill`.
8. **Prevention-first MCP for coding agents.** `rovo:mcp` exposes `check_plan`, `get_rules` and `explain_issue`, so
   Claude Code, Cursor and other MCP clients check a plan **before writing code**. Every `check_plan` call returns a
   deterministic verdict receipt (`Receipt: PRV-... | Status: BLOCKED | WARN | NEEDS_REVIEW | ALLOWED`), exact decision
   record quotes, scope match reasons, and a concrete compliant direction. [`skill.md`](skill.md) tells coding agents
   how to check, revise, and re-verify their plan before editing files.
9. **Teamwork Graph.** Related context for an issue comes from one of two backends:
   - **Teamwork Graph** (feature flag): linked pull requests and the owners of the rule's source page.
   - **Local graph** (always available): Jira links, remote links and Confluence page owners. The product is fully
     functional with only the local graph.
10. **One-click sample workspace.** Creates a Confluence space with four realistic decision records and a Jira project
    with nine work items, five of which break a decision. It then confirms the rules, checks everything and adds the
    ship gate to the workflow. A Reset button removes it all.

## Setup for judges (about 2 minutes)

1. **Install** Proviso from the [official installation link](https://developer.atlassian.com/console/install/a297a4da-dc47-4c2b-b4c8-953ab78301c1?signature=AYABeHGPgGSth6o4%2BhuLyfe3HgoAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucB2TEW27OhtHFySUQdbkuOkAAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDJ4pC0dKuyVGGNgZjwIBEIA7sz4blCfROku4ovde2xy98qALaTYA9FAQ7f4Rm4%2FJyX1eFP5NjvbAAmV872pBQTb%2FGgIXylhSSAtvmh0AB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgF4UPn%2FGEPXqRCe99GKmfCZAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMe6GkP%2B0wqFyexS44AgEQgDu4piNvT0a4T5a2fbU3f72O8IQ6VEavdoC3KcL5Wqb%2FOSdkXWiGEIVcnklX4tTjbUDOK9JE8NwBCIYymQAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAdBllY7MtZsUX%2B3NMVsPsuwAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAz0vID1nEDsqvcYXekCARCAO5fVO8o7FLzrXOd%2FKe4im8VVvugph7ZwfEWozR%2BCxsk%2F32w41hs8mTM%2F3W2x6Jjf2%2Bnvj95Cqc66udfBAgAAAAAMAAAQAAAAAAAAAAAAAAAAACVzQNcCbDuyX9mVPF6UM6z%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADJ0A5GTx7vyNE6X4FCHxydu%2BrdMq%2BKlFFhR%2F0rPgwrpupksL0rcem0loaGi9X5pnnjVqL6Duy04ZCW6NyTsLEdmy28%3D&product=jira&product=confluence) (installs on Jira and connects to Confluence). Choose your
   Jira site. Proviso also uses Confluence on the same site. If Confluence is not connected automatically, connect
   it in Atlassian Administration > Apps > Sites > (your site) > Connected apps > Proviso.
2. **Create the sample workspace.** In Jira, open **Settings (gear) > Apps > Proviso** and click
   **Create sample workspace**. It takes about a minute and shows each step.
3. **Hit the proviso.** Open **PAY-1** "Log full charge payload on payment failures":
   - The Proviso panel shows the ADR-007 passage it breaks. If the panel is not visible yet, click the Proviso
     button under the issue summary to add it.
   - Try to move PAY-1 to **Done**. The transition is refused with the Proviso message.
4. **Resolve it** in either of two ways:
   - **Fix:** edit the description to "log the payment intent id and the masked PAN only", change the summary
     accordingly, and click **Mark fixed**.
   - **Waive (two-party governance):** click **Request waiver**. Try picking yourself first to see Proviso refuse
     self-approval on blocking rules (max 30 days). Pick a second user as the risk owner to create a pending request
     (the ship gate stays closed until they click **Approve waiver**). If evaluating on a single-user sandbox site,
     switch off *Require two-party approval for blocking waivers* in **Jira settings > Apps > Proviso > Settings** to
     approve in one step.

   Either way the transition now succeeds. Creating the sample workspace automatically scopes checks to the demo project
   key (when no project filter was set) so unrelated projects on your site are left untouched.
5. **See the source.** Open the "Proviso Demo: Payments Platform" space in Confluence, open an ADR and click
   **Proviso** in the byline. Confirm the proposed rule SPEC-004.2, or edit the page's Constraints table and watch
   the rule come back for review with a diff.
6. **Ask Rovo.** Open Rovo Chat > Agents > Proviso (enable it the first time) and ask "Why is PAY-1 blocked?" or
   "I'm about to add retries to the card gateway. Is that allowed?".

If the automatic ship-gate step reports that it could not edit the workflow, add the validator by hand:

1. Open **Project settings > Workflows** (or Work types) for the PAY project and edit the workflow.
2. Select the transition into **Done**.
3. Add a rule: **Validate details** (validators), choose **Proviso ship gate**.
4. Save or publish.

The admin page has a "Add to transitions into Done" button for any project key, and the same steps.

### Use Proviso on your own pages

1. Label a decision record `adr`, `spec` or `postmortem`.
2. Give it a **Constraints** section, either as a table:

   | ID | Rule | Severity | Scope | Violation signals | Compliant when |
   |---|---|---|---|---|---|
   | ADR-007.1 | The payments service must never write cardholder data to logs. | block | component: payments-api; keyword: card number | log* card\|pan\|cvv | |
   | SPEC-004.1 | Every checkout change must ship behind a feature flag. | block | component: checkout-web | | flag*\|toggle* |

   or as a list of `MUST` / `SHOULD` statements, optionally ending in `(scope: component: x; label: y)`. Without
   either, Forge LLM extracts the rules from the prose.
3. Confirm the rules in the page's Proviso byline.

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
    T1[trigger: page events] --> QP[(queue: proviso-pages)]
    T2[trigger: issue events] --> QC[(queue: proviso-checks)]
    QP --> EX[Extraction<br/>table/list parser, Forge LLM fallback]
    EX --> REC[Reconcile with stored rules<br/>proposed / confirmed / retired + diff]
    QC --> SC[Scope filter<br/>components, labels, keywords, links]
    SC --> J[Judge<br/>Forge LLM with cited evidence<br/>or rule signals]
    J --> VS[Violation state machine<br/>open, fix pending, waived, review]
    VS --> PROP[issue property 'proviso'<br/>open, top, checkedAt, rulesVersion]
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
  is Forge LLM, keeping all Jira and Confluence data inside Atlassian's infrastructure.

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
| `rovo:agent`, `action`, `rovo:skill` | Proviso agent |
| `rovo:mcp` | MCP tools for external coding agents |
| Teamwork Graph (`requestTeamworkGraph`, curated queries) | Related pull requests and page owners (feature flag) |
| Jira REST (issues, entity properties, search, projects, components, workflows) | Checks, seeding, gate setup |
| Confluence REST v1/v2 (pages, labels, spaces, CQL, permissions) | Extraction, seeding, permission checks |

## Limits and known gaps

- **3-minute demo video pending recording.** Core functionality, production deployment (Runs on Atlassian eligible),
  external Sharing installation link, live screenshots (`docs/img/`), Forge LLM judgement, Jira workflow validator,
  two-party waiver guard, Confluence byline, Teamwork Graph, Rovo Agent, and Claude Code MCP are verified live.
- **Multi-product apps are a Forge Preview feature.** The docs do not say whether events from the optional product
  (Confluence) reach the app. Proviso works either way: the hourly rescan, "Extract now" in the byline, "Rescan
  labelled pages" in the admin page, and the seeder's direct extraction all cover it.
- **Unchecked work items pass the gate.** Checks are asynchronous, and events can take up to 3 minutes, so a
  brand-new issue moved to Done straight away is not blocked. The panel shows "Not checked yet" and Re-check is one
  click away.
- **Workflow automation is best effort.** The docs do not say whether a Forge app may call the workflow bulk-update
  API. If it is refused, or the workflow is shared or read-only, the seeder and admin page show the manual steps.
- **Teamwork Graph is Preview / EAP.** Verified live on Jira + Confluence (`Teamwork Graph (Preview)` badge with
  page owners and linked pages); external PR link fields fall back cleanly to count-only or the local Jira/Confluence
  graph if unavailable on a site. Installing Teamwork Graph scopes requires an org admin.
- **External MCP access is EAP.** A site admin must expose the tools. Remote calls without an app consent entry
  read as the app, with an explicit per-user permission check. That check needs the app to be allowed to check
  other users' permissions; if it is not, the tool answers "not found or no permission" rather than leaking data.
- **Deterministic judgement is heuristic.** Signals are phrase-proximity matches with negation handling. They are
  precise for the sample workspace and for well-written signals, but they are not language understanding. Rules
  with no signals and no LLM become "needs human review".
- **LLM cost** is billed to the app developer by Forge. Both LLM features can be switched off in the admin page.
- **Bitbucket merge check (stretch) is not built.** `app.compatibility` cannot include Bitbucket, so it would need
  a separate app that queries Proviso's rules.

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

## How this was built

Proviso was designed and built iteratively for Codegeist 2026: starting from the core extraction, deterministic
ship-gate validator, Forge SQL persistence, UI Kit panels, and Rovo/MCP integration, followed by pre-submission
governance upgrades (two-party blocking waivers with a 30-day cap, deterministic `check_plan` verdict receipts,
Confidence Shield UI polish, and automatic demo project scoping). Development used AI coding assistants under human
architecture specification, code review, adversarial self-review, and automated test verification (`npm run verify`).

## Credits and licenses

Proviso is MIT licensed (see [LICENSE](LICENSE)). It uses:

- Atlassian Forge SDK packages (`@forge/api`, `@forge/bridge`, `@forge/resolver`, `@forge/react`, `@forge/events`,
  `@forge/sql`, `@forge/llm`, `@forge/cli`), used under the
  [Atlassian Developer Terms](https://developer.atlassian.com/platform/marketplace/atlassian-developer-terms/).
- [React](https://react.dev) (MIT).
- Development only: [Vitest](https://vitest.dev) and `@vitest/coverage-v8` (MIT), [sql.js](https://github.com/sql-js/sql.js)
  (MIT), [TypeScript](https://www.typescriptlang.org) (Apache-2.0), [yaml](https://eemeli.org/yaml/) (ISC), and
  `@types/react` / `@types/node` (MIT).

The sample workspace content (companies, systems, incidents and figures) is fictional and written for this project.
No third-party code or data is copied into the repository.
