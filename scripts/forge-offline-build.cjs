#!/usr/bin/env node
/**
 * Offline build: runs the Forge CLI's own bundlers (the same webpack configs `forge deploy` uses) for the
 * function handlers and every UI Kit resource, without logging in or uploading anything.
 * Output goes to the bundlers' temporary directories; nothing in the repo changes.
 */
const path = require('path');

const forgeDir = path.join(process.cwd(), 'node_modules', '@forge', 'cli', 'node_modules', '@forge');
const load = (name) => require(path.join(forgeDir, name));

const quiet = new Set(['debug', 'trace', 'verbose']);
const logger = new Proxy(
  {},
  {
    get: (_t, prop) => {
      if (prop === 'info' || prop === 'warn' || prop === 'error') return (...a) => console.log(`[${String(prop)}]`, ...a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))));
      if (quiet.has(String(prop))) return () => undefined;
      return () => undefined;
    },
  },
);

(async () => {
  const shared = load('cli-shared');
  const bundler = load('bundler');
  const fileReader = new shared.FileSystemReader();
  const configFile = new shared.ConfigFile(fileReader, new shared.FileSystemWriter());

  const handlers = await configFile.getAppHandlers();
  const entryPoints = bundler.getEntryPoints(handlers);
  const node = bundler.getNodeBundler(logger, bundler.getWrapperProvider({ fileSystemReader: fileReader }), configFile);
  const runtime = await node.bundle({ appDirectory: process.cwd(), entryPoints });
  console.log(`Runtime bundle OK: ${entryPoints.length} entry point(s) -> ${runtime.outputDir} (errors: ${runtime.metadata?.errors ?? 0})`);

  const resources = await configFile.getResources(['nativeUI']);
  const ui = await new bundler.NativeUIBundler(logger).bundleResources(resources);
  for (const r of ui.nativeUiBundlesDetails) console.log(`UI Kit bundle OK: ${r.key} -> ${r.path}`);
  if ((ui.metadata?.errors ?? 0) > 0 || (runtime.metadata?.errors ?? 0) > 0) process.exit(1);
})().catch((err) => {
  console.error('Build FAILED:', err && err.message ? err.message : err);
  process.exit(1);
});
