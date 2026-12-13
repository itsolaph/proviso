# Privacy Policy — Proviso

**Effective date:** December 13, 2026

Proviso is an Atlassian Forge application for Jira and Confluence that checks work items against confirmed constraints written in Confluence decision records.

## Data Proviso accesses and stores

All data is processed and stored exclusively inside Atlassian's infrastructure (**Forge SQL** and **Forge LLM**). Proviso makes **zero external network requests** (`permissions.external` is not declared) and sends no data to third-party servers.

Within the app's Forge SQL database for your site, Proviso stores:

- Extracted rule statements, verbatim quotes, source Confluence page IDs/titles/versions, and review statuses.
- Jira issue IDs/keys, check timestamps, violation verdicts, and cited snippets from issue summaries/descriptions.
- Risk waiver records (reason text, expiry date, status) and audit log entries.
- Atlassian `accountId` identifiers for rule reviewers, waiver requesters/owners, and audit actors. Proviso does **not** store user display names, email addresses, passwords, or profile data (user chips are rendered directly by Atlassian UI Kit from `accountId`).

## Permissions and visibility

- Issue panels, Confluence bylines, Rovo actions, and MCP tools run with the invoking user's Atlassian permissions.
- Quotes and links from restricted Confluence pages are withheld from users who do not have permission to view those pages.
- Rule review requires edit permission on the source Confluence page; admin actions require Jira administrator permission.

## AI processing

When LLM extraction or judgement is enabled in Proviso Settings, page or issue text is sent only to **Atlassian Forge LLM** (hosted inside Atlassian's infrastructure). Both LLM features can be switched off at any time in **Jira settings > Apps > Proviso > Settings**.

## Data retention and deletion

- Sample workspace data created from the admin page can be deleted at any time via the **Reset** button.
- Uninstalling Proviso removes the app's access to your site and triggers Atlassian Forge's standard app storage lifecycle for Forge SQL data.
- For privacy questions or data removal requests, open an issue on the project's GitHub repository: https://github.com/itsolaph/proviso/issues
