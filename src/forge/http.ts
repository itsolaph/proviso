/**
 * Small helpers over @forge/api product requests.
 */
import api, { APIResponse, RequestInit, Route } from '@forge/api';

export interface ProductRequester {
  requestJira(url: Route, init?: RequestInit): Promise<APIResponse>;
  requestConfluence(url: Route, init?: RequestInit): Promise<APIResponse>;
}

export class ProductHttpError extends Error {
  constructor(
    readonly status: number,
    readonly what: string,
    readonly body: string,
  ) {
    super(`${what} failed with HTTP ${status}${body ? `: ${body.slice(0, 300)}` : ''}`);
  }
}

export async function expectJson<T>(res: APIResponse, what: string): Promise<T> {
  if (!res.ok) throw new ProductHttpError(res.status, what, await safeText(res));
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

export async function expectOk(res: APIResponse, what: string): Promise<void> {
  if (!res.ok) throw new ProductHttpError(res.status, what, await safeText(res));
}

async function safeText(res: APIResponse): Promise<string> {
  try {
    return await res.text();
  } catch {
    return '';
  }
}

export const JSON_HEADERS = { 'Content-Type': 'application/json', Accept: 'application/json' };

export const asApp = (): ProductRequester => api.asApp();
export const asUser = (): ProductRequester => api.asUser();
