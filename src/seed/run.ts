/**
 * Sample workspace: a resumable step machine. The admin page calls `runNextStep` repeatedly; every step is
 * idempotent and short (well under the 25 s resolver limit), and progress is stored in the settings table.
 * Product writes run as the admin who clicked the button (asUser), so normal Jira/Confluence permissions apply.
 */
import { route } from '@forge/api';
import { checkIssue } from '../check/service';
import { JSON_HEADERS, ProductHttpError, ProductRequester, expectJson, expectOk } from '../forge/http';
import { adfParagraphs } from '../jira/adf';
import { installGate } from '../jira/workflow';
import type { Deps } from '../ports';
import { processPage, reviewRule } from '../rules/service';
import { loadSettings, saveSettings } from '../settings';
import { getSetting, setSetting } from '../storage/repo';
import * as repo from '../storage/repo';
import type { SeedStepView } from '../shared/types';
import { HERO_ISSUE_REF, SAMPLE_ISSUES, SAMPLE_PAGES, SAMPLE_PROJECT, SAMPLE_SPACE } from './content';

export const STEPS = [
  { id: 'space', label: 'Create Confluence space' },
  { id: 'pages', label: 'Publish 4 decision records' },
  { id: 'rules', label: 'Extract and confirm rules' },
  { id: 'project', label: 'Create Jira project and components' },
  { id: 'issues', label: 'Create 9 work items' },
  { id: 'checks', label: 'Check every work item' },
  { id: 'gate', label: 'Add the ship gate to the workflow' },
] as const;

export type StepId = (typeof STEPS)[number]['id'];

export interface SeedState {
  v: 1;
  spaceKey?: string;
  spaceId?: string;
  pages: Record<string, { id: string; title: string }>;
  projectId?: string;
  projectKey?: string;
  issueTypeId?: string;
  components: Record<string, string>;
  issues: Record<string, { id: string; key: string }>;
  steps: Partial<Record<StepId, { state: 'done' | 'error' | 'skipped'; detail: string | null }>>;
}

export const SEED_KEY = 'seed_state';

export function emptySeed(): SeedState {
  return { v: 1, pages: {}, components: {}, issues: {}, steps: {} };
}

export async function loadSeed(deps: Pick<Deps, 'db'>): Promise<SeedState> {
  const s = await getSetting<SeedState | null>(deps.db, SEED_KEY, null);
  return s && s.v === 1 ? { ...emptySeed(), ...s } : emptySeed();
}

export function seedView(s: SeedState): { steps: SeedStepView[]; projectKey: string | null; spaceKey: string | null; heroIssueKey: string | null; complete: boolean } {
  const steps = STEPS.map((st) => ({ id: st.id, label: st.label, state: s.steps[st.id]?.state ?? ('pending' as const), detail: s.steps[st.id]?.detail ?? null }));
  return {
    steps,
    projectKey: s.projectKey ?? null,
    spaceKey: s.spaceKey ?? null,
    heroIssueKey: s.issues[HERO_ISSUE_REF]?.key ?? null,
    // The gate step may fall back to manual instructions; the workspace is still usable.
    complete: steps.every((x) => x.state === 'done' || x.state === 'skipped' || (x.id === 'gate' && x.state === 'error')),
  };
}

export function nextStep(s: SeedState): StepId | null {
  for (const st of STEPS) {
    const cur = s.steps[st.id]?.state;
    if (cur === 'done' || cur === 'skipped') continue;
    if (st.id === 'gate' && cur === 'error') continue;
    return st.id;
  }
  return null;
}

export interface SeedEnv {
  deps: Deps;
  /** Requests as the admin user. */
  user: ProductRequester;
  accountId: string;
  siteUrl: string;
}

async function exists(res: Promise<{ status: number }>): Promise<boolean> {
  return (await res).status === 200;
}

/** Pick the first free key: KEY, KEY2, KEY3, ... */
export async function freeKey(base: string, taken: (key: string) => Promise<boolean>, max = 9): Promise<string> {
  for (let i = 1; i <= max; i++) {
    const key = i === 1 ? base : `${base}${i}`;
    if (!(await taken(key))) return key;
  }
  throw new Error(`No free key for ${base}.`);
}

