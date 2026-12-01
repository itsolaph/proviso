# Progress

Proviso (formerly called Tripwire during the first build) is a complete Forge app, built, unit-tested and bundled
offline. It has **not been deployed or run on a live site**: no Forge login, register, deploy or install was done.
Everything in the "Live only" section below is therefore unverified.

## Verification summary

| Check | Result |
|---|---|
| `npm run verify` (typecheck, tests, offline lint, offline bundles) | **exit 0** |
| `tsc --noEmit` over backend, frontends and tests | 0 errors |
| Unit and integration tests (vitest, 10 files) | **156 passed, 0 failed** |
| Coverage (`npm run test:coverage`) | 97.8% statements, 88.9% branches, 97.2% functions, 97.8% lines |
| Offline manifest validation (Forge CLI's own schema) | OK |
| Offline client-side Forge lint | 0 errors, 0 warnings across 51 files |
| Offline Forge bundles (the webpack configs `forge deploy` uses) | runtime bundle OK; UI Kit bundles OK for `issue-panel`, `byline`, `admin` |
| `forge lint` (full, server-side) | **Not run** (needs login). Recorded blocker; known risks are in `docs/deploy-checklist.md` section 1 |

Tests run with SQLite (`sql.js`) standing in for Forge SQL, a fake HTTP layer for Jira and Confluence REST, and
fake LLM and queue ports. Lowest coverage is `src/forge` (the thin runtime adapters, 54%), which only runs inside
Forge, and `src/shared` (type-only file).

### The `verify` exit code, resolved

`scripts/forge-offline-build.cjs` used to exit 1 although every bundle printed OK. Root cause: `metadata.errors`
returned by the Forge CLI bundler is not a bundling error count. It is the CLI's telemetry collector counting
source files it could not parse for usage statistics (failures are only logged at debug level). For UI Kit
bundles it is always non-zero because `NativeUIBundler` hardcodes `appDirectory: ''`, so resolving local modules
fails once per module. Real bundling failures throw. The script therefore treats a thrown error as failure and
checks the metadata counter only for the runtime bundle (which gets the real app directory; it reports 0).
No code change was needed.

## Features from BRIEF.md

| # | Feature | Status | How it was verified |
|---|---|---|---|
| 1 | Rule extraction from Confluence pages labelled `adr`, `spec`, `postmortem` (configurable). Deterministic extraction from a Constraints table or list, Forge LLM extraction from prose behind a provider interface. Rules land PROPOSED with scope, severity, exact quote, page id and version. Byline UI to confirm, edit or reject. Changed pages return affected rules to proposed with a diff | Built | `extract.test.ts`, `rules-core.test.ts`, `storage-format.test.ts`, `services.test.ts` (extraction, reconcile and review flows on real SQL); byline bundles. UI never rendered live |
| 2 | Jira checking on created and updated issues and on demand: deterministic scope filter, then judgement for in-scope rules only (LLM with strict JSON, validation, one retry, then "needs human review"). Violations in Forge SQL. `proviso` issue entity property `{open, checkedAt, rulesVersion, ...}` | Built | `check-core.test.ts`, `violations.test.ts`, `services.test.ts`, `forge-integration.test.ts` (events, queue consumers). The unparseable-verdict path never blocks an issue |
| 3 | Issue panel (UI Kit): violations with rule, quote and version link, evidence, Re-check, Mark fixed (needs a re-check to agree), Accept risk (owner, reason, expiry required) | Built | `graph-panel-rovo.test.ts` (panel model), `adapters.test.ts` (resolvers), bundle builds. Visual design not seen in a browser |
| 4 | Ship gate: `jira:workflowValidator` with a Jira expression over the entity property, no LLM, readable error string. Setup instructions and automation from the seeder and admin page | Built (automation best effort) | `manifest.test.ts` asserts the manifest expression equals `VALIDATOR_EXPRESSION` and evaluates it against sample property values. Offline manifest validation passes. Whether Jira accepts the expression, and whether the workflow bulk-update call is allowed for a Forge app, is live only |
| 5 | Waivers (owner, reason, expiry) expire. Hourly `scheduledTrigger` reopens the violation, closes the gate and comments naming the owner | Built | `check-core.test.ts` (expiry logic), `services.test.ts` and `forge-integration.test.ts` (sweep end to end with a fake clock) |
| 6 | Rovo agent `Proviso` with actions `explain_issue`, `get_rules`, `check_plan`, `propose_rewrite`, plus `rovo:skill` `proviso-gatekeeper` | Built | `graph-panel-rovo.test.ts`, `forge-integration.test.ts` (action handlers), manifest validation. Agent behaviour with a real model is live only |
| 7 | `rovo:mcp` exposing `check_plan`, `get_rules`, `explain_issue`; open-source `skill.md` in the repo root | Built | Manifest validation and `manifest.test.ts` (MCP tools are a subset of declared actions). External MCP access is EAP and needs admin enablement, so end-to-end use with Claude Code is live only |
| 8 | Teamwork Graph: `graph` module with a TWG backend (`requestTeamworkGraph`, scopes `read:graph:*`, feature flag) and a local fallback from Jira links and SQL | Built | `graph-panel-rovo.test.ts`: both backends and fallback when TWG fails or is off. TWG queries are untested against the real API (EAP, field selections undocumented), so the backend queries in two tiers |
| 9 | Sample workspace: admin page creates a Confluence space with 4 ADR, post-mortem and spec pages and a Jira project with 9 issues (some violating, some clean), runs extraction and confirmation, tries to install the gate; Reset removes it | Built | `services.test.ts` runs the whole seeder on real SQL against a fake Jira and Confluence and asserts each issue's expected violations. Real Jira and Confluence behaviour (project creation, space creation, rate limits) is live only |
| 10 | Stretch: Bitbucket merge check | **Not built** | See known gaps |

Also built beyond the brief: hourly rescan of recently modified rule-source pages (covers missing cross-product
events), permission-aware quote display (users who cannot read the source page see "restricted"), admin tiles and
activity log, settings (labels, LLM on/off, Teamwork Graph on/off), `docs/forge-notes.md` with sources.

## Documentation deliverables

- `README.md`: product description, judge setup steps, architecture diagram, module table, limits.
- `docs/forge-notes.md` and `docs/research/*`: doc links and constraints for every module used.
- `docs/deploy-checklist.md`: exact commands once logged in (register, lint, deploy, install on Jira and Confluence,
  Rovo agent, external MCP, workflow validator) and a 17-row live verification table.
- `docs/demo-script.md`: the 3-minute video script. Reviewed in this pass against the seeded issue keys and rule
  ids (PAY-1 with ADR-007.1, PAY-3 with ADR-012.1, PAY-5 with PM-031.1, PAY-7 with SPEC-004.1, proposed
  SPEC-004.2). Finished, with recording notes.
- `skill.md` (root) and `skills/proviso-gatekeeper/SKILL.md`: guidance for external coding agents and for the Rovo
  skill.
- Repository hygiene checked in this pass: English only, no personal names, emails, hosts or local paths in tracked
  files, every commit authored `olaph`, MIT licence. The only remaining "tripwire" is the heading synonym in
  `src/rules/extract-deterministic.ts`, as intended.

## Open questions

1. Does a multi-product Forge app (Preview) receive Confluence events when Confluence is the optional product? The
   hourly rescan, "Extract now" and the seeder work either way.
2. Can a Forge app call the workflow bulk-update API to add the validator to a transition? If not, the manual steps
   are shown instead.
3. Will `forge lint` accept the manifest as is? Specific risks: `resolver` marked required on
   `jira:workflowValidator` in the property table (docs examples omit it); the four `read:graph:*` scopes; classic
   versus granular Confluence scopes.
4. Which Teamwork Graph fields are selectable on the curated query unions (undocumented)?
5. Do remote MCP calls get an `asUser` consent entry, or only the `asApp()` plus permission-check fallback?
6. `app.id` is a placeholder (`00000000-...`) until `forge register` is run.

## Known gaps

- Not deployed, so no screenshots, no installation link, no measured latencies.
- Unchecked work items pass the gate: checks are asynchronous (events can lag up to about 3 minutes). The panel shows
  "Not checked yet".
- Deterministic judgement is heuristic phrase-proximity matching with negation handling. Rules without signals and
  without LLM become "needs human review".
- Bitbucket merge check is not built (the stretch item). Bitbucket cannot be part of `app.compatibility`, so it needs a
  separate app that queries Proviso's rules.
- The Forge CLI officially supports Node 22 or 24. The offline lint and build scripts were run with Node 26 in this
  environment (the pinned `node@24` dev dependency was not downloaded because dependencies were installed with
  `--ignore-scripts`). They passed, but rerun with Node 24 before deploying.
- LLM cost is billed to the app developer. Both LLM features can be switched off in the admin page.

## Live only (after deploy)

See `docs/deploy-checklist.md` section 6 for the full table. The essentials:

1. Sample workspace completes on an empty site, including the gate step.
2. PAY-1 transition to Done is refused with the Proviso error text; Accept risk lets it through; fixing and re-check
   lets it through.
3. Page edits move rules back to proposed and re-check issues; label removal retires rules.
4. Waiver expiry via the hourly trigger reopens the violation and comments with the owner.
5. Rovo agent actions, and Claude Code through the external MCP server with `check_plan`.
6. Forge LLM extraction and judgement quality, and the Teamwork Graph backend.
7. Team-managed projects accept the validator; users without space access see withheld quotes.
8. `forge lint`, `forge eligibility` ("Runs on Atlassian") and `forge logs` without errors.
