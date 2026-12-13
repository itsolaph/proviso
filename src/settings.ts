/**
 * App settings, stored in the `settings` table. Pure normalisation + thin load/save.
 */
import { Db } from './storage/db';
import { getSetting, setSetting } from './storage/repo';

export interface Settings {
  /** Confluence labels that mark a page as a rule source. */
  labels: string[];
  /** Use Forge LLM to extract rules from pages without a Constraints table. */
  llmExtraction: boolean;
  /** Use Forge LLM to judge in-scope rules (falls back to rule signals). */
  llmJudgement: boolean;
  model: string;
  /** Feature flag: use the Teamwork Graph backend for related context (falls back to local graph). */
  teamworkGraph: boolean;
  /** Require a second approver (different from the requester) before a blocking waiver opens the ship gate. */
  twoPartyWaivers: boolean;
  /** Jira project keys to check; empty means all projects. */
  projectKeys: string[];
}

export const DEFAULT_SETTINGS: Settings = {
  labels: ['adr', 'spec', 'postmortem'],
  llmExtraction: true,
  llmJudgement: true,
  model: 'claude-sonnet-4-6',
  teamworkGraph: false,
  twoPartyWaivers: true,
  projectKeys: [],
};

export const ALLOWED_MODELS = ['claude-haiku-4-5-20251001','claude-sonnet-4-6', 'claude-sonnet-5', 'claude-opus-4-8', 'claude-opus-5'];

const LABEL_RE = /^[a-z0-9][a-z0-9_.-]{0,49}$/;
const PROJECT_RE = /^[A-Z][A-Z0-9_]{0,9}$/;

export function normaliseSettings(input: unknown): Settings {
  const v = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const list = (x: unknown, re: RegExp, map: (s: string) => string) =>
    Array.isArray(x) ? [...new Set(x.filter((s): s is string => typeof s === 'string').map((s) => map(s.trim())).filter((s) => re.test(s)))] : null;
  const labels = list(v.labels, LABEL_RE, (s) => s.toLowerCase());
  const projects = list(v.projectKeys, PROJECT_RE, (s) => s.toUpperCase());
  const bool = (x: unknown, d: boolean) => (typeof x === 'boolean' ? x : d);
  return {
    labels: labels && labels.length ? labels.slice(0, 20) : DEFAULT_SETTINGS.labels,
    llmExtraction: bool(v.llmExtraction, DEFAULT_SETTINGS.llmExtraction),
    llmJudgement: bool(v.llmJudgement, DEFAULT_SETTINGS.llmJudgement),
    model: typeof v.model === 'string' && ALLOWED_MODELS.includes(v.model) ? v.model : DEFAULT_SETTINGS.model,
    teamworkGraph: bool(v.teamworkGraph, DEFAULT_SETTINGS.teamworkGraph),
    twoPartyWaivers: bool(v.twoPartyWaivers, DEFAULT_SETTINGS.twoPartyWaivers),
    projectKeys: projects ? projects.slice(0, 50) : DEFAULT_SETTINGS.projectKeys,
  };
}

export function isRuleSourcePage(labels: string[], settings: Settings): boolean {
  const wanted = new Set(settings.labels);
  return labels.some((l) => wanted.has(l.toLowerCase()));
}

export function projectEnabled(projectKey: string, settings: Settings): boolean {
  return settings.projectKeys.length === 0 || settings.projectKeys.includes(projectKey.toUpperCase());
}

/** CQL for rule-source pages; `sinceHours` limits it to recently modified pages. */
export function sourcePagesCql(settings: Settings, sinceHours?: number): string {
  const labels = settings.labels.map((l) => `"${l.replace(/"/g, '')}"`).join(', ');
  return `type = page AND label in (${labels})${sinceHours ? ` AND lastmodified >= now("-${Math.max(1, Math.floor(sinceHours))}h")` : ''}`;
}

export async function loadSettings(db: Db): Promise<Settings> {
  return normaliseSettings(await getSetting<unknown>(db, 'settings', {}));
}

export async function saveSettings(db: Db, input: unknown): Promise<Settings> {
  const s = normaliseSettings(input);
  await setSetting(db, 'settings', s);
  return s;
}
