/**
 * Jira REST adapter implementing JiraPort, plus the extra calls used by the UI, seeder and Rovo actions.
 */
import { route } from '@forge/api';
import type { IssueRef, JiraPort } from '../ports';
import { JSON_HEADERS, ProductRequester, ProductHttpError, expectJson, expectOk } from '../forge/http';
import { ISSUE_FIELDS, ParsedIssue, parseIssue } from './issue-parse';

export class JiraClient implements JiraPort {
  constructor(private readonly http: ProductRequester) {}

  async getIssueDetailed(issueIdOrKey: string): Promise<ParsedIssue | null> {
    const fields = ISSUE_FIELDS.join(',');
    const res = await this.http.requestJira(route`/rest/api/3/issue/${issueIdOrKey}?fields=${fields}`, { headers: JSON_HEADERS });
    if (res.status === 404 || res.status === 403) return null;
    const raw = await expectJson<Record<string, unknown>>(res, 'Get issue');
    let remote: unknown = [];
    const rl = await this.http.requestJira(route`/rest/api/3/issue/${issueIdOrKey}/remotelink`, { headers: JSON_HEADERS });
    if (rl.ok) remote = await rl.json();
    return parseIssue(raw, remote);
  }

  async getIssue(issueIdOrKey: string) {
    return (await this.getIssueDetailed(issueIdOrKey))?.snapshot ?? null;
  }

  async setIssueProperty(issueIdOrKey: string, key: string, value: unknown): Promise<void> {
    const res = await this.http.requestJira(route`/rest/api/3/issue/${issueIdOrKey}/properties/${key}`, {
      method: 'PUT',
      headers: JSON_HEADERS,
      body: JSON.stringify(value),
    });
    await expectOk(res, 'Set issue property');
  }

  async getIssueProperty<T>(issueIdOrKey: string, key: string): Promise<T | null> {
    const res = await this.http.requestJira(route`/rest/api/3/issue/${issueIdOrKey}/properties/${key}`, { headers: JSON_HEADERS });
    if (res.status === 404) return null;
    const body = await expectJson<{ value: T }>(res, 'Get issue property');
    return body?.value ?? null;
  }

  async addComment(issueIdOrKey: string, adfBody: unknown): Promise<void> {
    const res = await this.http.requestJira(route`/rest/api/3/issue/${issueIdOrKey}/comment`, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({ body: adfBody }),
    });
    await expectOk(res, 'Add comment');
  }

  async searchIssues(jql: string, max: number): Promise<IssueRef[]> {
    const out: IssueRef[] = [];
    let token: string | undefined;
    do {
      const params = new URLSearchParams({ jql, maxResults: String(Math.min(100, max - out.length)), fields: 'summary' });
      if (token) params.set('nextPageToken', token);
      const res = await this.http.requestJira(route`/rest/api/3/search/jql?${params}`, { headers: JSON_HEADERS });
      const body = await expectJson<{ issues?: Array<{ id: string; key: string }>; nextPageToken?: string }>(res, 'Search issues');
      for (const i of body.issues ?? []) out.push({ id: String(i.id), key: String(i.key) });
      token = body.nextPageToken;
    } while (token && out.length < max);
    return out.slice(0, max);
  }

  /** Bulk permission check for a specific user (used when an external MCP call cannot run as the user). */
  async userCanBrowse(accountId: string, issueIds: string[]): Promise<Set<string>> {
    if (!issueIds.length) return new Set();
    const res = await this.http.requestJira(route`/rest/api/3/permissions/check`, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({ accountId, projectPermissions: [{ permissions: ['BROWSE_PROJECTS'], issues: issueIds.map(Number) }] }),
    });
    const body = await expectJson<{ projectPermissions?: Array<{ permission: string; issues?: number[] }> }>(res, 'Check permissions');
    const allowed = body.projectPermissions?.find((p) => p.permission === 'BROWSE_PROJECTS')?.issues ?? [];
    return new Set(allowed.map(String));
  }
}

export function isNotFound(err: unknown): boolean {
  return err instanceof ProductHttpError && (err.status === 404 || err.status === 403);
}
