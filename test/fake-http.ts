import type { APIResponse, RequestInit, Route } from '@forge/api';
import type { ProductRequester } from '../src/forge/http';

type Handler = (m: RegExpExecArray, body: unknown, url: string) => { status?: number; body?: unknown } | undefined;

export function response(status: number, body?: unknown): APIResponse {
  const text = body === undefined ? '' : typeof body === 'string' ? body : JSON.stringify(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: String(status),
    headers: { get: () => null } as unknown as APIResponse['headers'],
    json: async () => (text ? JSON.parse(text) : undefined),
    text: async () => text,
    arrayBuffer: async () => new ArrayBuffer(0),
  };
}

/** A scriptable fake for api.asApp()/asUser(): routes are "<METHOD> <regex on path>". Unmatched calls return 404. */
export class FakeHttp implements ProductRequester {
  calls: Array<{ product: 'jira' | 'confluence'; method: string; url: string; body: unknown }> = [];
  private routes: Array<{ product: 'jira' | 'confluence'; method: string; re: RegExp; fn: Handler }> = [];

  on(product: 'jira' | 'confluence', method: string, re: RegExp, fn: Handler | { status?: number; body?: unknown }) {
    this.routes.push({ product, method, re, fn: typeof fn === 'function' ? fn : () => fn });
    return this;
  }

  private async handle(product: 'jira' | 'confluence', url: Route, init?: RequestInit): Promise<APIResponse> {
    const path = (url as unknown as { value: string }).value;
    const method = (init?.method ?? 'GET').toUpperCase();
    const body = typeof init?.body === 'string' && init.body ? JSON.parse(init.body) : undefined;
    this.calls.push({ product, method, url: path, body });
    for (const r of this.routes) {
      if (r.product !== product || r.method !== method) continue;
      const m = r.re.exec(path);
      if (!m) continue;
      const out = r.fn(m, body, path);
      if (out) return response(out.status ?? 200, out.body);
    }
    return response(404, { message: `no fake for ${method} ${path}` });
  }

  requestJira = (url: Route, init?: RequestInit) => this.handle('jira', url, init);
  requestConfluence = (url: Route, init?: RequestInit) => this.handle('confluence', url, init);
}
