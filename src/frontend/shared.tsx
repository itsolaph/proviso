/**
 * Shared UI Kit helpers for Proviso frontends.
 */
import React from 'react';
import { Box, Em, Inline, Lozenge, Text, xcss } from '@forge/react';
import { invoke } from '@forge/bridge';
import type { Severity, ViolationStatus, RuleStatus } from '../shared/types';

export class CallError extends Error {
  constructor(
    message: string,
    readonly fieldErrors?: Record<string, string>,
  ) {
    super(message);
  }
}

type Envelope<T> = { ok: true; data: T } | { ok: false; error: string; fieldErrors?: Record<string, string> };

/** Call a resolver and unwrap the { ok, data | error } envelope. */
export async function call<T>(name: string, payload: Record<string, unknown> = {}): Promise<T> {
  const raw = (await invoke(name, payload)) as Envelope<T> | { body: Envelope<T> };
  const env = raw && typeof raw === 'object' && 'body' in raw ? raw.body : (raw as Envelope<T>);
  if (!env) throw new CallError('No response from Proviso.');
  if (!env.ok) throw new CallError(env.error, env.fieldErrors);
  return env.data;
}

export function timeAgo(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return 'never';
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (s < 45) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  return `${d} day${d === 1 ? '' : 's'} ago`;
}

export function SeverityLozenge({ severity }: { severity: Severity }) {
  return severity === 'block' ? <Lozenge appearance="removed" isBold>Blocking</Lozenge> : <Lozenge appearance="moved">Warning</Lozenge>;
}

const STATUS_LABEL: Record<ViolationStatus, [string, 'removed' | 'moved' | 'new' | 'inprogress' | 'default' | 'success']> = {
  open: ['Open', 'removed'],
  fix_claimed: ['Fix pending re-check', 'inprogress'],
  needs_review: ['Needs review', 'new'],
  waived: ['Risk accepted', 'default'],
  resolved: ['Resolved', 'success'],
};

export function StatusLozenge({ status }: { status: ViolationStatus }) {
  const [label, appearance] = STATUS_LABEL[status];
  return <Lozenge appearance={appearance}>{label}</Lozenge>;
}

const RULE_STATUS: Record<RuleStatus, [string, 'success' | 'new' | 'removed' | 'default']> = {
  confirmed: ['Enforced', 'success'],
  proposed: ['Proposed', 'new'],
  rejected: ['Rejected', 'removed'],
  retired: ['Removed from page', 'default'],
};

export function RuleStatusLozenge({ status }: { status: RuleStatus }) {
  const [label, appearance] = RULE_STATUS[status];
  return <Lozenge appearance={appearance}>{label}</Lozenge>;
}

export const cardStyle = xcss({
  borderColor: 'color.border',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'radius.medium',
  padding: 'space.150',
  backgroundColor: 'elevation.surface',
});

export const blockingCardStyle = xcss({
  borderColor: 'color.border.danger',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'radius.medium',
  padding: 'space.150',
  backgroundColor: 'elevation.surface',
});

export const quoteStyle = xcss({
  borderLeftColor: 'color.border.bold',
  borderLeftStyle: 'solid',
  borderLeftWidth: 'border.width.selected',
  paddingInlineStart: 'space.150',
  paddingBlock: 'space.050',
  backgroundColor: 'color.background.neutral.subtle',
});

export const subtleBox = xcss({
  backgroundColor: 'color.background.neutral',
  borderRadius: 'radius.medium',
  padding: 'space.100',
});

export const shieldClosedStyle = xcss({
  borderColor: 'color.border.danger',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'radius.medium',
  padding: 'space.150',
  backgroundColor: 'color.background.danger',
});

export const shieldOpenStyle = xcss({
  borderColor: 'color.border.success',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'radius.medium',
  padding: 'space.150',
  backgroundColor: 'color.background.success',
});

export const shieldNeutralStyle = xcss({
  borderColor: 'color.border',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'radius.medium',
  padding: 'space.150',
  backgroundColor: 'color.background.neutral.subtle',
});

export function Quote({ children }: { children: string }) {
  return (
    <Box xcss={quoteStyle}>
      <Text>
        <Em>{`“${children}”`}</Em>
      </Text>
    </Box>
  );
}

export function KeyValue({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <Inline space="space.100" alignBlock="start">
      <Text weight="semibold" color="color.text.subtle">
        {label}
      </Text>
      {children}
    </Inline>
  );
}

/** YYYY-MM-DD for today + n days (UTC), for date picker defaults. */
export function isoDay(addDays = 0): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + addDays);
  return d.toISOString().slice(0, 10);
}
