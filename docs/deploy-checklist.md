# Deploy checklist

Run from the repository root. Use Node 22 or 24 for the Forge CLI. Node 26 is not supported, so put the bundled
Node first on `PATH`: `export PATH="$PWD/node_modules/.bin:$PATH"`. Always use `npx forge` (the local
`@forge/cli`), not a global `forge` binary.

## 0. Before logging in

```bash
npm ci
npm run verify          # typecheck, tests, offline manifest lint, offline webpack bundles
```

## 1. Log in and register

```bash
npx forge settings set usage-analytics false
npx forge login                        # or set FORGE_EMAIL and FORGE_API_TOKEN
npx forge register --accept-terms      # name: Proviso. Rewrites app.id in manifest.yml
git diff manifest.yml                  # check that only app.id changed, then commit it
npx forge lint                         # full lint, including server-side checks
npx forge eligibility                  # expect "Runs on Atlassian" eligible (no egress, no remotes)
```

If `forge lint` reports problems the offline validator missed, fix them first. Known risks:

- The `jira:workflowValidator` property table marks `resolver` as required, but the docs' examples omit it. Add
  one only if lint asks.
- The Teamwork Graph scopes (`read:graph:*`) may be rejected if they are not enabled for the account. If so, remove
  the four `read:graph:*` scopes. The local graph keeps the product fully functional.
- `read:confluence-content.permission` and `search:confluence` are classic scopes. If lint suggests granular
  equivalents, accept them.

## 2. Deploy and install (development environment)

```bash
npx forge deploy -e development
npx forge install -e development --site <your-site>.atlassian.net --product jira
npx forge install -e development --site <your-site>.atlassian.net --product confluence   # optional product
# after any scope change:
npx forge install --upgrade -e development --site <your-site>.atlassian.net --product jira
npx forge install --upgrade -e development --site <your-site>.atlassian.net --product confluence
```

Use a site with Rovo enabled (`npx forge install --demo-site` provisions one with Jira, Confluence and Rovo).
Installing with Teamwork Graph scopes needs an organization admin.

## 3. Rovo agent

1. In Jira or Confluence, open **Rovo Chat > Agents (Browse agents)**, find **Proviso** and click **Enable**.
2. Ask "Why is PAY-1 blocked?" (after step 6). Expect a call to `explain_issue`.
3. If the agent does not appear, redeploy. A community report says agents can be missing when Rovo was activated
   after install.

## 4. External MCP (Claude Code, Cursor)

1. As a site or org admin: **Atlassian Administration > Apps > Sites > (site) > Connected apps > Proviso > View app
   details > Tools**. Click **Enable tools** (*Expose tools to MCP-compatible apps*).
2. App id: the UUID after `ari:cloud:ecosystem::app/` in `manifest.yml`.
3. `claude mcp add --transport http proviso https://mcp.atlassian.com/forge/<appId>`, then `/mcp` in Claude Code to
   complete OAuth and pick the site.
4. In a repository, ask Claude Code to "add debug logging of the charge payload in payments-api". With `skill.md`
   loaded, it should call `check_plan` and report ADR-007.1 before editing.
5. Open your profile's **Connected apps** page (id.atlassian.com, "Manage profile" > "Connected apps") and check
   that Proviso has a consent entry. Without one, remote `asUser()` calls fail and Proviso uses its documented
   `asApp()` + permission-check fallback.

## 5. Ship gate on a workflow

- **Automatic:** the sample workspace's last step tries it. The admin page also has **Add to transitions into
  Done** for any project key.
- **Manual:** Project settings > Workflows (or Work types) > edit workflow > select the transition into Done >
  add rule **Validate details** > **Proviso ship gate** > save or publish.
- **Verify via API** (as an admin, browser or curl):
  `GET /rest/api/3/workflows/capabilities?projectId=<id>&issueTypeId=<id>` lists `forgeRules` with ruleKey
  `forge:expression-validator` and an id ending in `/static/proviso-ship-gate`.

## 6. What to verify live

| # | Check | Expected |
|---|---|---|
| 1 | Jira Settings > Apps > Proviso > **Create sample workspace** | All steps done in about a minute. Gate step done, or failed with manual steps shown |
| 2 | Confluence space TWDEMO, open ADR-007, click **Proviso** in the byline | 2 enforced rules, quotes, "From the constraints table" |
| 3 | Open PAY-1 | Panel: "Ship gate closed · 1 blocking", ADR-007.1 card with quote and version link; badge "1 blocking" |
| 4 | Move PAY-1 to Done | Refused with "Proviso: 1 open blocking violation (ADR-007.1 No PII in payments service logs). See the Proviso panel." |
| 5 | Click **Request waiver** on PAY-1: try self-waiving first (expect refusal), then pick a second user as risk owner (expiry within 30 days); verify Done still fails while pending, then approve as the risk owner and move to Done (or switch off two-party waivers in Settings for a solo sandbox) | Self-waiver refused; gate stays closed while pending; transition succeeds after second-party approval |
| 6 | Revoke the waiver; edit PAY-1 summary and description to log only the intent id and masked PAN | A re-check runs within about 3 minutes (or click Re-check); violation resolved; transition succeeds |
| 7 | Edit ADR-007's table: change ADR-007.1 severity to `warn` and publish | Within minutes (or "Extract now"): rule back to Proposed with a diff; PAY-1 re-checked; gate opens |
| 8 | Remove the `adr` label from ADR-012 | Its rule is retired; PAY-3 re-checked and unblocked |
| 9 | Waiver expiry: create a waiver, set its `expires_on` to yesterday in the developer console SQL viewer, wait for the hourly trigger (or temporarily set the interval to `fiveMinute` and redeploy) | Violation reopens; comment on the issue mentions the owner |
| 10 | Rovo: "I'm about to retry card processor timeouts immediately. Is that allowed?" | NOT ALLOWED, citing PM-031.1 |
| 11 | Claude Code via MCP: `check_plan` | Returns `NOT ALLOWED` + `Receipt: PRV-...` + exact quote + `Compliant direction`; revised plan returns `Status: ALLOWED` |
| 12 | Settings: turn LLM judgement on and re-check PAY-5 | Verdict "Judged by Forge LLM" with evidence quoted from the issue |
| 13 | Settings: turn Teamwork Graph on, open PAY-1 | Context shows "Teamwork Graph", or a note that it fell back to Jira links |
| 14 | A user without access to the TWDEMO space opens PAY-1 | Quote and link withheld ("restricted") |
| 15 | Team-managed project: add the validator to a workflow | Validator available (`projectTypes` includes team-managed) |
| 16 | `npx forge logs -e development` | No unhandled errors; consumer timeouts well under 600 s |
| 17 | Admin page > **Reset** | Project and space deleted; Proviso data for them removed |

## 7. Production and the judges' installation link

```bash
npx forge deploy -e production
npx forge install -e production --site <site> --product jira
npx forge install -e production --site <site> --product confluence
```

In the developer console, open **Distribution**, enable sharing and copy the installation link into the README and
the Devpost submission. In production, optional products are not connected automatically: tell judges to connect
Confluence under Atlassian Administration > Connected apps if it is not connected after install.
