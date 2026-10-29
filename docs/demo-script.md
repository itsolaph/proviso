# Demo video script (about 3 minutes)

**Setup before recording:**

- Run the sample workspace on a clean site.
- Turn LLM judgement on.
- Open tabs: Confluence ADR-007, Jira PAY-1, the Jira admin page, and a terminal with Claude Code (Proviso MCP
  connected, `skill.md` in the repo).
- Hide personal bookmarks and avatars.

| Time | Screen | Voice-over |
|---|---|---|
| 0:00 to 0:15 | Title card: "Proviso. Build with context. Ship with confidence." Then Confluence ADR-007 page | "Every team writes down decisions like this one: never log card numbers. Then a few months later someone files a ticket to log the full charge payload, and the decision is nowhere in sight." |
| 0:15 to 0:40 | Click **Proviso** in the ADR-007 byline. Show the two enforced rules with quotes, then the proposed SPEC-004.2 on the spec page; click **Confirm** | "Proviso reads decision records, specs and post-mortems, and extracts their constraints: from a table, or with Forge LLM from prose. Every rule keeps the exact quote and the page version. Nothing is enforced until someone who owns the page confirms it." |
| 0:40 to 1:20 | **Wow moment.** Jira PAY-1. Panel: "Ship gate closed · 1 blocking", the ADR-007.1 card with the quoted passage and the evidence "log the full request payload including the card number and CVV". Drag PAY-1 to **Done**: the error "Proviso: 1 open blocking violation (ADR-007.1 No PII in payments service logs). See the Proviso panel." | "Here is that ticket. Proviso checked it the moment it was created, and shows exactly which decision it breaks, quoting the ADR and the words in the ticket that break it. And when we try to ship it, the workflow refuses. The gate is a plain Jira expression on an issue property: instant, deterministic, no AI in the critical path." |
| 1:20 to 1:50 | Click **Accept risk**: owner, reason "Redaction ships Friday", expiry next week. Drag to Done: it succeeds. Then cut to a prepared issue whose waiver expired: the Proviso comment mentioning the owner | "Sometimes you ship anyway. That needs an owner, a reason and an expiry date. When the waiver expires, Proviso reopens the violation, closes the gate again and pings the owner." |
| 1:50 to 2:10 | Back on PAY-1: revoke the waiver, edit the description to "log the payment intent id and the masked PAN only", update the summary. The panel shows "Checking…", then "No violations". Drag to Done | "Or you fix it. Proviso re-checks on every relevant edit, and Mark fixed only counts once a re-check agrees." |
| 2:10 to 2:40 | Terminal: Claude Code. Prompt: "Add retries for card processor timeouts in card-gateway. Retry immediately, up to 5 times." Claude calls `check_plan` (tool call visible) and gets "NOT ALLOWED … PM-031.1 … back off exponentially, starting at 500 ms". Claude proposes exponential backoff and calls `check_plan` again: "Allowed" | "The best time to catch this is before the code exists. Proviso's rules are an MCP server, and our open-source skill tells coding agents to check their plan first. Claude Code finds the post-mortem rule, quotes it, and changes the plan before writing a line." |
| 2:40 to 2:55 | Rovo Chat > Proviso agent: "Why is PAY-7 blocked?" Answer cites SPEC-004.1 and the flag requirement. Optionally "Rewrite PAY-7 so it complies" | "The same rules are in Rovo: why is this blocked, which rules apply to my service, propose a compliant rewrite." |
| 2:55 to 3:00 | Admin page: stats tiles and the sample workspace steps. End card with the repo URL | "Proviso: your decisions, enforced where the work happens. Install it and create the sample workspace in two minutes." |

**Recording notes**

- Keep the Jira transition error on screen for two seconds and zoom in on it.
- If an event-driven re-check takes longer than the take, click **Re-check**. Mention that checks run
  asynchronously.
- Show the Teamwork Graph or "Jira links" lozenge in the panel's related context only if it has content.
