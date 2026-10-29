/**
 * Confluence REST adapter implementing ConfluencePort.
 */
import { route } from '@forge/api';
import type { ConfluencePage, ConfluencePort } from '../ports';
import { JSON_HEADERS, ProductRequester, expectJson } from '../forge/http';

interface V2Page {
  id: string;
  title: string;
  spaceId: string;
  status: string;
  ownerId?: string;
  authorId?: string;
  version?: { number: number };
  body?: { storage?: { value?: string } };
  _links?: { webui?: string; base?: string };
}

export interface PageSummary {
  id: string;
  title: string;
  spaceId: string;
  ownerId: string | null;
  authorId: string | null;
  version: number;
  webui: string | null;
}

export class ConfluenceClient implements ConfluencePort {
  constructor(private readonly http: ProductRequester) {}

  async getPage(pageId: string): Promise<ConfluencePage | null> {
    const res = await this.http.requestConfluence(route`/wiki/api/v2/pages/${pageId}?body-format=storage`, { headers: JSON_HEADERS });
    if (res.status === 404 || res.status === 403) return null;
    const page = await expectJson<V2Page>(res, 'Get page');
    if (page.status !== 'current') return null;
    const [labels, spaceKey] = await Promise.all([this.labels(pageId), this.spaceKey(page.spaceId)]);
    return {
      id: String(page.id),
      title: page.title,
      spaceKey,
      version: page.version?.number ?? 1,
      storage: page.body?.storage?.value ?? '',
      labels,
    };
  }

  /** Lightweight read used for visibility checks and owners (no body). Returns null when the caller cannot see it. */
  async getPageSummary(pageId: string): Promise<PageSummary | null> {
    const res = await this.http.requestConfluence(route`/wiki/api/v2/pages/${pageId}`, { headers: JSON_HEADERS });
    if (!res.ok) return null;
    const p = (await res.json()) as V2Page;
    return {
      id: String(p.id),
      title: p.title,
      spaceId: String(p.spaceId),
      ownerId: p.ownerId ?? null,
      authorId: p.authorId ?? null,
      version: p.version?.number ?? 1,
      webui: p._links?.webui ?? null,
    };
  }

  async labels(pageId: string): Promise<string[]> {
    const res = await this.http.requestConfluence(route`/wiki/api/v2/pages/${pageId}/labels?limit=100`, { headers: JSON_HEADERS });
    if (!res.ok) return [];
    const body = (await res.json()) as { results?: Array<{ name: string }> };
    return (body.results ?? []).map((l) => l.name.toLowerCase());
  }

  /** CQL search for page ids (used by the hourly rescan and the admin "Rescan" button). */
  async searchPageIds(cql: string, limit = 100): Promise<string[]> {
    const params = new URLSearchParams({ cql, limit: String(limit) });
    const res = await this.http.requestConfluence(route`/wiki/rest/api/content/search?${params}`, { headers: JSON_HEADERS });
    const body = await expectJson<{ results?: Array<{ id: string }> }>(res, 'Search pages');
    return (body.results ?? []).map((r) => String(r.id));
  }

  async spaceKey(spaceId: string): Promise<string> {
    const res = await this.http.requestConfluence(route`/wiki/api/v2/spaces/${spaceId}`, { headers: JSON_HEADERS });
    if (!res.ok) return '';
    const body = (await res.json()) as { key?: string };
    return body.key ?? '';
  }
}

/** Link to a specific page version, so a rule always cites the text it was extracted from. */
export function pageVersionUrl(siteUrl: string, pageId: string, version: number): string {
  const base = siteUrl.replace(/\/+$/, '');
  return `${base}/wiki/pages/viewpage.action?pageId=${encodeURIComponent(pageId)}&pageVersion=${version}`;
}

export function pageUrl(siteUrl: string, pageId: string): string {
  return `${siteUrl.replace(/\/+$/, '')}/wiki/pages/viewpage.action?pageId=${encodeURIComponent(pageId)}`;
}
