# Proviso — progress log

## What is built and verified offline

- **Rule extraction & reconciliation** (`src/rules/`): deterministic parser for Confluence Constraints tables and
  `MUST`/`SHOULD` lists, Forge LLM fallback for prose, verbatim quote verification, version-to-version field diffs,
  and human confirmation in the Confluence byline (`confluence:contentBylineItem`).
- **Deterministic checking & ship gate** (`src/check/`, `src/jira/`): scope filter, phrase-proximity signal matcher
  with negation handling, Forge LLM judge with verified issue-text citations, zero-LLM `jira:workflowValidator`
  expression reading the `proviso` entity property, and issue context badge (`jira:issueContext`).
- **Two-party waiver governance** (`src/check/waivers.ts`, `src/check/service.ts`, `src/frontend/issue-panel.tsx`):
  blocking waivers are capped at 30 days and require a different risk owner to approve (`pending` → `active`) before
  the ship gate opens, with Jira mention notifications on request and on hourly scheduled expiry (`scheduledTrigger`).
  Includes a single-user sandbox toggle in Jira admin settings.
- **Prevention-first MCP & Rovo agent** (`src/rovo/`, `skill.md`, `skills/proviso-gatekeeper/SKILL.md`): `check_plan`
  returns a deterministic verdict receipt (`Receipt: PRV-...`), verbatim decision quotes, scope reasons, and a
  compliant direction; `explain_issue` includes active and pending waiver states.
- **UI Kit panels & one-click sample workspace** (`src/frontend/`, `src/seed/`): Confidence Shield header on the Jira
  issue panel, explicit `Local graph (Jira links)` / `Teamwork Graph (Preview)` labels, MCP setup card on the admin
  page, and automatic demo project scoping on sample workspace creation (restored on reset).

## Offline verification

`npm run verify` (Node 22):

- `npm run typecheck`: 0 errors.
- `npm test`: 10 test files, 158 tests passing.
- `npm run lint:offline`: manifest valid; 0 errors, 0 warnings across 51 files.
- `npm run build:offline`: runtime + `issue-panel`, `byline`, and `admin` UI Kit bundles OK.

## Live deployment & verification status

- **Repository:** https://github.com/itsolaph/proviso (MIT, anonymous `olaph`, full history audited clean)
- **Registered:** `ari:cloud:ecosystem::app/a297a4da-dc47-4c2b-b4c8-953ab78301c1` (`@forge/cli` 16.1.0).
- **Server-side lint:** `forge lint` — `No issues found.` (including `app.rovo` and `read:label:confluence`).
- **Production deployed:** `forge deploy -e production` succeeded (v2.0.0, **Runs on Atlassian** eligible).
- **Distribution sharing:** **Sharing with anyone** enabled (`Jira` + `Confluence`); official installation link added to `README.md`.
- **Verified live end-to-end:**
  - Sample workspace (7/7 steps automatic, including workflow validator installation on `Done`).
  - Forge LLM judgement with exact verbatim evidence citations from work items.
  - Deterministic Jira expression ship gate blocking transitions into `Done` (`HTTP 400`).
  - Two-party waiver governance refusing self-waiving on blocking rules (max 30 days).
  - Confluence byline displaying enforced rules, violation counts, and wrapped quotes.
  - Teamwork Graph (`Teamwork Graph (Preview)`) active with zero fallback errors.
  - Rovo Agent (`Proviso`) answering `explain_issue` and `check_plan` with deterministic `Receipt` IDs and Confluence Smart Links.
  - External MCP (`rovo:mcp`) verified live from Claude Code over OAuth 2.1 (`check_plan` + `get_rules`).

## Remaining submission steps

1. Capture clean screenshots into `docs/img/` and remove screenshot placeholder note in `README.md`.
2. Record the 3-minute prevention-first demo video following [`docs/demo-script.md`](docs/demo-script.md).
3. Submit on Devpost before the Codegeist 2026 deadline.
