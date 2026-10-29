/**
 * Confluence byline dialog: the rules Tripwire extracted from this page, with confirm / edit / reject,
 * and a diff when a page edit changed a confirmed rule.
 */
import React, { useCallback, useEffect, useState } from 'react';
import ForgeReconciler, {
  Box,
  Button,
  ButtonGroup,
  EmptyState,
  Heading,
  HelperMessage,
  Inline,
  Label,
  Lozenge,
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
  ModalTitle,
  ModalTransition,
  SectionMessage,
  Select,
  Spinner,
  Stack,
  Tag,
  TagGroup,
  Text,
  TextArea,
  Textfield,
} from '@forge/react';
import type { PageData, PageRuleView } from '../shared/types';
import { Quote, RuleStatusLozenge, SeverityLozenge, call, cardStyle, subtleBox, timeAgo } from './shared';

const splitList = (s: string) =>
  s
    .split(/[,;\n]/)
    .map((x) => x.trim())
    .filter(Boolean);

function Diff({ rule }: { rule: PageRuleView }) {
  if (!rule.diff.length) return null;
  return (
    <Box xcss={subtleBox}>
      <Stack space="space.075">
        <Text weight="semibold">{`Changed since the confirmed version (page v${rule.previousVersion} → v${rule.pageVersion})`}</Text>
        {rule.diff.map((d) => (
          <Stack key={d.field} space="space.025">
            <Text size="small" weight="semibold">{d.field}</Text>
            <Text size="small" as="strike">{d.before || '(empty)'}</Text>
            <Text size="small">{d.after || '(empty)'}</Text>
          </Stack>
        ))}
      </Stack>
    </Box>
  );
}

function Scope({ rule }: { rule: PageRuleView }) {
  const tags = [
    ...rule.components.map((c) => `component: ${c}`),
    ...rule.labels.map((l) => `label: ${l}`),
    ...rule.keywords.map((k) => `keyword: ${k}`),
  ];
  return tags.length ? (
    <TagGroup>
      {tags.map((t) => (
        <Tag key={t} text={t} />
      ))}
    </TagGroup>
  ) : (
    <Text size="small" color="color.text.subtle">Applies to all work items</Text>
  );
}

function RuleCard({
  rule,
  canReview,
  busy,
  onAction,
  onEdit,
}: {
  rule: PageRuleView;
  canReview: boolean;
  busy: boolean;
  onAction: (rule: PageRuleView, action: 'confirm' | 'reject' | 'reopen') => void;
  onEdit: (rule: PageRuleView) => void;
}) {
  return (
    <Box xcss={cardStyle}>
      <Stack space="space.100">
        <Inline spread="space-between" alignBlock="center">
          <Inline space="space.100" alignBlock="center">
            <Text weight="bold">{rule.key}</Text>
            <SeverityLozenge severity={rule.severity} />
            <RuleStatusLozenge status={rule.status} />
            {rule.openViolations > 0 && <Lozenge appearance="removed">{`${rule.openViolations} open violation${rule.openViolations === 1 ? '' : 's'}`}</Lozenge>}
          </Inline>
          <Text size="small" color="color.text.subtlest">
            {rule.extractedBy === 'llm' ? 'Extracted by Forge LLM' : rule.extractedBy === 'table' ? 'From the constraints table' : 'From the constraints list'}
          </Text>
        </Inline>
        <Text weight="semibold">{rule.statement}</Text>
        <Quote>{rule.quote}</Quote>
        {!rule.quoteVerified && <Text size="small" color="color.text.warning">The quote could not be found verbatim in the page. Check it before confirming.</Text>}
        <Scope rule={rule} />
        {(rule.signals.length > 0 || rule.requires.length > 0) && (
          <Stack space="space.025">
            {rule.signals.length > 0 && <Text size="small" color="color.text.subtle">{`Violation signals: ${rule.signals.join('; ')}`}</Text>}
            {rule.requires.length > 0 && <Text size="small" color="color.text.subtle">{`Compliant when it mentions: ${rule.requires.join('; ')}`}</Text>}
          </Stack>
        )}
        <Diff rule={rule} />
        {canReview && rule.status !== 'retired' && (
          <ButtonGroup label="Review">
            {rule.status !== 'confirmed' && (
              <Button appearance="primary" spacing="compact" onClick={() => onAction(rule, 'confirm')} isDisabled={busy}>
                {rule.diff.length ? 'Confirm change' : 'Confirm'}
              </Button>
            )}
            <Button spacing="compact" onClick={() => onEdit(rule)} isDisabled={busy}>
              Edit
            </Button>
            {rule.status !== 'rejected' ? (
              <Button appearance="subtle" spacing="compact" onClick={() => onAction(rule, 'reject')} isDisabled={busy}>
                Reject
              </Button>
            ) : (
              <Button appearance="subtle" spacing="compact" onClick={() => onAction(rule, 'reopen')} isDisabled={busy}>
                Reopen
              </Button>
            )}
          </ButtonGroup>
        )}
      </Stack>
    </Box>
  );
}

