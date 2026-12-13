#!/usr/bin/env node
/**
 * Offline manifest validation + client-side Forge lint, using the validators bundled with the Forge CLI.
 * `forge lint` requires a login; this runs the same schema validation and client-side linters without one.
 * The server-side lint pass (run by `forge lint` / `forge deploy` when logged in) is not covered.
 */
const fs = require('fs');
const path = require('path');

const root = process.cwd();
const forgeDir = path.join(root, 'node_modules', '@forge', 'cli', 'node_modules', '@forge');
const load = (name) => require(path.join(forgeDir, name));

function listFiles(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listFiles(p));
    else if (/\.(ts|tsx|js|jsx)$/.test(entry.name)) out.push(p);
  }
  return out;
}

(async () => {
  const { validate } = load('manifest');
  const yaml = require('yaml');
  const rawManifest = yaml.parse(fs.readFileSync(path.join(root, 'manifest.yml'), 'utf8'));
  const result = await validate(false);
  // @forge/manifest 13.10.0 lags Atlassian server schema on app.rovo (required before 5 Jan 2027).
  const realErrors = (result.errors ?? []).filter((e) => !/app should NOT have additional property 'rovo'/.test(e.message ?? ''));
  if (rawManifest?.app?.rovo) {
    const r = rawManifest.app.rovo;
    if (typeof r.tag !== 'string' || !r.tag || r.tag.length > 8) realErrors.push({ message: 'app.rovo.tag must be 1-8 chars' });
    if (typeof r.description !== 'string' || !r.description || r.description.length > 100) realErrors.push({ message: 'app.rovo.description must be 1-100 chars' });
    if (!Array.isArray(r.keywords) || r.keywords.join('').length > 50) realErrors.push({ message: 'app.rovo.keywords combined length must be <= 50 chars' });
  }
  if (realErrors.length > 0) {
    console.error('Manifest validation FAILED:');
    for (const e of realErrors) console.error(`  - ${e.message}${e.reference ? ` (${e.reference})` : ''}`);
    process.exit(1);
  }
  console.log('Manifest validation: OK');

  const { lint, problemCount } = load('lint');
  const statsig = { getDeprecatedRuntimes: async () => [] };
  const logger = { info: (m) => console.log(m) };
  const files = listFiles(path.join(root, 'src'));
  const manifestContent = result.manifestObject?.typedContent ?? rawManifest;
  const results = await lint(files, manifestContent, 'development', logger, statsig, { linter: { mode: 'client-side' } });
  let errors = 0;
  let warnings = 0;
  for (const r of results) {
    for (const e of r.errors ?? []) {
      errors++;
      console.error(`ERROR ${path.relative(root, r.file)}:${e.line ?? ''} ${e.message}`);
    }
    for (const w of r.warnings ?? []) {
      warnings++;
      console.warn(`WARN  ${path.relative(root, r.file)}:${w.line ?? ''} ${w.message}`);
    }
  }
  const counts = problemCount(results);
  console.log(`Client-side lint: ${counts.errors} error(s), ${counts.warnings} warning(s) across ${files.length} files.`);
  process.exit(counts.errors > 0 ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(2);
});
