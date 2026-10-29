/**
 * Ports between the core services and Forge/product APIs. Production adapters live in src/jira, src/confluence
 * and src/events; tests supply in-memory fakes.
 */
import type { IssueSnapshot } from './check/scope';
import type { LlmProvider } from './llm/provider';
import type { Settings } from './settings';
import type { Db } from './storage/db';

export interface ConfluencePage {
  id: string;
  title: string;
  spaceKey: string;
  version: number;
  /** Storage-format body. */
  storage: string;
  labels: string[];
}

export interface ConfluencePort {
  getPage(pageId: string): Promise<ConfluencePage | null>;
}

export interface IssueRef {
  id: string;
  key: string;
}

export interface JiraPort {
  getIssue(issueIdOrKey: string): Promise<IssueSnapshot | null>;
  setIssueProperty(issueIdOrKey: string, key: string, value: unknown): Promise<void>;
  addComment(issueIdOrKey: string, adfBody: unknown): Promise<void>;
  searchIssues(jql: string, max: number): Promise<IssueRef[]>;
}

export interface CheckRequest {
  issueId: string;
  issueKey?: string;
  reason: string;
}

export interface QueuePort {
  enqueueChecks(items: CheckRequest[]): Promise<void>;
}

export interface Deps {
  db: Db;
  jira: JiraPort;
  confluence: ConfluencePort;
  queue: QueuePort;
  /** Returns a provider when the LLM is enabled for the given purpose, otherwise null. */
  llm: (settings: Settings) => LlmProvider | null;
  now: () => Date;
}

export const iso = (d: Date) => d.toISOString();
