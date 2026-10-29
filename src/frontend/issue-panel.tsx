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
  subtleBox,
  timeAgo,
} from './shared';

const POLL_MS = 2500;
const POLL_LIMIT_MS = 90_000;

function GateHeader({ data, busy, onRecheck }: { data: PanelData; busy: boolean; onRecheck: () => void }) {
  const checking = busy || data.state === 'queued';
  let status: React.ReactNode;
  if (data.state === 'never' && !data.items.length) status = <Lozenge>Not checked yet</Lozenge>;
  else if (data.counts.open > 0) status = <Lozenge appearance="removed" isBold>{`Ship gate closed · ${data.counts.open} blocking`}</Lozenge>;
  else status = <Lozenge appearance="success" isBold>Ship gate open</Lozenge>;
  return (
    <Inline spread="space-between" alignBlock="center">
      <Inline space="space.100" alignBlock="center">
        {status}
        {data.counts.warn > 0 && <Lozenge appearance="moved">{`${data.counts.warn} warning${data.counts.warn === 1 ? '' : 's'}`}</Lozenge>}
        {data.counts.review > 0 && <Lozenge appearance="new">{`${data.counts.review} to review`}</Lozenge>}
        {data.counts.waived > 0 && <Lozenge>{`${data.counts.waived} risk accepted`}</Lozenge>}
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
  );
}

function ViolationCard({
  v,
  canAct,
  onMarkFixed,
  onAcceptRisk,
  onRevoke,
  busy,
}: {
  v: PanelViolation;
  canAct: boolean;
  onMarkFixed: (v: PanelViolation) => void;
  onAcceptRisk: (v: PanelViolation) => void;
  onRevoke: (v: PanelViolation) => void;
  busy: boolean;
}) {
  const blocking = v.severity === 'block' && (v.status === 'open' || v.status === 'fix_claimed');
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
            <Text as="em">{`“${v.evidence}”`}</Text>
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
        {v.waiver && (
          <Box xcss={subtleBox}>
            <Inline space="space.050" alignBlock="center" shouldWrap>
              <Text>Risk accepted by</Text>
              <User accountId={v.waiver.ownerAccountId} />
              <Text>{`until ${v.waiver.expiresOn}: ${v.waiver.reason}`}</Text>
            </Inline>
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
              {v.status !== 'waived' && (
                <Button spacing="compact" appearance="warning" onClick={() => onAcceptRisk(v)} isDisabled={busy}>
                  Accept risk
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

function WaiverModal({ v, onClose, onSaved }: { v: PanelViolation; onClose: () => void; onSaved: () => void }) {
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
        <ModalTitle appearance="warning">{`Accept risk for ${v.ruleKey}`}</ModalTitle>
      </ModalHeader>
      <ModalBody>
        <Stack space="space.200">
          <Text>{v.statement}</Text>
          <Text size="small" color="color.text.subtle">
            The violation stops blocking the ship gate until the expiry date. When it expires, Tripwire reopens it and
            comments on the issue, mentioning the owner.
          </Text>
          {error && <SectionMessage appearance="error">{error}</SectionMessage>}
          <Stack space="space.050">
            <UserPicker label="Risk owner" name="owner" isRequired placeholder="Who owns this risk?" onChange={(u) => setOwner((u as { id?: string } | null)?.id ?? '')} />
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
            <DatePicker id="waiver-expiry" value={expiresOn} minDate={isoDay(0)} maxDate={isoDay(180)} onChange={(d) => setExpiresOn(d)} />
            {errors.expiresOn ? <ErrorMessage>{errors.expiresOn}</ErrorMessage> : <HelperMessage>At most 180 days.</HelperMessage>}
          </Stack>
        </Stack>
      </ModalBody>
      <ModalFooter>
        <Button appearance="subtle" onClick={onClose}>
          Cancel
        </Button>
        <Button appearance="warning" onClick={submit} isDisabled={saving}>
          {saving ? 'Saving…' : 'Accept risk'}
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
        <Lozenge>{ctx.backend === 'teamwork-graph' ? 'Teamwork Graph' : 'Jira links'}</Lozenge>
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

  if (!data && !error) return <Spinner label="Loading Tripwire" />;
  if (!data) return <SectionMessage appearance="error" title="Tripwire could not load">{error}</SectionMessage>;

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
          description="Label a Confluence decision record with adr, spec or postmortem, confirm its rules in the page’s Tripwire byline, or create the sample workspace from Jira settings > Apps > Tripwire."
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
          busy={busy}
          onMarkFixed={(x) => act('markFixed', { violationId: x.id })}
          onAcceptRisk={(x) => setWaiverFor(x)}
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