const steps: Record<StepId, (env: SeedEnv, s: SeedState) => Promise<string | null>> = {
  async space({ user }, s) {
    if (s.spaceKey && s.spaceId) return `Using space ${s.spaceKey}.`;
    const key = s.spaceKey ?? (await freeKey(SAMPLE_SPACE.key, (k) => exists(user.requestConfluence(route`/wiki/rest/api/space/${k}`, { headers: JSON_HEADERS }))));
    s.spaceKey = key;
    const check = await user.requestConfluence(route`/wiki/rest/api/space/${key}`, { headers: JSON_HEADERS });
    if (check.status !== 200) {
      const res = await user.requestConfluence(route`/wiki/rest/api/space`, {
        method: 'POST',
        headers: JSON_HEADERS,
        body: JSON.stringify({ key, name: SAMPLE_SPACE.name, description: { plain: { value: SAMPLE_SPACE.description, representation: 'plain' } } }),
      });
      await expectOk(res, 'Create space');
    }
    const found = await expectJson<{ results?: Array<{ id: string }> }>(
      await user.requestConfluence(route`/wiki/api/v2/spaces?keys=${key}`, { headers: JSON_HEADERS }),
      'Find space',
    );
    s.spaceId = found.results?.[0]?.id ? String(found.results[0].id) : undefined;
    if (!s.spaceId) throw new Error('The new space is not visible yet. Try again in a few seconds.');
    return `Space ${key} ready.`;
  },

  async pages({ user }, s) {
    for (const p of SAMPLE_PAGES) {
      if (s.pages[p.ref]) continue;
      const res = await user.requestConfluence(route`/wiki/api/v2/pages`, {
        method: 'POST',
        headers: JSON_HEADERS,
        body: JSON.stringify({ spaceId: s.spaceId, status: 'current', title: p.title, body: { representation: 'storage', value: p.body } }),
      });
      const page = await expectJson<{ id: string }>(res, `Create page "${p.title}"`);
      const id = String(page.id);
      const lab = await user.requestConfluence(route`/wiki/rest/api/content/${id}/label`, {
        method: 'POST',
        headers: JSON_HEADERS,
        body: JSON.stringify([{ prefix: 'global', name: p.label }]),
      });
      await expectOk(lab, 'Add label');
      s.pages[p.ref] = { id, title: p.title };
    }
    return `${SAMPLE_PAGES.length} pages labelled ${[...new Set(SAMPLE_PAGES.map((p) => p.label))].join(', ')}.`;
  },

  async rules({ deps, accountId }, s) {
    let confirmed = 0;
    for (const p of SAMPLE_PAGES) {
      const page = s.pages[p.ref];
      if (!page) throw new Error('Pages are missing; run the pages step again.');
      await processPage(deps, page.id, { force: true, actor: accountId });
      for (const key of p.confirm) {
        const rule = await repo.getRule(deps.db, `${page.id}:${key}`);
        if (rule && rule.status !== 'confirmed') {
          await reviewRule(deps, rule.id, 'confirm', accountId);
        }
        if (rule) confirmed++;
      }
    }
    return `${confirmed} rules confirmed, 1 left for you to review.`;
  },

  async project({ deps, user, accountId }, s) {
    if (!s.projectId) {
      const key = s.projectKey ?? (await freeKey(SAMPLE_PROJECT.key, (k) => exists(user.requestJira(route`/rest/api/3/project/${k}`, { headers: JSON_HEADERS }))));
      s.projectKey = key;
      const res = await user.requestJira(route`/rest/api/3/project`, {
        method: 'POST',
        headers: JSON_HEADERS,
        body: JSON.stringify({
          key,
          name: key === SAMPLE_PROJECT.key ? SAMPLE_PROJECT.name : `${SAMPLE_PROJECT.name} ${key}`,
          description: SAMPLE_PROJECT.description,
          leadAccountId: accountId,
          projectTypeKey: 'software',
          projectTemplateKey: 'com.pyxis.greenhopper.jira:gh-simplified-kanban-classic',
          assigneeType: 'UNASSIGNED',
        }),
      });
      const created = await expectJson<{ id: number | string; key: string }>(res, 'Create project');
      s.projectId = String(created.id);
      s.projectKey = created.key;
    }
    for (const c of SAMPLE_PROJECT.components) {
      if (s.components[c.name]) continue;
      const res = await user.requestJira(route`/rest/api/3/component`, {
        method: 'POST',
        headers: JSON_HEADERS,
        body: JSON.stringify({ name: c.name, description: c.description, project: s.projectKey }),
      });
      const comp = await expectJson<{ id: string }>(res, `Create component ${c.name}`);
      s.components[c.name] = String(comp.id);
    }
    const types = await expectJson<{ issueTypes?: Array<{ id: string; name: string; subtask?: boolean }> }>(
      await user.requestJira(route`/rest/api/3/issue/createmeta/${s.projectKey!}/issuetypes`, { headers: JSON_HEADERS }),
      'Issue types',
    );
    const list = (types.issueTypes ?? []).filter((t) => !t.subtask);
    const pick = list.find((t) => t.name === 'Task') ?? list.find((t) => t.name === 'Story') ?? list[0];
    if (!pick) throw new Error('The new project has no issue types.');
    s.issueTypeId = String(pick.id);
    const curSettings = await loadSettings(deps.db);
    if (curSettings.projectKeys.length === 0 && s.projectKey) {
      await saveSettings(deps.db, { ...curSettings, projectKeys: [s.projectKey] });
    }
    return `Project ${s.projectKey} with ${SAMPLE_PROJECT.components.length} components.`;
  },

  async issues({ user, siteUrl }, s) {
    for (const i of SAMPLE_ISSUES) {
      if (s.issues[i.ref]) continue;
      const res = await user.requestJira(route`/rest/api/3/issue`, {
        method: 'POST',
        headers: JSON_HEADERS,
        body: JSON.stringify({
          fields: {
            project: { id: s.projectId },
            issuetype: { id: s.issueTypeId },
            summary: i.summary,
            description: adfParagraphs(i.description),
            labels: i.labels,
            components: [{ id: s.components[i.component] }],
          },
        }),
      });
      const created = await expectJson<{ id: string; key: string }>(res, `Create issue "${i.summary}"`);
      s.issues[i.ref] = { id: String(created.id), key: created.key };
      const page = i.linkPage ? s.pages[i.linkPage] : undefined;
      if (page && s.spaceKey) {
        await user.requestJira(route`/rest/api/3/issue/${created.key}/remotelink`, {
          method: 'POST',
          headers: JSON_HEADERS,
          body: JSON.stringify({ object: { url: `${siteUrl}/wiki/spaces/${encodeURIComponent(s.spaceKey)}/pages/${page.id}`, title: page.title } }),
        });
      }
    }
    return `${SAMPLE_ISSUES.length} work items created.`;
  },

  async checks({ deps }, s) {
    // Deterministic checks are quick enough to run inline, which gives the admin page an immediate result.
    // With LLM judgement on, checks go to the queue so they can take as long as they need.
    const settings = await loadSettings(deps.db);
    const refs = Object.values(s.issues);
    if (settings.llmJudgement) {
      for (const r of refs) await repo.markCheckQueued(deps.db, r.id, r.key, s.projectKey ?? '', deps.now().toISOString());
      await deps.queue.enqueueChecks(refs.map((r) => ({ issueId: r.id, issueKey: r.key, reason: 'sample-workspace' })));
      return `${refs.length} checks queued (LLM judgement on).`;
    }
    let blocked = 0;
    for (const r of refs) {
      const out = await checkIssue(deps, r.id);
      if ((out.property?.open ?? 0) > 0) blocked++;
    }
    return `${refs.length} work items checked, ${blocked} blocked by the ship gate.`;
  },

  async gate({ user }, s) {
    const res = await installGate(user, s.projectId!, s.issueTypeId!);
    if (!res.ok) throw new Error(`Automatic setup was not possible: ${res.message} Add the validator manually (see below).`);
    return res.message;
  },
};

