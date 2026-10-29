/**
 * Backend selection with fallback. Teamwork Graph is used only when the feature flag is on and the call runs as
 * a user; anything it cannot provide is filled from the local graph, and a failure falls back entirely.
 */
import { GraphBackend, GraphQuery, RelatedContext } from './types';

export async function relatedContext(q: GraphQuery, local: GraphBackend, twg: GraphBackend | null): Promise<RelatedContext> {
  if (!twg) return local.related(q);
  try {
    const ctx = await twg.related(q);
    const missing = q.sourcePageIds.filter((id) => !ctx.sourcePageOwners.some((o) => o.pageId === id));
    if (missing.length) {
      const fill = await local.related({ ...q, sourcePageIds: missing });
      ctx.sourcePageOwners.push(...fill.sourcePageOwners);
    }
    return ctx;
  } catch (err) {
    const ctx = await local.related(q);
    ctx.notes.push(`Teamwork Graph unavailable (${err instanceof Error ? err.message : String(err)}); using the local graph.`);
    return ctx;
  }
}
