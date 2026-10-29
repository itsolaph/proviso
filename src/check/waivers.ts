/**
 * Waivers ("accept risk"): validation and expiry. Pure.
 */
import { normaliseWhitespace } from '../rules/schema';

export type WaiverStatus = 'active' | 'expired' | 'revoked';

export interface Waiver {
  id: string;
  violationId: string;
  issueId: string;
  issueKey: string;
  ruleId: string;
  ownerAccountId: string;
  reason: string;
  /** Inclusive last day of the waiver, YYYY-MM-DD (UTC). */
  expiresOn: string;
  status: WaiverStatus;
  createdBy: string;
  createdAt: string;
}

export interface WaiverInput {
  ownerAccountId?: unknown;
  reason?: unknown;
  expiresOn?: unknown;
}

export const MAX_WAIVER_DAYS = 180;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function todayUtc(now: Date): string {
  return now.toISOString().slice(0, 10);
}

function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export type WaiverValidation =
  | { ok: true; value: { ownerAccountId: string; reason: string; expiresOn: string } }
  | { ok: false; errors: Partial<Record<'owner' | 'reason' | 'expiresOn', string>> };

export function validateWaiverInput(input: WaiverInput, now: Date): WaiverValidation {
  const errors: Partial<Record<'owner' | 'reason' | 'expiresOn', string>> = {};
  const owner = typeof input.ownerAccountId === 'string' ? input.ownerAccountId.trim() : '';
  if (!owner || !/^[A-Za-z0-9:_-]{6,128}$/.test(owner)) errors.owner = 'Choose an owner for this risk.';
  const reason = typeof input.reason === 'string' ? normaliseWhitespace(input.reason) : '';
  if (reason.length < 10) errors.reason = 'Explain why the risk is acceptable (at least 10 characters).';
  else if (reason.length > 1000) errors.reason = 'Keep the reason under 1000 characters.';
  const expiresOn = typeof input.expiresOn === 'string' ? input.expiresOn.trim() : '';
  const today = todayUtc(now);
  if (!DATE_RE.test(expiresOn) || Number.isNaN(Date.parse(`${expiresOn}T00:00:00Z`))) {
    errors.expiresOn = 'Pick an expiry date.';
  } else if (expiresOn < today) {
    errors.expiresOn = 'The expiry date must not be in the past.';
  } else if (expiresOn > addDays(today, MAX_WAIVER_DAYS)) {
    errors.expiresOn = `Waivers can last at most ${MAX_WAIVER_DAYS} days.`;
  }
  if (Object.keys(errors).length) return { ok: false, errors };
  return { ok: true, value: { ownerAccountId: owner, reason, expiresOn } };
}

/** A waiver is expired once the expiry day has fully passed (UTC). */
export function isExpired(w: Pick<Waiver, 'expiresOn' | 'status'>, now: Date): boolean {
  return w.status === 'active' && w.expiresOn < todayUtc(now);
}

export function dueForExpiry<T extends Pick<Waiver, 'expiresOn' | 'status'>>(waivers: T[], now: Date): T[] {
  return waivers.filter((w) => isExpired(w, now));
}

/** Jira comment (ADF) that reopens the violation and mentions the waiver owner. */
export function expiryComment(w: Pick<Waiver, 'ownerAccountId' | 'expiresOn' | 'reason'>, ruleLabel: string) {
  return {
    type: 'doc',
    version: 1,
    content: [
      {
        type: 'paragraph',
        content: [
          { type: 'text', text: 'Tripwire: the accepted risk for ' },
          { type: 'text', text: ruleLabel, marks: [{ type: 'strong' }] },
          { type: 'text', text: ` expired on ${w.expiresOn}. The violation is open again and the ship gate is closed. ` },
          { type: 'mention', attrs: { id: w.ownerAccountId } },
          { type: 'text', text: ', you owned this waiver: fix the issue or renew the waiver in the Tripwire panel.' },
        ],
      },
      {
        type: 'paragraph',
        content: [{ type: 'text', text: `Original reason: ${w.reason}`, marks: [{ type: 'em' }] }],
      },
    ],
  };
}
