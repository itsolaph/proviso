---
name: proviso
description: Before planning or writing code that changes a service, check the plan against the team's confirmed architecture decisions, specs and post-mortem rules via the Proviso MCP tools (check_plan, get_rules, explain_issue), and explain Proviso ship-gate blocks on Jira work items.
license: MIT
---

# Proviso for coding agents

Proviso is an Atlassian Forge app. It reads the constraints in a team's Confluence decision records (ADRs, specs,
post-mortems), lets the page owners confirm them, and enforces the confirmed rules on Jira work items. A workflow
validator stops a work item from reaching Done while it has open blocking violations.

This skill tells a coding agent (Claude Code, Cursor, or any MCP client) how and when to use Proviso's MCP tools, so
that work which breaks a documented decision is caught **before** the code is written, not at the ship gate.

## Connect

The Proviso MCP server is served by Atlassian for the app installed on your site:

```bash
# Claude Code (replace <appId> with the UUID part of the Proviso app id; your Atlassian admin can give it to you)
claude mcp add --transport http proviso https://mcp.atlassian.com/forge/<appId>
# then run /mcp inside Claude Code to sign in (OAuth 2.1) and pick the site
```

For other clients, add an HTTP MCP server with the same URL. A site admin must first expose the tools:
Atlassian Administration > Apps > Sites > (your site) > Connected apps > Proviso > View app details > Tools > Enable tools.
Tools run with your own Jira and Confluence permissions.

## Tools

| Tool | Use it to | Inputs |
|---|---|---|
| `get_rules` | List the confirmed rules for the code you are about to touch | `component` (Jira component or service name, e.g. `payments-api`), `label`, `keyword` (all optional) |
| `check_plan` | Ask "I'm about to do X. Is that allowed?" | `plan` (required: one or two paragraphs describing the change), `components` and `labels` (optional, comma separated) |
| `explain_issue` | Find out why a Jira work item is blocked, and how to unblock it | `issueKey` (e.g. `PAY-1`) |

All tools are read-only.

## When to call them

1. **At the start of a task that changes a service.** Call `get_rules` with the service or component name taken from
   the repository, directory or Jira issue. Keep the returned rules in mind while planning.
2. **After you have a plan, before editing files.** Call `check_plan` with a concrete description of what you will
   change: which service, what the code will do, how it handles data, retries, flags, and so on. Pass the
   components you will touch.
3. **When the user mentions a Jira work item that cannot be moved to Done**, or a CI or ship gate failure that
   mentions Proviso, call `explain_issue` with the key.

Also call `check_plan` again if the plan changes materially, for example if you add logging, retries, a new data
store or a new external call.

## How to act on the result

Every `check_plan` response includes a deterministic verdict receipt (`Receipt: PRV-... | Status: BLOCKED | WARN | NEEDS_REVIEW | ALLOWED`),
exact decision record quotes, scope match reasons, and a concrete `Compliant direction` for every violation.

- **`Status: BLOCKED` ("NOT ALLOWED as described")**: do not edit files yet. Report the `Receipt` ID and blocking rule
  key (for example `ADR-007.1`), quote the verbatim decision record passage returned by `check_plan`, and propose the
  smallest compliant alternative (log an id instead of sensitive data, call the owning service's API, add exponential
  backoff, ship behind a feature flag). Then call `check_plan` again with the revised plan until `Status: ALLOWED`.
- **`Status: WARN` ("Allowed with warnings")**: you may proceed, but report the `Receipt` ID and every warning to the engineer.
- **`Status: NEEDS_REVIEW`**: Proviso could not decide automatically. Show the rule and `Receipt` ID to the engineer and ask. Do not guess.
- **`Status: ALLOWED`**: proceed and include the `Receipt` ID in your plan summary or PR description if helpful.

Never try to work around a rule (for example by renaming things so a check does not match). If the engineer decides to
accept a blocking risk, that happens in the Jira issue's Proviso panel as a two-party risk waiver (a different approver,
a written reason, and an expiry date of at most 30 days), never in code.

## Examples

```text
check_plan(plan: "In payments-api, log the full charge request body at ERROR level when a charge fails so support can replay it.", components: "payments-api")
-> NOT ALLOWED as described: 1 blocking rule would be violated.
   Receipt: PRV-4F8C2A19 | Status: BLOCKED | Blocking: 1 | Warnings: 0 | Review: 0 | Passed: 0 | In scope: 1
   ADR-007.1 [BLOCKING] The payments service must never write cardholder data (card number, PAN, CVV) to logs, traces or error reports.
   Decision record says: "..."
   Compliant direction: Revise the plan to remove the violating behavior...

check_plan(plan: "In card-gateway, retry processor timeouts with exponential backoff starting at 500 ms with full jitter, max 3 attempts.", components: "card-gateway")
-> Allowed: the plan complies with all 1 rule in scope.
   Receipt: PRV-91B0E7C4 | Status: ALLOWED | Blocking: 0 | Warnings: 0 | Review: 0 | Passed: 1 | In scope: 1
```

## Notes

- Results cite rule keys and source pages. Quote them instead of paraphrasing when you explain a block.
- If a source is shown as a page you cannot access, say so and do not guess its contents.
- Proviso only enforces rules that a person confirmed on the source Confluence page. To change a rule, edit the
  decision record. Proviso sends changed rules back for review.