export async function runNextStep(env: SeedEnv): Promise<SeedState> {
  const s = await loadSeed(env.deps);
  const id = nextStep(s);
  if (!id) return s;
  try {
    const detail = await steps[id](env, s);
    s.steps[id] = { state: 'done', detail };
  } catch (err) {
    const msg = err instanceof ProductHttpError ? `${err.what} failed (HTTP ${err.status}). ${hint(err.status)}` : err instanceof Error ? err.message : String(err);
    s.steps[id] = { state: 'error', detail: msg };
  }
  await setSetting(env.deps.db, SEED_KEY, s);
  return s;
}

/** Retry a failed step: clear its error so runNextStep picks it up again. */
export async function retryStep(deps: Pick<Deps, 'db'>, id: StepId): Promise<SeedState> {
  const s = await loadSeed(deps);
  delete s.steps[id];
  await setSetting(deps.db, SEED_KEY, s);
  return s;
}

function hint(status: number): string {
  if (status === 401 || status === 403) return 'You need Jira and Confluence administrator permissions.';
  if (status === 400) return 'Jira or Confluence rejected the request; check the app logs.';
  return 'Try again.';
}

/** Remove the sample space, project and every Proviso record that came from them. */
export async function resetSeed(env: SeedEnv): Promise<string[]> {
  const s = await loadSeed(env.deps);
  const log: string[] = [];
  if (s.projectKey && s.projectId) {
    const res = await env.user.requestJira(route`/rest/api/3/project/${s.projectKey}?enableUndo=false`, { method: 'DELETE' });
    log.push(res.ok || res.status === 404 ? `Deleted project ${s.projectKey}.` : `Could not delete project ${s.projectKey} (HTTP ${res.status}).`);
  }
  if (s.spaceKey && s.spaceId) {
    const res = await env.user.requestConfluence(route`/wiki/rest/api/space/${s.spaceKey}`, { method: 'DELETE' });
    log.push(res.ok || res.status === 404 ? `Deleting space ${s.spaceKey} (runs in the background).` : `Could not delete space ${s.spaceKey} (HTTP ${res.status}).`);
  }
  const pageIds = Object.values(s.pages).map((p) => p.id);
  const issueIds = Object.values(s.issues).map((i) => i.id);
  await repo.purgeSample(env.deps.db, pageIds, issueIds);
  if (s.projectKey) {
    const curSettings = await loadSettings(env.deps.db);
    if (curSettings.projectKeys.length === 1 && curSettings.projectKeys[0] === s.projectKey) {
      await saveSettings(env.deps.db, { ...curSettings, projectKeys: [] });
    }
  }
  await repo.bumpRulesVersion(env.deps.db);
  await setSetting(env.deps.db, SEED_KEY, emptySeed());
  log.push('Removed sample rules, violations, waivers and check history.');
  return log;
}
