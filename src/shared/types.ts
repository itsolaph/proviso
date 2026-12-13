/**
 * Types shared by resolvers and UI Kit frontends. Must not import @forge/* (frontend and backend both use it).
 */

export type Severity = 'block' | 'warn';
export type ViolationStatus = 'open' | 'needs_review' | 'waived' | 'fix_claimed' | 'resolved';
export type RuleStatus = 'proposed' | 'confirmed' | 'rejected' | 'retired';

export interface SourceRef {
  pageId: string;
  title: string;
  version: number;
  url: string | null;
  /** True when the current user cannot view the source page; the quote is withheld. */
  restricted: boolean;
}

export interface PanelViolation {
  id: string;
  ruleKey: string;
  statement: string;
  severity: Severity;
  status: ViolationStatus;
  reason: string;
  evidence: string | null;
  judgedBy: 'llm' | 'signals' | 'none';
  note: string | null;
  quote: string | null;
  quoteVerified: boolean;
  source: SourceRef;
  ownerAccountIds: string[];
  waiver: {
    ownerAccountId: string;
    createdBy: string;
    reason: string;
    expiresOn: string;
    status: 'pending' | 'active';
    daysRemaining: number;
  } | null;
  firstSeenAt: string;
  scopeReasons: string[];
}

export interface PanelPassed {
  ruleKey: string;
  statement: string;
  severity: Severity;
  source: SourceRef;
}

export interface PanelContext {
  backend: 'teamwork-graph' | 'local';
  linkedPages: Array<{ id: string; title: string; url: string | null }>;
  linkedIssues: Array<{ key: string; summary: string; relation: string }>;
  pullRequests: Array<{ title: string; url: string | null; status: string | null }> | null;
  pullRequestCount: number | null;
  notes: string[];
}

export interface PanelData {
  issueId: string;
  issueKey: string;
  state: 'never' | 'queued' | 'done' | 'error';
  checkedAt: string | null;
  requestedAt: string | null;
  error: string | null;
  stale: boolean;
  gateMessage: string | null;
  counts: { open: number; warn: number; review: number; waived: number; passed: number };
  items: PanelViolation[];
  passed: PanelPassed[];
  context: PanelContext | null;
  canAct: boolean;
  confirmedRules: number;
  currentUserId: string;
  twoPartyWaivers: boolean;
}

export interface PageRuleView {
  id: string;
  key: string;
  statement: string;
  quote: string;
  quoteVerified: boolean;
  severity: Severity;
  status: RuleStatus;
  components: string[];
  labels: string[];
  keywords: string[];
  signals: string[];
  requires: string[];
  extractedBy: 'table' | 'list' | 'llm';
  pageVersion: number;
  diff: Array<{ field: string; before: string; after: string }>;
  previousVersion: number | null;
  reviewedBy: string | null;
  openViolations: number;
}

export interface PageData {
  pageId: string;
  title: string;
  version: number | null;
  isSource: boolean;
  sourceLabels: string[];
  extraction: { status: string; extractedBy: string | null; extractedAt: string; error: string | null; version: number } | null;
  rules: PageRuleView[];
  canReview: boolean;
}

export interface SeedStepView {
  id: string;
  label: string;
  state: 'pending' | 'done' | 'error' | 'skipped';
  detail: string | null;
}

export interface AdminData {
  settings: {
    labels: string[];
    llmExtraction: boolean;
    llmJudgement: boolean;
    model: string;
    teamworkGraph: boolean;
    twoPartyWaivers: boolean;
    projectKeys: string[];
  };
  models: string[];
  stats: {
    rules: Record<RuleStatus, number>;
    pages: number;
    checked: number;
    blocked: number;
    violations: Record<string, number>;
    activeWaivers: number;
  };
  seed: { steps: SeedStepView[]; projectKey: string | null; spaceKey: string | null; heroIssueKey: string | null; complete: boolean };
  gate: { expression: string; manualSteps: string[]; lastResult: string | null };
  rules: Array<{ id: string; key: string; statement: string; severity: Severity; status: RuleStatus; pageTitle: string; pageId: string; url: string | null }>;
  violations: Array<{ issueKey: string; ruleKey: string; severity: Severity; status: ViolationStatus; lastCheckedAt: string }>;
  audit: Array<{ at: string; actor: string; action: string; subject: string }>;
  siteUrl: string;
}
