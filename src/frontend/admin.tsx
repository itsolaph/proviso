/**
 * Jira admin page: one-click sample workspace, ship-gate setup, rules overview, activity and settings.
 */
import React, { useCallback, useEffect, useState } from 'react';
import ForgeReconciler, {
  Box,
  Button,
  CodeBlock,
  DynamicTable,
  Heading,
  HelperMessage,
  Inline,
  Label,
  Link,
  List,
  ListItem,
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
  Tab,
  TabList,
  TabPanel,
  Tabs,
  Text,
  Textfield,
  Toggle,
} from '@forge/react';
import type { AdminData, SeedStepView } from '../shared/types';
import { RuleStatusLozenge, SeverityLozenge, StatusLozenge, call, cardStyle, timeAgo } from './shared';

type SeedView = AdminData['seed'];

function Stat({ label, value, tone }: { label: string; value: number; tone?: 'danger' | 'success' }) {
  return (
    <Box xcss={cardStyle}>
      <Stack space="space.025">
        <Heading size="large" as="div">{String(value)}</Heading>
        <Text size="small" color={tone === 'danger' ? 'color.text.danger' : tone === 'success' ? 'color.text.success' : 'color.text.subtle'}>
          {label}
        </Text>
      </Stack>
    </Box>
  );
}

function StepRow({ step, onRetry, busy }: { step: SeedStepView; onRetry: (id: string) => void; busy: boolean }) {
  const lozenge =
    step.state === 'done' ? (
      <Lozenge appearance="success">Done</Lozenge>
    ) : step.state === 'error' ? (
      <Lozenge appearance="removed">Failed</Lozenge>
    ) : step.state === 'skipped' ? (
      <Lozenge>Skipped</Lozenge>
    ) : (
      <Lozenge appearance="default">Pending</Lozenge>
    );
  return (
    <Inline space="space.150" alignBlock="center" spread="space-between">
      <Inline space="space.150" alignBlock="center">
        {lozenge}
        <Stack space="space.0">
          <Text weight="semibold">{step.label}</Text>
          {step.detail && <Text size="small" color={step.state === 'error' ? 'color.text.danger' : 'color.text.subtle'}>{step.detail}</Text>}
        </Stack>
      </Inline>
      {step.state === 'error' && (
        <Button spacing="compact" onClick={() => onRetry(step.id)} isDisabled={busy}>
          Retry
        </Button>
      )}
    </Inline>
  );
}

