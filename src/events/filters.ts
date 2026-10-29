/**
 * Pure filters for product events.
 */

/** Changelog fields whose change can change a verdict. */
const RELEVANT = new Set(['summary', 'description', 'component', 'components', 'labels', 'issuetype', 'project', 'link', 'remoteissuelink', 'environment']);

interface ChangelogItem {
  field?: string;
  fieldId?: string;
}

export function shouldCheckOnUpdate(changelog: unknown): boolean {
  const items = (changelog as { items?: ChangelogItem[] } | undefined)?.items;
  if (!Array.isArray(items)) return true; // unknown shape: be safe and check
  return items.some((i) => RELEVANT.has(String(i.fieldId ?? i.field ?? '').toLowerCase()));
}

export interface PageEventLike {
  content?: { id?: string | number; type?: string; status?: string };
  label?: { name?: string };
}

/** Returns the page id to (re)process, or null if the event is not about a current page. */
export function pageIdFromEvent(event: PageEventLike): string | null {
  const c = event?.content;
  if (!c?.id) return null;
  if (c.type && c.type !== 'page') return null;
  if (c.status && c.status !== 'current') return null;
  return String(c.id);
}

/** Label events only matter when the label is (or was) one of the source labels. */
export function labelEventRelevant(event: PageEventLike, sourceLabels: string[]): boolean {
  const name = event?.label?.name?.toLowerCase();
  return !!name && sourceLabels.includes(name);
}