function EditModal({ rule, onClose, onSaved }: { rule: PageRuleView; onClose: () => void; onSaved: () => void }) {
  const [statement, setStatement] = useState(rule.statement);
  const [severity, setSeverity] = useState<string>(rule.severity);
  const [components, setComponents] = useState(rule.components.join(', '));
  const [labels, setLabels] = useState(rule.labels.join(', '));
  const [keywords, setKeywords] = useState(rule.keywords.join(', '));
  const [signals, setSignals] = useState(rule.signals.join('; '));
  const [requires, setRequires] = useState(rule.requires.join('; '));
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const severities = [
    { label: 'Blocking (closes the ship gate)', value: 'block' },
    { label: 'Warning (shown, does not block)', value: 'warn' },
  ];

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      await call('reviewRule', {
        ruleId: rule.id,
        action: 'edit',
        edits: {
          statement,
          severity,
          components: splitList(components),
          labels: splitList(labels),
          keywords: splitList(keywords),
          signals: signals.split(/[;\n]/).map((s) => s.trim()).filter(Boolean),
          requires: requires.split(/[;\n]/).map((s) => s.trim()).filter(Boolean),
        },
      });
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal onClose={onClose} width="large">
      <ModalHeader>
        <ModalTitle>{`Edit ${rule.key}`}</ModalTitle>
      </ModalHeader>
      <ModalBody>
        <Stack space="space.150">
          {error && <SectionMessage appearance="error">{error}</SectionMessage>}
          <Stack space="space.050">
            <Label labelFor="rule-statement">Rule</Label>
            <TextArea id="rule-statement" value={statement} onChange={(e) => setStatement(e.target.value)} />
          </Stack>
          <Stack space="space.050">
            <Label labelFor="rule-severity">Severity</Label>
            <Select
              inputId="rule-severity"
              options={severities}
              value={severities.find((s) => s.value === severity)}
              onChange={(o: { value?: string } | null) => setSeverity(o?.value ?? 'warn')}
            />
          </Stack>
          <Inline space="space.150" grow="fill">
            <Stack space="space.050" grow="fill">
              <Label labelFor="rule-components">Components</Label>
              <Textfield id="rule-components" value={components} onChange={(e) => setComponents(e.target.value)} />
            </Stack>
            <Stack space="space.050" grow="fill">
              <Label labelFor="rule-labels">Labels</Label>
              <Textfield id="rule-labels" value={labels} onChange={(e) => setLabels(e.target.value)} />
            </Stack>
          </Inline>
          <Stack space="space.050">
            <Label labelFor="rule-keywords">Keywords / services</Label>
            <Textfield id="rule-keywords" value={keywords} onChange={(e) => setKeywords(e.target.value)} />
            <HelperMessage>Comma separated. A work item is in scope if it has one of the components or labels, or mentions a keyword.</HelperMessage>
          </Stack>
          <Stack space="space.050">
            <Label labelFor="rule-signals">Violation signals</Label>
            <Textfield id="rule-signals" value={signals} onChange={(e) => setSignals(e.target.value)} />
            <HelperMessage>{'Semicolon separated. "log* card|pan" = a word starting with "log" near "card" or "pan". Used when the LLM is off or unavailable.'}</HelperMessage>
          </Stack>
          <Stack space="space.050">
            <Label labelFor="rule-requires">Compliant when it mentions</Label>
            <Textfield id="rule-requires" value={requires} onChange={(e) => setRequires(e.target.value)} />
            <HelperMessage>Optional. In-scope work items that mention none of these violate the rule (for example "flag*|toggle*").</HelperMessage>
          </Stack>
        </Stack>
      </ModalBody>
      <ModalFooter>
        <Button appearance="subtle" onClick={onClose}>
          Cancel
        </Button>
        <Button appearance="primary" onClick={save} isDisabled={saving}>
          {saving ? 'Saving…' : 'Save and enforce'}
        </Button>
      </ModalFooter>
    </Modal>
  );
}

