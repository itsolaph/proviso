import { readFileSync, existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { VALIDATOR_EXPRESSION, VALIDATOR_MODULE_KEY } from '../src/jira/validator';
import { CHECK_QUEUE, PAGE_QUEUE } from '../src/forge/queue';

const manifest = parse(readFileSync('manifest.yml', 'utf8'));
const modules = manifest.modules;
const indexSource = readFileSync('src/index.ts', 'utf8');

describe('manifest', () => {
  it('uses exactly the validator expression from the code', () => {
    const [v] = modules['jira:workflowValidator'];
    expect(v.key).toBe(VALIDATOR_MODULE_KEY);
    expect(v.expression).toBe(VALIDATOR_EXPRESSION);
    expect(v.projectTypes).toEqual(['company-managed', 'team-managed']);
  });

  it('wires every function to an exported handler and keeps keys within limits', () => {
    for (const f of modules.function) {
      expect(f.key.length).toBeLessThanOrEqual(23);
      const exportName = f.handler.split('.')[1];
      expect(indexSource).toMatch(new RegExp(`\\b${exportName}\\b`));
    }
    const fnKeys = new Set(modules.function.map((f: { key: string }) => f.key));
    const referenced = [
      ...modules.trigger.map((t: { function: string }) => t.function),
      ...modules.consumer.map((c: { function: string }) => c.function),
      ...modules.scheduledTrigger.map((s: { function: string }) => s.function),
      ...modules.action.map((a: { function: string }) => a.function),
    ];
    for (const r of referenced) expect(fnKeys.has(r)).toBe(true);
  });

  it('consumes the queues the code pushes to', () => {
    expect(modules.consumer.map((c: { queue: string }) => c.queue).sort()).toEqual([CHECK_QUEUE, PAGE_QUEUE].sort());
  });

  it('exposes read/check actions through MCP and the agent, and ships the skill and prompt', () => {
    const actionKeys = new Set(modules.action.map((a: { key: string }) => a.key));
    expect(modules['rovo:mcp'][0].tools).toEqual(['check_plan', 'get_rules', 'explain_issue']);
    for (const t of [...modules['rovo:mcp'][0].tools, ...modules['rovo:agent'][0].actions]) expect(actionKeys.has(t)).toBe(true);
    for (const a of modules.action) expect(a.actionVerb).toBe('GET');
    const skill = modules['rovo:skill'][0];
    const skillMd = readFileSync(`${skill.source.dir}/SKILL.md`, 'utf8');
    expect(skillMd).toMatch(new RegExp(`^---\\nname: ${skill.key}\\n`));
    expect(skill.source.dir.endsWith(skill.key)).toBe(true);
    for (const tool of skill.dependencies.tools) expect(skillMd).toContain(tool);
    expect(existsSync('rovo/prompts/agent.txt')).toBe(true);
    expect(modules['rovo:agent'][0].name.length).toBeLessThanOrEqual(30);
  });

  it('points resources at existing files', () => {
    for (const r of manifest.resources) expect(existsSync(r.path)).toBe(true);
  });

  it('keeps a placeholder app id until registration', () => {
    expect(manifest.app.id).toMatch(/^ari:cloud:ecosystem::app\//);
    expect(manifest.app.compatibility).toEqual({ jira: { required: true }, confluence: { required: false } });
  });
});
