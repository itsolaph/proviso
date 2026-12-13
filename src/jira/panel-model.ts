/**
 * Issue panel view model (pure): combines stored violations, rules, the last check and related context.
 */
import { gateMessage, computeProperty, Violation } from '../check/violations';
import { daysUntilExpiry, Waiver } from '../check/waivers';
import { pageVersionUrl } from '../confluence/client';
import type { RelatedContext } from '../graph/types';
import type { Rule } from '../rules/schema';
import type { IssueCheck } from '../storage/repo';
import type { PanelData, PanelViolation, SourceRef } from '../shared/types';

export interface PanelInput {
  issueId: string;
  issueKey: string;
  violations: Violation[];
  rules: Map<string, Rule>;
  check: IssueCheck | null;
  waivers: Waiver[];
  currentRulesVersion: number;
  confirmedRules: number;
  siteUrl: string;
  /** Page ids the current user can view (quotes from other pages are withheld). */
  visiblePages: Set<string>;
  context: RelatedContext | null;
  canAct: boolean;
  currentUserId?: string;
  twoPartyWaivers?: boolean;
  now?: Date;
}

const ORDER: Record<string, number> = { open: 0, fix_claimed: 1, needs_review: 2, waived: 3 };

function sourceOf(rule: Rule | undefined, pageId: string, siteUrl: string, visible: Set<string>): SourceRef {
  const restricted = !visible.has(pageId);
  return {
    pageId,
    title: restricted ? 'Restricted page' : rule?.pageTitle ?? `Page ${pageId}`,
    version: rule?.pageVersion ?? 0,
    url: restricted || !rule ? null : pageVersionUrl(siteUrl, pageId, rule.pageVersion),
    restricted,
  };
}

export function buildPanel(input: PanelInput): PanelData {
  const { violations, rules, check, siteUrl, visiblePages } = input;
  const now = input.now ?? new Date();
  const owners = new Map((input.context?.sourcePageOwners ?? []).map((o) => [o.pageId, o.accountIds]));
  const waiverById = new Map(input.waivers.map((w) => [w.id, w]));
  const scopeReasons = new Map((check?.results ?? []).map((r) => [r.ruleId, r.scopeReasons]));

  const items: PanelViolation[] = violations
    .filter((v) => v.status !== 'resolved')
    .sort((a, b) => (ORDER[a.status] ?? 9) - (ORDER[b.status] ?? 9) || (a.severity === b.severity ? 0 : a.severity === 'block' ? -1 : 1) || a.ruleKey.localeCompare(b.ruleKey))
    .map((v) => {
      const rule = rules.get(v.ruleId);
      const pageId = rule?.pageId ?? v.ruleId.split(':')[0];
      const source = sourceOf(rule, pageId, siteUrl, visiblePages);
      const w = v.waiverId ? waiverById.get(v.waiverId) : undefined;
      return {
        id: v.id,
        ruleKey: v.ruleKey,
        statement: rule?.statement ?? 'This rule no longer exists.',
        severity: v.severity,
        status: v.status,
        reason: v.reason,
        evidence: v.evidence,
        judgedBy: v.judgedBy,
        note: v.note,
        quote: source.restricted ? null : rule?.quote ?? null,
        quoteVerified: rule?.quoteVerified ?? false,
        source,
        ownerAccountIds: source.restricted ? [] : owners.get(pageId) ?? [],
        waiver:
          w && (w.status === 'active' || w.status === 'pending')
            ? {
                ownerAccountId: w.ownerAccountId,
                createdBy: w.createdBy,
                reason: w.reason,
                expiresOn: w.expiresOn,
                status: w.status,
                daysRemaining: daysUntilExpiry(w.expiresOn, now),
              }
            : null,
        firstSeenAt: v.firstSeenAt,
        scopeReasons: scopeReasons.get(v.ruleId) ?? [],
      };
    });

  const failing = new Set(violations.filter((v) => v.status !== 'resolved').map((v) => v.ruleId));
  const passed = (check?.results ?? [])
    .filter((r) => (r.verdict === 'complies' || r.verdict === 'not_applicable') && !failing.has(r.ruleId))
    .map((r) => rules.get(r.ruleId))
    .filter((r): r is Rule => !!r && r.status === 'confirmed')
    .map((r) => ({ ruleKey: r.key, statement: r.statement, severity: r.severity, source: sourceOf(r, r.pageId, siteUrl, visiblePages) }));

  const property = computeProperty(violations, rules, check?.checkedAt ?? '', input.currentRulesVersion);
  const ctx = input.context;
  return {
    issueId: input.issueId,
    issueKey: input.issueKey,
    state: check ? check.state : 'never',
    checkedAt: check?.checkedAt ?? null,
    requestedAt: check?.requestedAt ?? null,
    error: check?.error ?? null,
    stale: !!check?.checkedAt && check.rulesVersion < input.currentRulesVersion,
    gateMessage: gateMessage(property),
    counts: { open: property.open, warn: property.warn, review: property.review, waived: property.waived, passed: passed.length },
    items,
    passed,
    context: ctx
      ? {
          backend: ctx.backend,
          linkedPages: ctx.linkedPages,
          linkedIssues: ctx.linkedIssues,
          pullRequests: ctx.pullRequests,
          pullRequestCount: ctx.pullRequestCount,
          notes: ctx.notes,
        }
      : null,
    canAct: input.canAct,
    confirmedRules: input.confirmedRules,
    currentUserId: input.currentUserId ?? '',
    twoPartyWaivers: input.twoPartyWaivers ?? true,
  };
}
