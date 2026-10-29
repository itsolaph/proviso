/**
 * Product-event triggers, queue consumers and scheduled jobs.
 * Triggers only enqueue (they must return fast); consumers do the work with a long timeout.
 */
import type { AsyncEvent } from '@forge/events';
import { checkIssue, expireWaivers } from '../check/service';
import { forgeQueue, CheckJob, PageJob } from '../forge/queue';
import { appDeps } from '../forge/runtime';
import { processPage } from '../rules/service';
import { loadSettings, projectEnabled, sourcePagesCql } from '../settings';
import { ConfluenceClient } from '../confluence/client';
import { asApp } from '../forge/http';
import { runMigrations } from '../storage/forge-sql';
import * as repo from '../storage/repo';
import { labelEventRelevant, pageIdFromEvent, shouldCheckOnUpdate, PageEventLike } from './filters';

interface IssueEvent {
  eventType?: string;
  selfGenerated?: boolean;
  issue?: { id?: string | number; key?: string; fields?: { project?: { key?: string } } };
  changelog?: unknown;
}

export async function onIssueEvent(event: IssueEvent): Promise<void> {
  if (event.selfGenerated) return;
  const id = event.issue?.id;
  if (!id) return;
  if (event.eventType === 'avi:jira:updated:issue' && !shouldCheckOnUpdate(event.changelog)) return;
  const deps = appDeps();
  const settings = await loadSettings(deps.db);
  const projectKey = event.issue?.fields?.project?.key ?? String(event.issue?.key ?? '').split('-')[0];
  if (projectKey && !projectEnabled(projectKey, settings)) return;
  await repo.markCheckQueued(deps.db, String(id), String(event.issue?.key ?? id), projectKey, new Date().toISOString());
  await deps.queue.enqueueChecks([{ issueId: String(id), issueKey: event.issue?.key, reason: event.eventType ?? 'issue-event' }]);
}

export async function onPageEvent(event: PageEventLike & { eventType?: string }): Promise<void> {
  const pageId = pageIdFromEvent(event);
  if (!pageId) return;
  if (event.eventType?.includes(':label')) {
    const settings = await loadSettings(appDeps().db);
    if (!labelEventRelevant(event, settings.labels)) return;
  }
  await forgeQueue.enqueuePage({ pageId });
}

export async function checkConsumer(event: AsyncEvent): Promise<void> {
  const job = event.body as unknown as CheckJob;
  if (job?.kind !== 'check' || !job.issueId) return;
  const deps = appDeps();
  try {
    await checkIssue(deps, job.issueId);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const prev = await repo.getIssueCheck(deps.db, job.issueId);
    if (prev) await repo.upsertIssueCheck(deps.db, { ...prev, state: 'error', error: message.slice(0, 500) });
    throw err; // let the platform retry
  }
}

export async function pageConsumer(event: AsyncEvent): Promise<void> {
  const job = event.body as unknown as PageJob | { kind: 'migrate' };
  if (job?.kind === 'migrate') {
    await runMigrations();
    return;
  }
  if (job?.kind !== 'page' || !job.pageId) return;
  await processPage(appDeps(), job.pageId, { force: job.force, actor: job.actor });
}

/**
 * Hourly: expire waivers, and re-scan recently modified rule-source pages. The rescan is a safety net for
 * Confluence events (delivery for an optional product is not documented); extraction is idempotent per version.
 */
export async function waiverSweep(): Promise<void> {
  await runMigrations();
  const deps = appDeps();
  const result = await expireWaivers(deps);
  if (result.expired || result.failed) console.log(`Tripwire waiver sweep: expired=${result.expired} failed=${result.failed}`);
  try {
    const settings = await loadSettings(deps.db);
    const ids = await new ConfluenceClient(asApp()).searchPageIds(sourcePagesCql(settings, 2), 100);
    for (const pageId of ids) await forgeQueue.enqueuePage({ pageId });
  } catch (err) {
    console.log(`Tripwire page rescan skipped: ${err instanceof Error ? err.message : String(err)}`);
  }
}

/** Install/upgrade: run schema migrations in a consumer (DDL can be slow; triggers have a short timeout). */
export async function onInstalled(): Promise<void> {
  await forgeQueue.enqueueMigration();
}
