/**
 * Ship-gate setup: add the Tripwire validator to every transition into a "Done" status of a project's workflow,
 * using the workflow bulk APIs. Best effort: if anything is not possible (shared/non-editable workflow,
 * missing permission, API differences), callers show the manual steps instead.
 */
import { route } from '@forge/api';
import { JSON_HEADERS, ProductRequester, expectJson } from '../forge/http';
import { VALIDATOR_MODULE_KEY } from './validator';

export interface ForgeRule {
  id: string;
  name: string;
  ruleKey: string;
  ruleType: string;
}

interface WorkflowStatus {
  id?: string;
  name: string;
  statusCategory: 'TODO' | 'IN_PROGRESS' | 'DONE';
  statusReference: string;
  description?: string;
}

interface RuleConfig {
  id?: string;
  ruleKey: string;
  parameters?: Record<string, string>;
}

interface Transition {
  id?: string;
  name?: string;
  type?: string;
  toStatusReference?: string;
  validators?: RuleConfig[];
  [k: string]: unknown;
}

interface Workflow {
  id: string;
  name: string;
  isEditable?: boolean;
  version: { id: string; versionNumber: number };
  statuses: Array<{ statusReference: string; [k: string]: unknown }>;
  transitions: Transition[];
  [k: string]: unknown;
}

export interface WorkflowReadResponse {
  statuses: WorkflowStatus[];
  workflows: Workflow[];
}

export function findGateRule(rules: ForgeRule[] | undefined): ForgeRule | null {
  return (
    (rules ?? []).find((r) => r.ruleType?.toLowerCase() === 'validator' && r.id?.endsWith(`/static/${VALIDATOR_MODULE_KEY}`)) ??
    (rules ?? []).find((r) => r.ruleType?.toLowerCase() === 'validator' && /tripwire/i.test(r.name ?? '')) ??
    null
  );
}

export type GatePlan =
  | { kind: 'update'; payload: unknown; workflowName: string; transitions: string[] }
  | { kind: 'already'; workflowName: string; transitions: string[] }
  | { kind: 'impossible'; reason: string };

/** Pure: compute the bulk-update payload that adds the gate validator to transitions into Done statuses. */
export function planGate(read: WorkflowReadResponse, rule: ForgeRule): GatePlan {
  const wf = read.workflows?.[0];
  if (!wf) return { kind: 'impossible', reason: 'No workflow found for the project.' };
  if (wf.isEditable === false) return { kind: 'impossible', reason: `Workflow "${wf.name}" is shared or read-only.` };
  const done = new Set(read.statuses.filter((s) => s.statusCategory === 'DONE').map((s) => s.statusReference));
  const targets = wf.transitions.filter((t) => t.type !== 'INITIAL' && t.toStatusReference && done.has(t.toStatusReference));
  if (!targets.length) return { kind: 'impossible', reason: `Workflow "${wf.name}" has no transition into a Done status.` };
  const isGate = (v: RuleConfig) => v.ruleKey === rule.ruleKey && v.parameters?.key === rule.id;
  const missing = targets.filter((t) => !(t.validators ?? []).some(isGate));
  const names = targets.map((t) => t.name ?? t.id ?? '?');
  if (!missing.length) return { kind: 'already', workflowName: wf.name, transitions: names };
  const transitions = wf.transitions.map((t) =>
    missing.includes(t)
      ? { ...t, validators: [...(t.validators ?? []), { ruleKey: rule.ruleKey, parameters: { key: rule.id, config: '{}', disabled: 'false' } }] }
      : t,
  );
  const statuses = read.statuses.map((s) => ({
    id: s.id,
    name: s.name,
    statusCategory: s.statusCategory,
    statusReference: s.statusReference,
    description: s.description,
  }));
  return {
    kind: 'update',
    workflowName: wf.name,
    transitions: missing.map((t) => t.name ?? t.id ?? '?'),
    payload: { statuses, workflows: [{ id: wf.id, version: wf.version, statuses: wf.statuses, transitions }] },
  };
}

export interface GateSetupResult {
  ok: boolean;
  message: string;
  transitions?: string[];
}

export async function installGate(http: ProductRequester, projectId: string, issueTypeId: string): Promise<GateSetupResult> {
  try {
    const capsRes = await http.requestJira(route`/rest/api/3/workflows/capabilities?projectId=${projectId}&issueTypeId=${issueTypeId}`, { headers: JSON_HEADERS });
    const caps = await expectJson<{ forgeRules?: ForgeRule[] }>(capsRes, 'Workflow capabilities');
    const rule = findGateRule(caps.forgeRules);
    if (!rule) return { ok: false, message: 'The Tripwire validator is not listed in this workflow’s available rules yet.' };
    const readRes = await http.requestJira(route`/rest/api/3/workflows`, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({ projectAndIssueTypes: [{ projectId, issueTypeId }] }),
    });
    const read = await expectJson<WorkflowReadResponse>(readRes, 'Read workflow');
    const plan = planGate(read, rule);
    if (plan.kind === 'impossible') return { ok: false, message: plan.reason };
    if (plan.kind === 'already') return { ok: true, message: `Already active on ${plan.transitions.join(', ')} (${plan.workflowName}).`, transitions: plan.transitions };
    const upd = await http.requestJira(route`/rest/api/3/workflows/update`, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(plan.payload) });
    await expectJson(upd, 'Update workflow');
    return { ok: true, message: `Ship gate added to ${plan.transitions.join(', ')} in ${plan.workflowName}.`, transitions: plan.transitions };
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : String(err) };
  }
}

export const MANUAL_GATE_STEPS = [
  'Open the project, then Project settings > Work types (or Workflows) and edit the workflow.',
  'Select the transition into your Done status (for example "Done" or "Ship").',
  'Add a rule: choose "Validate details" (validators) and pick "Tripwire ship gate".',
  'Save / publish the workflow. Transitions now fail while the issue has open blocking violations.',
];