function GetStarted({ data, reload }: { data: AdminData; reload: () => Promise<void> }) {
  const [seed, setSeed] = useState<SeedView>(data.seed);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [resetLog, setResetLog] = useState<string[] | null>(null);
  const [projectKey, setProjectKey] = useState(data.seed.projectKey ?? '');
  const [gateMsg, setGateMsg] = useState<string | null>(data.gate.lastResult);

  useEffect(() => setSeed(data.seed), [data.seed]);

  const runAll = async () => {
    setRunning(true);
    setError(null);
    setResetLog(null);
    try {
      let view = seed;
      for (let i = 0; i < 12; i++) {
        view = await call<SeedView>('seedNext');
        setSeed(view);
        const failed = view.steps.find((s) => s.state === 'error' && s.id !== 'gate');
        if (view.complete || failed) break;
      }
      await reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setRunning(false);
    }
  };

  const retry = async (id: string) => {
    setSeed(await call<SeedView>('seedRetry', { step: id }));
    await runAll();
  };

  const reset = async () => {
    setConfirmReset(false);
    setRunning(true);
    try {
      const res = await call<{ log: string[] }>('seedReset');
      setResetLog(res.log);
      await reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setRunning(false);
    }
  };

  const addGate = async () => {
    setGateMsg('Working…');
    try {
      const res = await call<{ ok: boolean; message: string }>('installGate', { projectKey });
      setGateMsg(`${res.ok ? 'Done' : 'Not possible automatically'}: ${res.message}`);
    } catch (e) {
      setGateMsg(e instanceof Error ? e.message : String(e));
    }
  };

  const started = seed.steps.some((s) => s.state !== 'pending');
  const hero = seed.heroIssueKey && data.siteUrl ? `${data.siteUrl}/browse/${seed.heroIssueKey}` : null;

  return (
    <Stack space="space.300">
      <Stack space="space.100">
        <Heading size="medium">Build with context. Ship with confidence.</Heading>
        <Text>
          Proviso reads the constraints in your Confluence decision records (pages labelled adr, spec or postmortem), lets
          the page owners confirm them, and checks every Jira work item against them. A workflow validator closes the
          ship gate while blocking violations are open.
        </Text>
      </Stack>

      <Inline space="space.150" shouldWrap>
        <Stat label="Rules enforced" value={data.stats.rules.confirmed} />
        <Stat label="Rules to review" value={data.stats.rules.proposed} />
        <Stat label="Work items checked" value={data.stats.checked} />
        <Stat label="Blocked by the gate" value={data.stats.blocked} tone={data.stats.blocked ? 'danger' : 'success'} />
        <Stat label="Active risk waivers" value={data.stats.activeWaivers} />
      </Inline>

      <Box xcss={cardStyle}>
        <Stack space="space.200">
          <Inline spread="space-between" alignBlock="center">
            <Stack space="space.025">
              <Heading size="small">Sample workspace</Heading>
              <Text size="small" color="color.text.subtle">
                Creates a Confluence space with 4 decision records and a Jira project with 9 work items, 5 of which break a documented decision. Takes about a minute.
              </Text>
            </Stack>
            <Inline space="space.100">
              {started && (
                <Button appearance="subtle" onClick={() => setConfirmReset(true)} isDisabled={running}>
                  Reset
                </Button>
              )}
              {!seed.complete && (
                <Button appearance="primary" onClick={runAll} isDisabled={running}>
                  {running ? 'Creating…' : started ? 'Continue' : 'Create sample workspace'}
                </Button>
              )}
            </Inline>
          </Inline>
          {running && <Spinner label="Working" />}
          {error && <SectionMessage appearance="error">{error}</SectionMessage>}
          {resetLog && (
            <SectionMessage appearance="information" title="Sample workspace removed">
              <List type="unordered">
                {resetLog.map((l) => (
                  <ListItem key={l}>{l}</ListItem>
                ))}
              </List>
            </SectionMessage>
          )}
          {started && (
            <Stack space="space.100">
              {seed.steps.map((s) => (
                <StepRow key={s.id} step={s} onRetry={retry} busy={running} />
              ))}
            </Stack>
          )}
          {seed.complete && (
            <SectionMessage appearance="success" title="Your sample workspace is ready">
              <Stack space="space.100">
                <Text>{`Open ${seed.heroIssueKey ?? 'the first work item'} and try to move it to Done. The ship gate stops it and the Proviso panel shows the decision record it breaks.`}</Text>
                {hero && (
                  <Link href={hero} openNewTab>
                    {`Open ${seed.heroIssueKey}`}
                  </Link>
                )}
                {data.siteUrl && seed.spaceKey && (
                  <Link href={`${data.siteUrl}/wiki/spaces/${seed.spaceKey}`} openNewTab>
                    Open the decision records in Confluence
                  </Link>
                )}
              </Stack>
            </SectionMessage>
          )}
        </Stack>
      </Box>

      <Box xcss={cardStyle}>
        <Stack space="space.150">
          <Heading size="small">Ship gate</Heading>
          <Text>
            The "Proviso ship gate" workflow validator blocks a transition while the work item has open blocking violations.
            It only reads the proviso issue property, so it is instant and never calls an LLM.
          </Text>
          <Inline space="space.100" alignBlock="end">
            <Stack space="space.050">
              <Label labelFor="gate-project">Project key</Label>
              <Textfield id="gate-project" value={projectKey} onChange={(e) => setProjectKey(e.target.value.toUpperCase())} placeholder="PAY" width={120} />
            </Stack>
            <Button onClick={addGate} isDisabled={!projectKey}>
              Add to transitions into Done
            </Button>
          </Inline>
          {gateMsg && <Text size="small">{gateMsg}</Text>}
          <Text weight="semibold">Or add it by hand</Text>
          <List type="ordered">
            {data.gate.manualSteps.map((s) => (
              <ListItem key={s}>{s}</ListItem>
            ))}
          </List>
          <Text size="small" color="color.text.subtle">Validator expression (Jira expression):</Text>
          <CodeBlock
            language="javascript"
            text={data.gate.expression.replace(' ? ', '\n  ? ').replace(' : ', '\n  : ').replaceAll(' + ', '\n  + ')}
            showLineNumbers={false}
          />
        </Stack>
      </Box>

      <Box xcss={cardStyle}>
        <Stack space="space.150">
          <Inline space="space.100" alignBlock="center">
            <Heading size="small">Coding agents (MCP)</Heading>
            <Lozenge appearance="new">Prevention-first</Lozenge>
          </Inline>
          <Text>
            Expose check_plan, get_rules and explain_issue to Claude Code, Cursor or any MCP client so coding agents
            catch broken decisions before editing files.
          </Text>
          <List type="ordered">
            <ListItem>
              In Atlassian Administration &gt; Apps &gt; Sites &gt; (your site) &gt; Connected apps &gt; Proviso &gt; View
              app details &gt; Tools, click Enable tools (Expose tools to MCP-compatible apps).
            </ListItem>
            <ListItem>
              Add the Forge MCP server in your coding agent and load skill.md from the Proviso repository.
            </ListItem>
          </List>
          <CodeBlock
            language="bash"
            text={'claude mcp add --transport http proviso \\\n  https://mcp.atlassian.com/forge/a297a4da-dc47-4c2b-b4c8-953ab78301c1'}
            showLineNumbers={false}
          />
        </Stack>
      </Box>

      <ModalTransition>
        {confirmReset && (
          <Modal onClose={() => setConfirmReset(false)} width="small">
            <ModalHeader>
              <ModalTitle appearance="danger">Reset the sample workspace?</ModalTitle>
            </ModalHeader>
            <ModalBody>
              <Text>{`This permanently deletes the ${seed.projectKey ?? 'sample'} project, the ${seed.spaceKey ?? 'sample'} space and Proviso’s data about them. Your other projects and rules are not touched.`}</Text>
            </ModalBody>
            <ModalFooter>
              <Button appearance="subtle" onClick={() => setConfirmReset(false)}>
                Cancel
              </Button>
              <Button appearance="danger" onClick={reset}>
                Delete sample workspace
              </Button>
            </ModalFooter>
          </Modal>
        )}
      </ModalTransition>
    </Stack>
  );
}

