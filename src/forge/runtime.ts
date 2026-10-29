/**
 * Wiring: build the service dependencies for a Forge invocation.
 * Background work (triggers, consumers, scheduled jobs) runs as the app; UI resolvers pass `asUser` requesters
 * for anything shown to a person.
 */
import { ConfluenceClient } from '../confluence/client';
import { JiraClient } from '../jira/client';
import { forgeLlmProvider } from '../llm/forge-llm';
import type { Deps } from '../ports';
import { forgeDb } from '../storage/forge-sql';
import { asApp } from './http';
import { forgeQueue } from './queue';

export function appDeps(): Deps {
  const http = asApp();
  return {
    db: forgeDb,
    jira: new JiraClient(http),
    confluence: new ConfluenceClient(http),
    queue: forgeQueue,
    llm: (settings) => forgeLlmProvider(settings.model),
    now: () => new Date(),
  };
}
