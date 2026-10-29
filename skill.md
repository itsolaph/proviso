---
name: tripwire
description: Before planning or writing code that changes a service, check the plan against the team's confirmed architecture decisions, specs and post-mortem rules via the Tripwire MCP tools (check_plan, get_rules, explain_issue), and explain Tripwire ship-gate blocks on Jira work items.
license: MIT
---

# Tripwire for coding agents

Tripwire is an Atlassian Forge app. It reads the constraints in a team's Confluence decision records (ADRs, specs,
post-mortems), lets the page owners confirm them, and enforces the confirmed rules on Jira work items. A workflow
validator stops a work item from reaching Done while it has open blocking violations.

This skill tells a coding agent (Claude Code, Cursor, or any MCP client) how and when to use Tripwire's MCP tools, so
that work which breaks a documented decision is caught **before** the code is written, not at the ship gate.

## Connect

The Tripwire MCP server is served by Atlassian for the app installed on your site:

```bash
# Claude Code (replace <appId> with the UUID part of the Tripwire app id; your Atlassian admin can give it to you)
claude mcp add --transport http tripwire https://mcp.atlassian.com/forge/<appId>
# then run /mcp inside Claude Code to sign in (OAuth 2.1) and pick the site
```

For other clients, add an HTTP MCP server with the same URL. A site admin must first expose the tools:
Atlassian Administration > Apps > Sites > (your site) > Connected apps > Tripwire > Tools.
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
   mentions Tripwire, call `explain_issue` with the key.

Also call `check_plan` again if the plan changes materially, for example if you add logging, retries, a new data
store or a new external call.

## How to act on the result

- **"NOT ALLOWED as described"**: do not implement the plan as is. Tell the user which rule blocks it (rule key,
  for example `ADR-007.1`), quote the decision record passage that `check_plan` returned, and propose the smallest
  change that complies. Typical fixes: log an id instead of the sensitive value, go through the owning service's
  API, add exponential backoff, ship behind a feature flag. Then call `check_plan` again with the revised plan.
- **"Allowed with warnings"**: you may proceed, but tell the user about each warning.
- **"Needs human review"**: Tripwire could not decide automatically. Show the rule to the user and ask. Do not guess.
- **"Allowed"**: proceed.

Never try to work around a rule (for example by renaming things so a check does not match). If the user decides to
accept a risk, that happens in the Jira issue's Tripwire panel with an owner, a reason and an expiry date, not in code.

## Examples

```text
check_plan(plan: "In payments-api, log the full charge request body at ERROR level when a charge fails so support can replay it.", components: "payments-api")
-> NOT ALLOWED as described: 1 blocking rule would be violated.
   ADR-007.1 [BLOCKING] The payments service must never write cardholder data (card number, PAN, CVV) to logs, traces or error reports.
   Decision record says: "..."

check_plan(plan: "In card-gateway, retry processor timeouts with exponential backoff starting at 500 ms with full jitter, max 3 attempts.", components: "card-gateway")
-> Allowed: the plan complies with all 1 rule in scope.
```

## Notes

- Results cite rule keys and source pages. Quote them instead of paraphrasing when you explain a block.
- If a source is shown as a page you cannot access, say so and do not guess its contents.
- Tripwire only enforces rules that a person confirmed on the source Confluence page. To change a rule, edit the
  decision record. Tripwire sends changed rules back for review.
