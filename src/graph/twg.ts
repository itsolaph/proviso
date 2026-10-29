/**
 * Teamwork Graph backend (Preview API; `requestTeamworkGraph` is only available as the user).
 *
 * Uses curated queries only (raw Cypher is closed to new apps):
 *  - jiraWorkItemLinkedExternalPullRequests(id: <issue ARI>)
 *  - confluencePageOwners(id: <page ARI>)
 * The node field selections for these unions are not documented, so each query runs in two tiers:
 * a detailed selection first, then a `__typename`-only selection that is valid for any union.
 * Any failure falls back to the local graph for that part (see graph/index.ts).
 */
import { GraphBackend, GraphQuery, PageOwners, RelatedContext, RelatedPullRequest } from './types';

export type TwgRequest = (query: string, variables: Record<string, unknown>) => Promise<{ data?: unknown; errors?: unknown[] }>;

export const issueAri = (cloudId: string, issueId: string) => `ari:cloud:jira:${cloudId}:issue/${issueId}`;
export const pageAri = (cloudId: string, pageId: string) => `ari:cloud:confluence:${cloudId}:page/${pageId}`;
export const userIdFromAri = (ari: string) => {
  const m = /^ari:cloud:identity::user\/(.+)$/.exec(ari);
  return m ? m[1] : null;
};

export const PR_QUERY_DETAILED = `query tripwire_issuePullRequests($id: ID!) {
  jiraWorkItemLinkedExternalPullRequests(id: $id, first: 25) {
    edges { node { __typename ... on ExternalPullRequest { id displayName url status } } }
    pageInfo { hasNextPage }
  }
}`;

export const PR_QUERY_COUNT = `query tripwire_issuePullRequestCount($id: ID!) {
  jiraWorkItemLinkedExternalPullRequests(id: $id, first: 25) {
    edges { node { __typename } }
    pageInfo { hasNextPage }
  }
}`;

export const OWNERS_QUERY = `query tripwire_pageOwners($id: ID!) {
  confluencePageOwners(id: $id, first: 10) {
    edges { node { __typename ... on AtlassianUser { id } } }
  }
}`;

type Edge = { node?: Record<string, unknown> | null };
type Conn = { edges?: Edge[]; pageInfo?: { hasNextPage?: boolean } } | null | undefined;

function connection(data: unknown, field: string): Conn {
  return (data as Record<string, Conn> | null | undefined)?.[field];
}

export function parsePullRequests(data: unknown): { prs: RelatedPullRequest[]; count: number; more: boolean } {
  const conn = connection(data, 'jiraWorkItemLinkedExternalPullRequests');
  const nodes = (conn?.edges ?? []).map((e) => e?.node).filter((n): n is Record<string, unknown> => !!n);
  const prs = nodes
    .filter((n) => typeof n.displayName === 'string' || typeof n.url === 'string')
    .map((n) => ({
      title: String(n.displayName ?? n.url ?? 'Pull request'),
      url: typeof n.url === 'string' ? n.url : null,
      status: typeof n.status === 'string' ? n.status : null,
    }));
  return { prs, count: nodes.length, more: !!conn?.pageInfo?.hasNextPage };
}

export function parseOwners(data: unknown): string[] {
  const conn = connection(data, 'confluencePageOwners');
  return (conn?.edges ?? [])
    .map((e) => (typeof e?.node?.id === 'string' ? userIdFromAri(e.node.id) : null))
    .filter((x): x is string => !!x);
}

const hasErrors = (r: { errors?: unknown[] }) => Array.isArray(r.errors) && r.errors.length > 0;

export function teamworkGraph(request: TwgRequest): GraphBackend {
  return {
    name: 'teamwork-graph',
    async related(q: GraphQuery): Promise<RelatedContext> {
      const notes: string[] = [];
      const vars = { id: issueAri(q.cloudId, q.issueId) };
      let pullRequests: RelatedPullRequest[] | null = null;
      let pullRequestCount: number | null = null;
      const detailed = await request(PR_QUERY_DETAILED, vars);
      if (!hasErrors(detailed)) {
        const p = parsePullRequests(detailed.data);
        pullRequests = p.prs;
        pullRequestCount = p.count;
      } else {
        const count = await request(PR_QUERY_COUNT, vars);
        if (hasErrors(count)) throw new Error('Teamwork Graph pull request query failed');
        const p = parsePullRequests(count.data);
        pullRequestCount = p.count;
        notes.push('Pull request details unavailable from Teamwork Graph; showing the count only.');
      }
      const sourcePageOwners: PageOwners[] = [];
      for (const pageId of q.sourcePageIds.slice(0, 5)) {
        const r = await request(OWNERS_QUERY, { id: pageAri(q.cloudId, pageId) });
        if (hasErrors(r)) continue;
        const ids = parseOwners(r.data);
        if (ids.length) sourcePageOwners.push({ pageId, accountIds: ids });
      }
      return {
        backend: 'teamwork-graph',
        linkedPages: q.linkedPages,
        linkedIssues: q.linkedIssues,
        pullRequests,
        pullRequestCount,
        sourcePageOwners,
        notes,
      };
    },
  };
}
