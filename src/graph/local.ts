/**
 * Local graph backend: Jira issue links + remote links (already in the query) + Confluence page owners.
 */
import { GraphBackend, GraphQuery, PageOwners, RelatedContext } from './types';

export interface PageOwnerLookup {
  owners(pageId: string): Promise<string[] | null>;
}

export function localGraph(pages: PageOwnerLookup): GraphBackend {
  return {
    name: 'local',
    async related(q: GraphQuery): Promise<RelatedContext> {
      const sourcePageOwners: PageOwners[] = [];
      for (const pageId of q.sourcePageIds.slice(0, 10)) {
        const ids = await pages.owners(pageId).catch(() => null);
        if (ids && ids.length) sourcePageOwners.push({ pageId, accountIds: ids });
      }
      return {
        backend: 'local',
        linkedPages: q.linkedPages,
        linkedIssues: q.linkedIssues,
        pullRequests: null,
        pullRequestCount: null,
        sourcePageOwners,
        notes: [],
      };
    },
  };
}
