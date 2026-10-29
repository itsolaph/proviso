---
name: tripwire-gatekeeper
description: Check planned engineering work against the team's confirmed decision records (ADRs, specs, post-mortems) before it is built, and explain Tripwire ship-gate blocks on Jira work items.
allowed-tools: check_plan get_rules explain_issue
---

# Tripwire gatekeeper

Use this skill when someone describes work they are about to do, asks whether something is allowed, or asks why
a Jira work item cannot be moved to Done.

## Before work starts

1. Call `get_rules` with the component or service the work touches to see which decisions apply.
2. Call `check_plan` with a one-paragraph description of the change as `plan`, plus `components` and `labels`
   when known (comma separated).
3. If the verdict is "NOT ALLOWED", explain which rule blocks it, quote the decision record passage, and suggest
   the smallest change that complies (for example "ship behind a feature flag" or "log the payment intent id
   instead of the card number").

## When a work item is blocked

1. Call `explain_issue` with the issue key.
2. Summarise each blocking rule, the evidence from the work item and the source page.
3. Offer the two ways forward: change the work and use "Mark fixed", or record an accepted risk with an owner,
   a reason and an expiry date.

Never invent rules. Only rules returned by these tools are enforced.