function App() {
  const [data, setData] = useState<PageData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<PageRuleView | null>(null);
  const [waitingFor, setWaitingFor] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const d = await call<PageData>('getPageRules');
      setData(d);
      setError(null);
      return d;
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return null;
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  // After "Extract now", poll until the extraction timestamp changes.
  useEffect(() => {
    if (waitingFor === null) return;
    let tries = 0;
    const t = setInterval(async () => {
      tries++;
      const d = await load();
      if ((d?.extraction?.extractedAt ?? '') !== waitingFor || tries > 30) {
        setWaitingFor(null);
        clearInterval(t);
      }
    }, 2500);
    return () => clearInterval(t);
  }, [waitingFor, load]);

  const review = async (rule: PageRuleView, action: 'confirm' | 'reject' | 'reopen') => {
    setBusy(true);
    try {
      await call('reviewRule', { ruleId: rule.id, action });
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const extract = async () => {
    setBusy(true);
    try {
      await call('extractPage');
      setWaitingFor(data?.extraction?.extractedAt ?? '');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  if (!data && !error) return <Spinner label="Loading rules" />;
  if (!data) return <SectionMessage appearance="error" title="Tripwire could not load">{error}</SectionMessage>;

  const proposed = data.rules.filter((r) => r.status === 'proposed');
  const live = data.rules.filter((r) => r.status === 'confirmed');
  const other = data.rules.filter((r) => r.status === 'rejected' || r.status === 'retired');
  const ex = data.extraction;

  return (
    <Stack space="space.200">
      <Inline spread="space-between" alignBlock="center">
        <Stack space="space.025">
          <Heading size="small">Tripwire rules</Heading>
          <Text size="small" color="color.text.subtle">
            {ex
              ? `Extracted from v${ex.version} ${timeAgo(ex.extractedAt)} · ${live.length} enforced · ${proposed.length} to review`
              : 'Not extracted yet'}
          </Text>
        </Stack>
        {data.canReview && data.isSource && (
          <Button onClick={extract} isDisabled={busy || waitingFor !== null}>
            {waitingFor !== null ? 'Extracting…' : 'Extract now'}
          </Button>
        )}
      </Inline>
      {error && <SectionMessage appearance="error">{error}</SectionMessage>}
      {!data.isSource && (
        <SectionMessage appearance="information" title="This page is not a rule source">
          <Text>{`Add one of these labels to turn its constraints into Tripwire rules: ${data.sourceLabels.join(', ')}. Tripwire reads a "Constraints" (or "Rules") table or list, and can use Forge LLM for prose.`}</Text>
        </SectionMessage>
      )}
      {ex?.status === 'error' && (
        <SectionMessage appearance="warning" title="The last extraction failed">
          <Text>{`${ex.error ?? 'Unknown error'}. Existing rules were kept. Add a Constraints table or try again.`}</Text>
        </SectionMessage>
      )}
      {data.isSource && ex?.status === 'no_rules' && !data.rules.length && (
        <EmptyState header="No rules found" description='Add a "Constraints" heading with a table (ID | Rule | Severity | Scope | Violation signals | Compliant when), or a list of MUST / SHOULD statements.' />
      )}
      {proposed.length > 0 && (
        <Stack space="space.100">
          <Heading size="xsmall">{`To review (${proposed.length})`}</Heading>
          <Text size="small" color="color.text.subtle">Proposed rules are not enforced until someone who can edit this page confirms them.</Text>
          {proposed.map((r) => (
            <RuleCard key={r.id} rule={r} canReview={data.canReview} busy={busy} onAction={review} onEdit={setEditing} />
          ))}
        </Stack>
      )}
      {live.length > 0 && (
        <Stack space="space.100">
          <Heading size="xsmall">{`Enforced on Jira (${live.length})`}</Heading>
          {live.map((r) => (
            <RuleCard key={r.id} rule={r} canReview={data.canReview} busy={busy} onAction={review} onEdit={setEditing} />
          ))}
        </Stack>
      )}
      {other.length > 0 && (
        <Stack space="space.100">
          <Heading size="xsmall">{`Not enforced (${other.length})`}</Heading>
          {other.map((r) => (
            <RuleCard key={r.id} rule={r} canReview={data.canReview} busy={busy} onAction={review} onEdit={setEditing} />
          ))}
        </Stack>
      )}
      <ModalTransition>
        {editing && (
          <EditModal
            rule={editing}
            onClose={() => setEditing(null)}
            onSaved={() => {
              setEditing(null);
              load();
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
