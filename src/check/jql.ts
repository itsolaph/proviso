/**
 * JQL builders used to find issues that a rule change may affect. Candidate selection only: the deterministic
 * scope filter makes the final decision, so a broad query is fine.
 */
import { RuleScope, isGlobalScope } from '../rules/schema';

export function jqlString(s: string): string {
  return `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

export function projectClause(projectKeys: string[]): string {
  return projectKeys.length ? `project in (${projectKeys.map(jqlString).join(', ')}) AND ` : '';
}

/**
 * `withComponents: false` drops the component clause: JQL rejects component names that exist in no project,
 * so callers retry without it when the first query fails.
 */
export function buildScopeJql(scopes: RuleScope[], projectKeys: string[], withComponents = true): string {
  const parts: string[] = [];
  let global = false;
  const components = new Set<string>();
  const labels = new Set<string>();
  const keywords = new Set<string>();
  for (const s of scopes) {
    if (isGlobalScope(s)) global = true;
    s.components.forEach((c) => components.add(c));
    s.labels.forEach((l) => labels.add(l));
    s.keywords.forEach((k) => keywords.add(k));
  }
  if (!global) {
    if (withComponents && components.size) parts.push(`component in (${[...components].map(jqlString).join(', ')})`);
    if (labels.size) parts.push(`labels in (${[...labels].map(jqlString).join(', ')})`);
    for (const k of [...keywords].slice(0, 10)) parts.push(`text ~ ${jqlString(k)}`);
  }
  const filter = parts.length ? `(${parts.join(' OR ')}) AND ` : '';
  return `${projectClause(projectKeys)}${filter}statusCategory != Done ORDER BY updated DESC`;
}