function RulesTab({ data }: { data: AdminData }) {
  const head = {
    cells: [
      { key: 'key', content: 'Rule', width: 12 },
      { key: 'statement', content: 'Statement', width: 48 },
      { key: 'severity', content: 'Severity', width: 10 },
      { key: 'status', content: 'Status', width: 12 },
      { key: 'source', content: 'Source', width: 18 },
    ],
  };
  const rows = data.rules.map((r) => ({
    key: r.id,
    cells: [
      { key: r.key, content: <Text weight="semibold">{r.key}</Text> },
      { key: r.statement, content: <Text>{r.statement}</Text> },
      { key: r.severity, content: <SeverityLozenge severity={r.severity} /> },
      { key: r.status, content: <RuleStatusLozenge status={r.status} /> },
      { key: r.pageTitle, content: r.url ? <Link href={r.url} openNewTab>{r.pageTitle}</Link> : <Text>{r.pageTitle}</Text> },
    ],
  }));
  return (
    <Stack space="space.150">
      <Text>Rules are reviewed on their Confluence page (open the page and click Proviso in the byline). Only enforced rules are checked.</Text>
      <DynamicTable head={head} rows={rows} rowsPerPage={20} emptyView={<Text>No rules yet. Label a decision record or create the sample workspace.</Text>} />
    </Stack>
  );
}

function ActivityTab({ data }: { data: AdminData }) {
  const vHead = { cells: [{ key: 'issue', content: 'Work item' }, { key: 'rule', content: 'Rule' }, { key: 'sev', content: 'Severity' }, { key: 'status', content: 'Status' }, { key: 'at', content: 'Checked' }] };
  const vRows = data.violations.map((v, i) => ({
    key: `${v.issueKey}-${v.ruleKey}-${i}`,
    cells: [
      { key: v.issueKey, content: data.siteUrl ? <Link href={`${data.siteUrl}/browse/${v.issueKey}`} openNewTab>{v.issueKey}</Link> : <Text>{v.issueKey}</Text> },
      { key: v.ruleKey, content: <Text>{v.ruleKey}</Text> },
      { key: v.severity, content: <SeverityLozenge severity={v.severity} /> },
      { key: v.status, content: <StatusLozenge status={v.status} /> },
      { key: v.lastCheckedAt, content: <Text>{timeAgo(v.lastCheckedAt)}</Text> },
    ],
  }));
  const aHead = { cells: [{ key: 'at', content: 'When' }, { key: 'action', content: 'Action' }, { key: 'subject', content: 'Subject' }] };
  const aRows = data.audit.map((a, i) => ({
    key: `${a.at}-${i}`,
    cells: [
      { key: a.at, content: <Text>{timeAgo(a.at)}</Text> },
      { key: a.action, content: <Text>{a.action}</Text> },
      { key: a.subject, content: <Text>{a.subject}</Text> },
    ],
  }));
  return (
    <Stack space="space.300">
      <Stack space="space.100">
        <Heading size="small">Open violations</Heading>
        <DynamicTable head={vHead} rows={vRows} rowsPerPage={10} emptyView={<Text>No open violations.</Text>} />
      </Stack>
      <Stack space="space.100">
        <Heading size="small">Audit log</Heading>
        <DynamicTable head={aHead} rows={aRows} emptyView={<Text>Nothing yet.</Text>} />
      </Stack>
    </Stack>
  );
}

