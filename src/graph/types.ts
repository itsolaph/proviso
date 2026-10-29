/**
 * Related-context graph: what is connected to an issue and to the pages its rules come from.
 * Two backends: Teamwork Graph (feature-flagged, runs as the user) and a local graph from Jira links,
 * remote links and Confluence page metadata. The product is fully functional with the local graph.
 */
export type GraphBackendName = 'teamwork-graph' | 'local';

export interface RelatedPage {
  id: string;
  title: string;
  url: string | null;
}

export interface RelatedIssue {
  key: string;
  summary: string;
  relation: string;
}

export interface RelatedPullRequest {
  title: string;
  url: string | null;
  status: string | null;
}

export interface PageOwners {
  pageId: string;
  /** Atlassian account ids of the page owner / author. */
  accountIds: string[];
}

export interface RelatedContext {
  backend: GraphBackendName;
  linkedPages: RelatedPage[];
  linkedIssues: RelatedIssue[];
  /** null when the backend cannot see pull requests (local graph without a DevOps integration). */
  pullRequests: RelatedPullRequest[] | null;
  pullRequestCount: number | null;
  sourcePageOwners: PageOwners[];
  notes: string[];
}

export interface GraphQuery {
  issueId: string;
  issueKey: string;
  cloudId: string;
  /** Pages the issue links to (from the issue snapshot). */
  linkedPages: RelatedPage[];
  linkedIssues: RelatedIssue[];
  /** Pages that the rules shown on the issue come from. */
  sourcePageIds: string[];
}

export interface GraphBackend {
  readonly name: GraphBackendName;
  related(q: GraphQuery): Promise<RelatedContext>;
}

export function emptyContext(backend: GraphBackendName): RelatedContext {
  return { backend, linkedPages: [], linkedIssues: [], pullRequests: null, pullRequestCount: null, sourcePageOwners: [], notes: [] };
}
