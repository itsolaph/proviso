/**
 * Async work queues (@forge/events). Checks and page extractions can take longer than a resolver or product-event
 * invocation allows (LLM calls), so they always run in consumers with a long timeout.
 */
import { Queue } from '@forge/events';
import type { CheckRequest, QueuePort } from '../ports';

export const CHECK_QUEUE = 'tripwire-checks';
export const PAGE_QUEUE = 'tripwire-pages';
export const MAX_EVENTS_PER_PUSH = 50;

export interface CheckJob {
  kind: 'check';
  issueId: string;
  issueKey?: string;
  reason: string;
}

export interface PageJob {
  kind: 'page';
  pageId: string;
  force?: boolean;
  actor?: string;
}

export function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

export const forgeQueue: QueuePort & { enqueuePage(job: Omit<PageJob, 'kind'>): Promise<void>; enqueueMigration(): Promise<void> } = {
  async enqueueChecks(items: CheckRequest[]) {
    const queue = new Queue({ key: CHECK_QUEUE });
    // Dedupe by issue; at-least-once delivery means the consumer must be idempotent anyway.
    const unique = [...new Map(items.map((i) => [i.issueId, i])).values()];
    for (const batch of chunk(unique, MAX_EVENTS_PER_PUSH)) {
      await queue.push(
        batch.map((i) => ({
          body: { kind: 'check', issueId: i.issueId, issueKey: i.issueKey, reason: i.reason } satisfies CheckJob,
          // One check per issue at a time, so concurrent events cannot interleave writes for the same issue.
          concurrency: { key: `issue-${i.issueId}`, limit: 1 },
        })),
      );
    }
  },
  async enqueuePage(job) {
    const queue = new Queue({ key: PAGE_QUEUE });
    await queue.push({ body: { kind: 'page', ...job } satisfies PageJob });
  },
  async enqueueMigration() {
    await new Queue({ key: PAGE_QUEUE }).push({ body: { kind: 'migrate' } });
  },
};