function SettingsTab({ data, reload }: { data: AdminData; reload: () => Promise<void> }) {
  const [s, setS] = useState(data.settings);
  const [labels, setLabels] = useState(data.settings.labels.join(', '));
  const [projects, setProjects] = useState(data.settings.projectKeys.join(', '));
  const [msg, setMsg] = useState<string | null>(null);
  const models = data.models.map((m) => ({ label: m, value: m }));

  const save = async () => {
    try {
      await call('saveSettings', {
        settings: { ...s, labels: labels.split(',').map((x) => x.trim()), projectKeys: projects.split(',').map((x) => x.trim()).filter(Boolean) },
      });
      setMsg('Settings saved.');
      await reload();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    }
  };
  const maintenance = async (name: 'rescanPages' | 'recheckAll') => {
    try {
      const r = await call<{ queued: number }>(name);
      setMsg(`${r.queued} ${name === 'rescanPages' ? 'pages' : 'work items'} queued.`);
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <Stack space="space.250">
      {msg && <SectionMessage appearance="information">{msg}</SectionMessage>}
      <Stack space="space.050">
        <Label labelFor="labels">Rule source labels</Label>
        <Textfield id="labels" value={labels} onChange={(e) => setLabels(e.target.value)} />
        <HelperMessage>Confluence pages with any of these labels are read for rules.</HelperMessage>
      </Stack>
      <Stack space="space.050">
        <Label labelFor="projects">Jira projects to check</Label>
        <Textfield id="projects" value={projects} onChange={(e) => setProjects(e.target.value)} placeholder="All projects" />
        <HelperMessage>
          Comma-separated project keys (recommended so unrelated projects on this site are not checked). Creating the
          sample workspace scopes to its demo project automatically if left empty.
        </HelperMessage>
      </Stack>
      <Inline space="space.100" alignBlock="center">
        <Toggle id="llm-extract" isChecked={s.llmExtraction} onChange={() => setS({ ...s, llmExtraction: !s.llmExtraction })} />
        <Label labelFor="llm-extract">Use Forge LLM to extract rules from prose (pages without a Constraints table)</Label>
      </Inline>
      <Inline space="space.100" alignBlock="center">
        <Toggle id="llm-judge" isChecked={s.llmJudgement} onChange={() => setS({ ...s, llmJudgement: !s.llmJudgement })} />
        <Label labelFor="llm-judge">Use Forge LLM to judge in-scope rules (otherwise rule signals are used)</Label>
      </Inline>
      <Stack space="space.050">
        <Label labelFor="model">Model</Label>
        <Select inputId="model" options={models} value={models.find((m) => m.value === s.model)} onChange={(o: { value?: string } | null) => setS({ ...s, model: o?.value ?? s.model })} />
        <HelperMessage>Runs on Atlassian through Forge LLM. Verdicts must cite text from the work item, or they become “needs review”.</HelperMessage>
      </Stack>
      <Inline space="space.100" alignBlock="center">
        <Toggle id="two-party" isChecked={s.twoPartyWaivers} onChange={() => setS({ ...s, twoPartyWaivers: !s.twoPartyWaivers })} />
        <Label labelFor="two-party">Require two-party approval for blocking waivers (max 30 days; switch off only for single-user sandboxes)</Label>
      </Inline>
      <Inline space="space.100" alignBlock="center">
        <Toggle id="twg" isChecked={s.teamworkGraph} onChange={() => setS({ ...s, teamworkGraph: !s.teamworkGraph })} />
        <Label labelFor="twg">Use Teamwork Graph (Preview — EAP) for related context (pull requests, page owners). Falls back to Jira links.</Label>
      </Inline>
      <Inline space="space.100">
        <Button appearance="primary" onClick={save}>
          Save settings
        </Button>
        <Button onClick={() => maintenance('rescanPages')}>Rescan labelled pages</Button>
        <Button onClick={() => maintenance('recheckAll')}>Re-check open work items</Button>
      </Inline>
    </Stack>
  );
}

function App() {
  const [data, setData] = useState<AdminData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    try {
      setData(await call<AdminData>('getAdmin'));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  if (!data && !error) return <Spinner label="Loading Proviso" />;
  if (!data) return <SectionMessage appearance="error" title="Proviso could not load">{error}</SectionMessage>;
  return (
    <Tabs id="proviso-admin">
      <TabList>
        <Tab>Get started</Tab>
        <Tab>{`Rules (${data.stats.rules.confirmed + data.stats.rules.proposed})`}</Tab>
        <Tab>Activity</Tab>
        <Tab>Settings</Tab>
      </TabList>
      <TabPanel>
        <Box padding="space.200">
          <GetStarted data={data} reload={load} />
        </Box>
      </TabPanel>
      <TabPanel>
        <Box padding="space.200">
          <RulesTab data={data} />
        </Box>
      </TabPanel>
      <TabPanel>
        <Box padding="space.200">
          <ActivityTab data={data} />
        </Box>
      </TabPanel>
      <TabPanel>
        <Box padding="space.200">
          <SettingsTab data={data} reload={load} />
        </Box>
      </TabPanel>
    </Tabs>
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
