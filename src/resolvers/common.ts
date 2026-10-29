/**
 * Shared resolver helpers: response envelope, trusted context access, permission checks.
 */
import { route } from '@forge/api';
import { ActionError } from '../check/service';
import { JSON_HEADERS, ProductRequester } from '../forge/http';

export type Envelope<T> = { ok: true; data: T } | { ok: false; error: string; fieldErrors?: Record<string, string> };

export interface ResolverRequest<P = Record<string, unknown>> {
  payload: P;
  context: {
    accountId?: string;
    cloudId?: string;
    extension?: {
      issue?: { id?: string | number; key?: string };
      project?: { id?: string | number; key?: string };
      content?: { id?: string | number; type?: string };
      space?: { id?: string | number; key?: string };
      [k: string]: unknown;
    };
    [k: string]: unknown;
  };
}

export async function envelope<T>(fn: () => Promise<T>): Promise<Envelope<T>> {
  try {
    return { ok: true, data: await fn() };
  } catch (err) {
    if (err instanceof ActionError) return { ok: false, error: err.message, fieldErrors: err.fieldErrors };
    console.error('Tripwire resolver error', err instanceof Error ? err.message : String(err));
    return { ok: false, error: err instanceof Error ? err.message : 'Something went wrong.' };
  }
}

export function requireAccount(req: ResolverRequest): string {
  const id = req.context.accountId;
  if (!id) throw new ActionError('Sign in to use Tripwire.');
  return id;
}

export function issueFromContext(req: ResolverRequest): { id: string; key: string } {
  const issue = req.context.extension?.issue;
  if (!issue?.id || !issue.key) throw new ActionError('Open this panel from a Jira issue.');
  return { id: String(issue.id), key: String(issue.key) };
}

export function contentIdFromContext(req: ResolverRequest): string {
  const id = req.context.extension?.content?.id;
  if (!id) throw new ActionError('Open Tripwire from a Confluence page.');
  return String(id);
}

export async function issuePermissions(user: ProductRequester, issueId: string): Promise<{ browse: boolean; edit: boolean }> {
  const res = await user.requestJira(route`/rest/api/3/mypermissions?issueId=${issueId}&permissions=BROWSE_PROJECTS,EDIT_ISSUES`, { headers: JSON_HEADERS });
  if (!res.ok) return { browse: false, edit: false };
  const body = (await res.json()) as { permissions?: Record<string, { havePermission?: boolean }> };
  return {
    browse: !!body.permissions?.BROWSE_PROJECTS?.havePermission,
    edit: !!body.permissions?.EDIT_ISSUES?.havePermission,
  };
}

export async function isJiraAdmin(user: ProductRequester): Promise<boolean> {
  const res = await user.requestJira(route`/rest/api/3/mypermissions?permissions=ADMINISTER`, { headers: JSON_HEADERS });
  if (!res.ok) return false;
  const body = (await res.json()) as { permissions?: Record<string, { havePermission?: boolean }> };
  return !!body.permissions?.ADMINISTER?.havePermission;
}

/** Pages the current user can see, checked by reading page metadata as the user. */
export async function visiblePages(user: ProductRequester, pageIds: string[]): Promise<Set<string>> {
  const out = new Set<string>();
  await Promise.all(
    [...new Set(pageIds)].slice(0, 20).map(async (id) => {
      try {
        const res = await user.requestConfluence(route`/wiki/api/v2/pages/${id}`, { headers: JSON_HEADERS });
        if (res.ok) out.add(id);
      } catch {
        // not visible / Confluence not available to this user
      }
    }),
  );
  return out;
}

export async function canEditPage(app: ProductRequester, pageId: string, accountId: string): Promise<boolean> {
  const res = await app.requestConfluence(route`/wiki/rest/api/content/${pageId}/permission/check`, {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify({ subject: { type: 'user', identifier: accountId }, operation: 'update' }),
  });
  if (!res.ok) return false;
  const body = (await res.json()) as { hasPermission?: boolean };
  return !!body.hasPermission;
}

export async function siteBaseUrl(app: ProductRequester): Promise<string> {
  const res = await app.requestJira(route`/rest/api/3/serverInfo`, { headers: JSON_HEADERS });
  if (!res.ok) return '';
  const body = (await res.json()) as { baseUrl?: string };
  return (body.baseUrl ?? '').replace(/\/+$/, '');
}

export const str = (v: unknown, max = 2000) => (typeof v === 'string' ? v.slice(0, max) : undefined);
export const strList = (v: unknown, maxItems = 20) =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, maxItems) : undefined;
