/**
 * Turn Jira REST responses into the snapshot the checker uses (pure).
 */
import type { IssueSnapshot } from '../check/scope';
import { adfLinks, adfToText } from './adf';

export const ISSUE_FIELDS = ['summary', 'description', 'components', 'labels', 'project', 'issuetype', 'status', 'issuelinks'];

export interface LinkedIssue {
  key: string;
  summary: string;
  relation: string;
}

export interface ParsedIssue {
  snapshot: IssueSnapshot;
  linkedIssues: LinkedIssue[];
}

interface RemoteLink {
  globalId?: string;
  application?: { type?: string };
  object?: { url?: string; title?: string };
}

/** Extract a Confluence page id from a URL or a remote-link global id. */
export function confluencePageIdFromUrl(url: string | undefined): string | null {
  if (!url) return null;
  const patterns = [/\/wiki\/spaces\/[^/]+\/pages\/(?:edit-v2\/)?(\d+)/, /[?&]pageId=(\d+)/, /\/wiki\/pages\/(\d+)/];
  for (const re of patterns) {
    const m = re.exec(url);
    if (m) return m[1];
  }
  return null;
}

export function pagesFromRemoteLinks(links: unknown): Array<{ id: string; title: string; url: string }> {
  if (!Array.isArray(links)) return [];
  const out = new Map<string, { id: string; title: string; url: string }>();
  for (const l of links as RemoteLink[]) {
    const url = l?.object?.url ?? '';
    const id = confluencePageIdFromUrl(l?.globalId) ?? confluencePageIdFromUrl(url);
    if (id && !out.has(id)) out.set(id, { id, title: l?.object?.title ?? `Page ${id}`, url });
  }
  return [...out.values()];
}

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export function parseIssue(raw: Json, remoteLinks: unknown = []): ParsedIssue {
  const f: Json = raw?.fields ?? {};
  const remotePages = pagesFromRemoteLinks(remoteLinks);
  const descriptionPages = adfLinks(f.description)
    .map((url) => ({ id: confluencePageIdFromUrl(url), url }))
    .filter((p): p is { id: string; url: string } => !!p.id);
  const pageIds = [...new Set([...remotePages.map((p) => p.id), ...descriptionPages.map((p) => p.id)])];
  const linkedIssues: LinkedIssue[] = [];
  for (const l of (f.issuelinks ?? []) as Json[]) {
    const other = l.outwardIssue ?? l.inwardIssue;
    if (!other?.key) continue;
    linkedIssues.push({
      key: String(other.key),
      summary: String(other.fields?.summary ?? ''),
      relation: String((l.outwardIssue ? l.type?.outward : l.type?.inward) ?? 'relates to'),
    });
  }
  return {
    snapshot: {
      id: String(raw?.id ?? ''),
      key: String(raw?.key ?? ''),
      projectKey: String(f.project?.key ?? String(raw?.key ?? '').split('-')[0]),
      summary: String(f.summary ?? ''),
      description: adfToText(f.description),
      components: ((f.components ?? []) as Json[]).map((c) => String(c.name ?? '')).filter(Boolean),
      labels: ((f.labels ?? []) as unknown[]).map(String),
      linkedPageIds: pageIds,
      linkedPageTitles: remotePages.map((p) => p.title),
      issueType: f.issuetype?.name,
      status: f.status?.name,
    },
    linkedIssues,
  };
}
