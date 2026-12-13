/**
 * Jira issue panel (also rendered in the issue context badge): violations with the quoted decision record,
 * the ship-gate status and the actions Re-check, Mark fixed and Accept risk.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import ForgeReconciler, {
  Box,
  Button,
  ButtonGroup,
  DatePicker,
  Em,
  EmptyState,
  ErrorMessage,
  Heading,
  HelperMessage,
  Inline,
  Label,
  Link,
  Lozenge,
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
  ModalTitle,
  ModalTransition,
  RequiredAsterisk,
  SectionMessage,
  Spinner,
  Stack,
  Tag,
  TagGroup,
  Text,
  TextArea,
  User,
  UserPicker,
} from '@forge/react';
import { events } from '@forge/bridge';
import type { PanelData, PanelViolation } from '../shared/types';
import {
  CallError,
  KeyValue,
  Quote,
  SeverityLozenge,
  StatusLozenge,
  blockingCardStyle,
  call,
  cardStyle,
  isoDay,
  shieldClosedStyle,
  shieldNeutralStyle,
  shieldOpenStyle,
  subtleBox,
  timeAgo,
} from './shared';

const POLL_MS = 2500;
const POLL_LIMIT_MS = 90_000;

function GateHeader({ data, busy, onRecheck }: { data: PanelData; busy: boolean; onRecheck: () => void }) {
  const checking = busy || data.state === 'queued';
  const neverChecked = data.state === 'never' && !data.items.length;
  const closed = data.counts.open > 0;
  const clear = !neverChecked && !closed && data.counts.warn === 0 && data.counts.review === 0 && data.counts.waived === 0;
  const boxStyle = neverChecked ? shieldNeutralStyle : closed ? shieldClosedStyle : shieldOpenStyle;

  let status: React.ReactNode;
  if (neverChecked) status = <Lozenge>Not checked yet</Lozenge>;
  else if (closed) status = <Lozenge appearance="removed" isBold>{`Ship gate closed · ${data.counts.open} blocking`}</Lozenge>;
  else if (clear) status = <Lozenge appearance="success" isBold>{`Ship ready · ${data.counts.passed} rule${data.counts.passed === 1 ? '' : 's'} clear`}</Lozenge>;
  else status = <Lozenge appearance="success" isBold>Ship gate open</Lozenge>;

  return (
    <Box xcss={boxStyle}>
      <Stack space="space.075">
        <Inline spread="space-between" alignBlock="center" shouldWrap>
          <Inline space="space.100" alignBlock="center" shouldWrap>
            {status}
            {data.counts.warn > 0 && <Lozenge appearance="moved">{`${data.counts.warn} warning${data.counts.warn === 1 ? '' : 's'}`}</Lozenge>}
            {data.counts.review > 0 && <Lozenge appearance="new">{`${data.counts.review} to review`}</Lozenge>}
            {data.counts.waived > 0 && <Lozenge>{`${data.counts.waived} waived`}</Lozenge>}
            {data.counts.passed > 0 && !clear && <Lozenge appearance="success">{`${data.counts.passed} passed`}</Lozenge>}
          </Inline>
          <Inline space="space.100" alignBlock="center">
            {checking ? (
              <Inline space="space.050" alignBlock="center">
                <Spinner size="small" label="Checking" />
                <Text size="small" color="color.text.subtle">Checking…</Text>
              </Inline>
            ) : (
              <Text size="small" color="color.text.subtlest">{`Checked ${timeAgo(data.checkedAt)}`}</Text>
            )}
            <Button appearance="subtle" spacing="compact" onClick={onRecheck} isDisabled={checking}>
              Re-check
            </Button>
          </Inline>
        </Inline>
        <Text size="small" color="color.text.subtle">
          {neverChecked
            ? 'Click Re-check to evaluate this work item against confirmed Confluence decision records.'
            : closed
              ? `Transition to Done is blocked until resolved or waived${data.twoPartyWaivers ? ' (two-party sign-off required, max 30 days)' : ''}.`
              : `${data.confirmedRules} confirmed decision rule${data.confirmedRules === 1 ? '' : 's'} active on this site.`}
        </Text>
      </Stack>
    </Box>
  );
}

function expiryLabel(expiresOn: string, daysRemaining: number): string {
  if (daysRemaining < 0) return `expired on ${expiresOn}`;
  if (daysRemaining === 0) return `expires today (${expiresOn})`;
  if (daysRemaining === 1) return `expires tomorrow (${expiresOn})`;
  return `expires ${expiresOn} (${daysRemaining} days left)`;
}

function ViolationCard({
  v,
  canAct,
  currentUserId,
  twoPartyWaivers,
  onMarkFixed,
  onAcceptRisk,
  onApproveWaiver,
  onDeclineWaiver,
  onRevoke,
  busy,
}: {
  v: PanelViolation;
  canAct: boolean;
  currentUserId: string;
  twoPartyWaivers: boolean;
  onMarkFixed: (v: PanelViolation) => void;
  onAcceptRisk: (v: PanelViolation) => void;
  onApproveWaiver: (v: PanelViolation) => void;
  onDeclineWaiver: (v: PanelViolation) => void;
  onRevoke: (v: PanelViolation) => void;
  busy: boolean;
}) {
  const blocking = v.severity === 'block' && (v.status === 'open' || v.status === 'fix_claimed');
  const pending = v.waiver?.status === 'pending' ? v.waiver : null;
  const activeWaiver = v.waiver?.status === 'active' ? v.waiver : null;
  const canApprove = !!pending && canAct && currentUserId === pending.ownerAccountId && currentUserId !== pending.createdBy;
  const isRequester = !!pending && currentUserId === pending.createdBy;
  return (
    <Box xcss={blocking ? blockingCardStyle : cardStyle}>
      <Stack space="space.100">
        <Inline space="space.100" alignBlock="center" shouldWrap>
          <SeverityLozenge severity={v.severity} />
          <StatusLozenge status={v.status} />
          <Text weight="bold">{v.ruleKey}</Text>
        </Inline>
        <Text weight="semibold">{v.statement}</Text>
        <KeyValue label="Why">
          <Text>{v.reason}</Text>
        </KeyValue>
        {v.evidence && (
          <KeyValue label="In this issue">
            <Text>
              <Em>{`“${v.evidence}”`}</Em>
            </Text>
          </KeyValue>
        )}
        {v.source.restricted ? (
          <Text size="small" color="color.text.subtlest">The source page is restricted; ask its owner for details.</Text>
        ) : (
          <Stack space="space.050">
            {v.quote && <Quote>{v.quote}</Quote>}
            <Inline space="space.100" alignBlock="center" shouldWrap>
              {v.source.url ? (
                <Link href={v.source.url} openNewTab>{`${v.source.title} (v${v.source.version})`}</Link>
              ) : (
                <Text>{v.source.title}</Text>
              )}
              {!v.quoteVerified && <Lozenge appearance="moved">Quote not verified</Lozenge>}
              {v.ownerAccountIds.length > 0 && (
                <Inline space="space.050" alignBlock="center">
                  <Text size="small" color="color.text.subtle">Owner</Text>
                  <User accountId={v.ownerAccountIds[0]} />
                </Inline>
              )}
            </Inline>
          </Stack>
        )}
        {v.scopeReasons.length > 0 && (
          <TagGroup>
            {v.scopeReasons.map((r) => (
              <Tag key={r} text={r} />
            ))}
          </TagGroup>
        )}
        {activeWaiver && (
          <Box xcss={subtleBox}>
            <Stack space="space.050">
              <Inline space="space.050" alignBlock="center" shouldWrap>
                <Lozenge appearance="success">Waiver active</Lozenge>
                {activeWaiver.createdBy && activeWaiver.createdBy !== activeWaiver.ownerAccountId ? (
                  <>
                    <Text>Requested by</Text>
                    <User accountId={activeWaiver.createdBy} />
                    <Text>· Approved by</Text>
                    <User accountId={activeWaiver.ownerAccountId} />
                  </>
                ) : (
                  <>
                    <Text>Risk accepted by</Text>
                    <User accountId={activeWaiver.ownerAccountId} />
                  </>
                )}
                <Text>{`· ${expiryLabel(activeWaiver.expiresOn, activeWaiver.daysRemaining)}`}</Text>
              </Inline>
              <Text size="small">{activeWaiver.reason}</Text>
            </Stack>
          </Box>
        )}
        {pending && (
          <Box xcss={subtleBox}>
            <Stack space="space.075">
              <Inline space="space.050" alignBlock="center" shouldWrap>
                <Lozenge appearance="moved">Pending second approval</Lozenge>
                <Text>Requested by</Text>
                <User accountId={pending.createdBy} />
                <Text>· Waiting for</Text>
                <User accountId={pending.ownerAccountId} />
                <Text>{`· ${expiryLabel(pending.expiresOn, pending.daysRemaining)}`}</Text>
              </Inline>
              <Text size="small">{pending.reason}</Text>
              <Text size="small" color="color.text.subtle">
                The ship gate stays closed until the designated risk owner approves this waiver.
              </Text>
            </Stack>
          </Box>
        )}
        {v.note && !v.waiver && <Text size="small" color="color.text.subtle">{v.note}</Text>}
        <Inline spread="space-between" alignBlock="center">
          <Text size="small" color="color.text.subtlest">
            {`${v.judgedBy === 'llm' ? 'Judged by Forge LLM' : v.judgedBy === 'signals' ? 'Matched rule signals' : 'Needs a human'} · first seen ${timeAgo(v.firstSeenAt)}`}
          </Text>
          {canAct && (
            <ButtonGroup label="Violation actions">
              {(v.status === 'open' || v.status === 'needs_review') && (
                <Button spacing="compact" onClick={() => onMarkFixed(v)} isDisabled={busy}>
                  Mark fixed
                </Button>
              )}
              {canApprove && (
                <Button spacing="compact" appearance="warning" onClick={() => onApproveWaiver(v)} isDisabled={busy}>
                  Approve waiver
                </Button>
              )}
              {(canApprove || isRequester) && (
                <Button spacing="compact" appearance="subtle" onClick={() => onDeclineWaiver(v)} isDisabled={busy}>
                  {isRequester ? 'Cancel request' : 'Decline'}
                </Button>
              )}
              {v.status !== 'waived' && !pending && (
                <Button spacing="compact" appearance="warning" onClick={() => onAcceptRisk(v)} isDisabled={busy}>
                  {v.severity === 'block' && twoPartyWaivers ? 'Request waiver' : 'Accept risk'}
                </Button>
              )}
              {v.status === 'waived' && (
                <Button spacing="compact" appearance="subtle" onClick={() => onRevoke(v)} isDisabled={busy}>
                  Revoke waiver
                </Button>
              )}
            </ButtonGroup>
          )}
        </Inline>
      </Stack>
    </Box>
  );
}

function WaiverModal({
  v,
  twoPartyWaivers,
  onClose,
  onSaved,
}: {
  v: PanelViolation;
  twoPartyWaivers: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const isBlocking = v.severity === 'block';
  const needsSecondApprover = isBlocking && twoPartyWaivers;
  const maxDays = isBlocking ? 30 : 180;
  const [owner, setOwner] = useState<string>('');
  const [reason, setReason] = useState('');
  const [expiresOn, setExpiresOn] = useState(isoDay(14));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    const local: Record<string, string> = {};
    if (!owner) local.owner = 'Choose an owner for this risk.';
    if (reason.trim().length < 10) local.reason = 'Explain why the risk is acceptable (at least 10 characters).';
    if (!expiresOn) local.expiresOn = 'Pick an expiry date.';
    setErrors(local);
    if (Object.keys(local).length) return;
    setSaving(true);
    setError(null);
    try {
      await call('acceptRisk', { violationId: v.id, ownerAccountId: owner, reason, expiresOn });
      onSaved();
    } catch (e) {
      if (e instanceof CallError && e.fieldErrors) setErrors(e.fieldErrors);
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal onClose={onClose} width="medium">
      <ModalHeader>
        <ModalTitle appearance="warning">
          {needsSecondApprover ? `Request blocking waiver for ${v.ruleKey}` : `Accept risk for ${v.ruleKey}`}
        </ModalTitle>
      </ModalHeader>
      <ModalBody>
        <Stack space="space.200">
          <Text>{v.statement}</Text>
          {needsSecondApprover ? (
            <SectionMessage appearance="information" title="Two-party sign-off enabled">
              <Text>
                Blocking rules cannot be self-waived. Choose a different risk owner (such as the rule owner or tech lead).
                The ship gate stays closed until they approve in this panel. For single-user test sandboxes, you can switch
                this off in Jira settings &gt; Apps &gt; Proviso &gt; Settings.
              </Text>
            </SectionMessage>
          ) : (
            <Text size="small" color="color.text.subtle">
              The violation stops blocking the ship gate until the expiry date. When it expires, Proviso reopens it and
              comments on the issue, mentioning the owner.
            </Text>
          )}
          {error && <SectionMessage appearance="error">{error}</SectionMessage>}
          <Stack space="space.050">
            <UserPicker
              label={needsSecondApprover ? 'Risk owner (approver)' : 'Risk owner'}
              name="owner"
              isRequired
              placeholder={needsSecondApprover ? 'Choose a different person to approve this waiver' : 'Who owns this risk?'}
              onChange={(u) => setOwner((u as { id?: string } | null)?.id ?? '')}
            />
            {errors.owner && <ErrorMessage>{errors.owner}</ErrorMessage>}
          </Stack>
          <Stack space="space.050">
            <Label labelFor="waiver-reason">
              Reason
              <RequiredAsterisk />
            </Label>
            <TextArea id="waiver-reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Why is shipping with this violation acceptable, and what is the plan?" />
            {errors.reason ? <ErrorMessage>{errors.reason}</ErrorMessage> : <HelperMessage>Visible to everyone who can see this issue.</HelperMessage>}
          </Stack>
          <Stack space="space.050">
            <Label labelFor="waiver-expiry">
              Expires on
              <RequiredAsterisk />
            </Label>
            <DatePicker id="waiver-expiry" value={expiresOn} minDate={isoDay(0)} maxDate={isoDay(maxDays)} onChange={(d) => setExpiresOn(d)} />
            {errors.expiresOn ? (
              <ErrorMessage>{errors.expiresOn}</ErrorMessage>
            ) : (
              <HelperMessage>{isBlocking ? `At most ${maxDays} days for blocking rules.` : `At most ${maxDays} days.`}</HelperMessage>
            )}
          </Stack>
        </Stack>
      </ModalBody>
      <ModalFooter>
        <Button appearance="subtle" onClick={onClose}>
          Cancel
        </Button>
        <Button appearance="warning" onClick={submit} isDisabled={saving}>
          {saving ? 'Saving…' : needsSecondApprover ? 'Request approval' : 'Accept risk'}
        </Button>
      </ModalFooter>
    </Modal>
  );
}

function RelatedContext({ data }: { data: PanelData }) {
  const ctx = data.context;
  if (!ctx) return null;
  const hasAny = ctx.linkedPages.length || ctx.linkedIssues.length || (ctx.pullRequestCount ?? 0) > 0;
  if (!hasAny && !ctx.notes.length) return null;
  return (
    <Stack space="space.075">
      <Inline spread="space-between" alignBlock="center">
        <Heading size="xsmall">Related context</Heading>
        <Lozenge>{ctx.backend === 'teamwork-graph' ? 'Teamwork Graph (Preview)' : 'Local graph (Jira links)'}</Lozenge>
      </Inline>
      {ctx.linkedPages.map((p) => (
        <Text key={p.id}>{`Linked page: ${p.title}`}</Text>
      ))}
      {ctx.linkedIssues.slice(0, 5).map((i) => (
        <Text key={i.key}>{`${i.relation} ${i.key}: ${i.summary}`}</Text>
      ))}
      {ctx.pullRequests?.slice(0, 5).map((pr, n) =>
        pr.url ? (
          <Link key={n} href={pr.url} openNewTab>{`PR: ${pr.title}${pr.status ? ` (${pr.status})` : ''}`}</Link>
        ) : (
          <Text key={n}>{`PR: ${pr.title}`}</Text>
        ),
      )}
      {!ctx.pullRequests && (ctx.pullRequestCount ?? 0) > 0 && <Text>{`${ctx.pullRequestCount} linked pull request(s)`}</Text>}
      {ctx.notes.map((n) => (
        <Text key={n} size="small" color="color.text.subtlest">{n}</Text>
      ))}
    </Stack>
  );
}

function App() {
  const [data, setData] = useState<PanelData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [waiverFor, setWaiverFor] = useState<PanelViolation | null>(null);
  const [showPassed, setShowPassed] = useState(false);
  const pollStarted = useRef<number | null>(null);

  const load = useCallback(async (withContext = false) => {
    try {
      const d = await call<PanelData>('getPanel', { withContext });
      setData((prev) => (withContext || !prev ? d : { ...d, context: prev.context }));
      setError(null);
      return d;
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return null;
    }
  }, []);

  useEffect(() => {
    load(true);
  }, [load]);

  // Poll while a check is queued.
  useEffect(() => {
    if (data?.state !== 'queued') {
      pollStarted.current = null;
      return;
    }
    pollStarted.current ??= Date.now();
    if (Date.now() - pollStarted.current > POLL_LIMIT_MS) return;
    const t = setTimeout(() => load(false), POLL_MS);
    return () => clearTimeout(t);
  }, [data, load]);

  // Re-load after the issue is edited (the product event queues a new check).
  useEffect(() => {
    let sub: { unsubscribe: () => void } | undefined;
    events
      .on('JIRA_ISSUE_CHANGED', () => {
        setTimeout(() => load(false), 1500);
      })
      .then((s) => (sub = s as unknown as { unsubscribe: () => void }))
      .catch(() => undefined);
    return () => sub?.unsubscribe();
  }, [load]);

  const act = async (name: string, payload: Record<string, unknown>) => {
    setBusy(true);
    try {
      await call(name, payload);
      await load(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  if (!data && !error) return <Spinner label="Loading Proviso" />;
  if (!data) return <SectionMessage appearance="error" title="Proviso could not load">{error}</SectionMessage>;

  const active = data.items;
  return (
    <Stack space="space.200">
      <GateHeader data={data} busy={busy} onRecheck={() => act('recheck', {})} />
      {error && <SectionMessage appearance="error">{error}</SectionMessage>}
      {data.gateMessage && (
        <SectionMessage appearance="error" title="Transition to Done is blocked">
          <Text>{data.gateMessage}</Text>
        </SectionMessage>
      )}
      {data.stale && (
        <SectionMessage appearance="warning">
          <Text>Rules changed since this issue was last checked. A re-check is on its way; you can also click Re-check.</Text>
        </SectionMessage>
      )}
      {data.state === 'error' && data.error && (
        <SectionMessage appearance="warning" title="The last check failed">
          <Text>{data.error}</Text>
        </SectionMessage>
      )}
      {data.confirmedRules === 0 ? (
        <EmptyState
          header="No rules are enforced yet"
          description="Label a Confluence decision record with adr, spec or postmortem, confirm its rules in the page’s Proviso byline, or create the sample workspace from Jira settings > Apps > Proviso."
        />
      ) : active.length === 0 && data.state !== 'never' ? (
        <SectionMessage appearance="success" title="No violations">
          <Text>{`This work item respects all ${data.counts.passed} rule${data.counts.passed === 1 ? '' : 's'} in scope.`}</Text>
        </SectionMessage>
      ) : null}
      {active.map((v) => (
        <ViolationCard
          key={v.id}
          v={v}
          canAct={data.canAct}
          currentUserId={data.currentUserId}
          twoPartyWaivers={data.twoPartyWaivers}
          busy={busy}
          onMarkFixed={(x) => act('markFixed', { violationId: x.id })}
          onAcceptRisk={(x) => setWaiverFor(x)}
          onApproveWaiver={(x) => act('approveWaiver', { violationId: x.id })}
          onDeclineWaiver={(x) => act('declineWaiver', { violationId: x.id })}
          onRevoke={(x) => act('revokeWaiver', { violationId: x.id })}
        />
      ))}
      {data.passed.length > 0 && (
        <Stack space="space.075">
          <Button appearance="subtle" spacing="compact" onClick={() => setShowPassed(!showPassed)}>
            {`${showPassed ? 'Hide' : 'Show'} ${data.passed.length} passing rule${data.passed.length === 1 ? '' : 's'}`}
          </Button>
          {showPassed &&
            data.passed.map((p) => (
              <Inline key={p.ruleKey} space="space.100" alignBlock="center">
                <Lozenge appearance="success">Pass</Lozenge>
                <Text>{`${p.ruleKey} ${p.statement}`}</Text>
              </Inline>
            ))}
        </Stack>
      )}
      <RelatedContext data={data} />
      <ModalTransition>
        {waiverFor && (
          <WaiverModal
            v={waiverFor}
            twoPartyWaivers={data.twoPartyWaivers}
            onClose={() => setWaiverFor(null)}
            onSaved={() => {
              setWaiverFor(null);
              load(false);
            }}
          />
        )}
      </ModalTransition>
    </Stack>
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
