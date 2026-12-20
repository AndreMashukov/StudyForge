#!/usr/bin/env tsx
/**
 * Collect deterministic Release facts for a base..head range.
 *
 * Usage (repo root, after `nx run functions:build` and functions deps install):
 *   tsx scripts/release/facts.ts --base <sha> --head <sha> --out .release/facts.json [--deploy-all] [--offline] [--preview]
 *
 * --offline skips GCP reads (deployed functions, secrets, Migration ledger) for previews without credentials.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { z } from 'zod';
import {
  FORCE_ALL_FUNCTION_PATHS,
  MIGRATIONS_DIR,
  PROJECT_ID,
  REGION,
  RULES_FILES,
  WORKSPACE_AGENT_KNOWLEDGE_PATH,
} from './config';
import { DEFAULT_CODEBASE, FUNCTION_CODEBASE_LABEL, readCodebases } from './codebases';
import { hasFlag, requireArg, runOrThrow } from './exec';
import {
  buildClosures,
  discoverExports,
  indexSetupSource,
  parseIndexModules,
  remappedExports,
  runtimeChanged,
  type IDiscoveredExport,
  type IIndexModules,
} from './function-graph';
import { onlyAddsTypeScriptAliases } from './function-build-config';
import { compareFunctionRevisions } from './function-runtime';
import { changedFiles, diffExcerpt, fileAt } from './git';
import { listMigrationScripts, readLedger, readMigration } from './migrations';
import { readBundledPackages, ROOT_LOCKFILE, ROOT_MANIFEST, rootDependencyReasons } from './root-dependencies';
import type { IFunctionExport, IGraphHit, IPendingMigration, IReleaseFacts } from './schema';
import { workspaceAgentKnowledgeFacts } from './workspace-agent-knowledge';

function jsonSection(source: string | null, key: string): string {
  if (source === null) return '<missing>';
  try {
    const parsed: unknown = JSON.parse(source);
    const record = z.record(z.string(), z.unknown()).safeParse(parsed);
    return record.success ? JSON.stringify(record.data[key] ?? null) : '<invalid>';
  } catch {
    return '<invalid>';
  }
}

function webFacts(base: string, head: string, changed: string[], deployAll: boolean): IReleaseFacts['web'] {
  if (deployAll) return { deploy: true, reasons: ['deploy_all'] };
  const reasons: string[] = [];
  const output = runOrThrow('yarn', ['--silent', 'nx', 'show', 'projects', '--affected', `--base=${base}`, `--head=${head}`, '--json'], {
    env: { ...process.env, NX_DAEMON: 'false', NX_ISOLATE_PLUGINS: 'false' },
  });
  const lastLine = output.trim().split('\n').pop() ?? '[]';
  const affected = z.array(z.string()).parse(JSON.parse(lastLine));
  if (affected.includes('web')) reasons.push('nx: project `web` is affected');
  if (changed.includes('firebase.json') && jsonSection(fileAt(base, 'firebase.json'), 'hosting') !== jsonSection(fileAt(head, 'firebase.json'), 'hosting')) {
    reasons.push('firebase.json `hosting` section changed');
  }
  return { deploy: reasons.length > 0, reasons };
}

function moduleFor(name: string, index: IIndexModules): string | null {
  return index.reExports.get(name) ?? (index.inlineExports.includes(name) ? 'index' : null);
}

interface IDeployedFunction {
  codebase: string;
  serviceAccount: string | null;
}

function deployedFunctions(): Map<string, IDeployedFunction> {
  const output = runOrThrow('gcloud', [
    'functions',
    'list',
    `--regions=${REGION}`,
    `--project=${PROJECT_ID}`,
    '--format=json(name,labels,serviceConfig.serviceAccountEmail)',
  ]);
  const parsed = z
    .array(z.object({
      name: z.string(),
      labels: z.record(z.string(), z.string()).optional(),
      serviceConfig: z.object({ serviceAccountEmail: z.string().optional() }).optional(),
    }))
    .parse(JSON.parse(output || '[]'));
  return new Map(parsed.map((entry) => [entry.name.split('/').pop() ?? entry.name, {
    codebase: entry.labels?.[FUNCTION_CODEBASE_LABEL] ?? DEFAULT_CODEBASE,
    serviceAccount: entry.serviceConfig?.serviceAccountEmail ?? null,
  }]));
}

function existingSecrets(): Set<string> {
  const output = runOrThrow('gcloud', ['secrets', 'list', `--project=${PROJECT_ID}`, '--format=value(name)']);
  return new Set(
    output
      .split('\n')
      .map((line) => line.trim().split('/').pop() ?? '')
      .filter(Boolean),
  );
}

/** Report how many exports the old file-level graph would select for preview comparison. */
async function legacyGraph(
  base: string,
  changed: string[],
  typeOnly: Set<string>,
  discovered: IDiscoveredExport[],
): Promise<number> {
  let count = 0;
  const changedSet = new Set(changed);
  for (const { entry, name } of readCodebases()) {
    const entrySource = readFileSync(entry, 'utf8');
    const previousSource = fileAt(base, entry);
    const index = parseIndexModules(entrySource);
    const closures = await buildClosures(index, entry);
    const allFiles = new Set(closures.preamble);
    for (const files of closures.modules.values()) for (const file of files) allFiles.add(file);
    const runtimeFiles = new Set(changed.filter((file) => allFiles.has(file) && !typeOnly.has(file)));
    const moved = previousSource === null ? [] : remappedExports(parseIndexModules(previousSource), index);
    const setupChanged = [...closures.preamble].some((file) => runtimeFiles.has(file)) ||
      (previousSource !== null && await runtimeChanged(entry, indexSetupSource(previousSource), indexSetupSource(entrySource)));
    for (const fn of discovered.filter((fn) => fn.codebase === name)) {
      const module = moduleFor(fn.name, index);
      const files = module && module !== 'index' ? closures.modules.get(module) ?? allFiles : allFiles;
      if (setupChanged || moved.includes(fn.name) || (module === 'index' && changedSet.has(entry)) ||
          (module !== 'index' && [...files].some((file) => runtimeFiles.has(file)))) count += 1;
    }
  }
  return count;
}

async function main(): Promise<void> {
  const base = requireArg('base');
  const head = requireArg('head');
  const out = requireArg('out');
  const deployAll = hasFlag('deploy-all');
  const online = !hasFlag('offline');

  // Resolve to full SHAs so the plan is unambiguous.
  const headSha = runOrThrow('git', ['rev-parse', head]).trim();
  const baseSha = runOrThrow('git', ['merge-base', base, headSha]).trim();
  const changed = changedFiles(baseSha, headSha);
  const changedSet = new Set(changed);

  // --- functions --------------------------------------------------------
  const discovered = discoverExports();
  const indices = new Map(readCodebases().map(({ entry, name }) => [name, parseIndexModules(readFileSync(entry, 'utf8'))]));

  const forceAllReasons: string[] = [];
  if (deployAll) forceAllReasons.push('deploy_all');
  for (const path of FORCE_ALL_FUNCTION_PATHS) {
    if (changedSet.has(path)) forceAllReasons.push(`${path} changed (affects the whole bundle)`);
  }
  if (changedSet.has(ROOT_MANIFEST) || changedSet.has(ROOT_LOCKFILE)) {
    try {
      const at = (rev: string) => ({ manifest: fileAt(rev, ROOT_MANIFEST), lockfile: fileAt(rev, ROOT_LOCKFILE) });
      forceAllReasons.push(...rootDependencyReasons(at(baseSha), at(headSha), await readBundledPackages()));
    } catch (error) {
      const message = error instanceof Error ? error.message.split('\n')[0] : String(error);
      forceAllReasons.push(`Could not check root dependency changes: ${message}`);
    }
  }
  const typeScriptConfig = 'tsconfig.base.json';
  if (
    changedSet.has(typeScriptConfig) &&
    !onlyAddsTypeScriptAliases(fileAt(baseSha, typeScriptConfig), fileAt(headSha, typeScriptConfig))
  ) {
    forceAllReasons.push(`${typeScriptConfig} changed (affects the whole bundle)`);
  }
  let graphAffected: IGraphHit[] = [];
  if (!deployAll && changed.length > 0) {
    try {
      graphAffected = await compareFunctionRevisions(baseSha, headSha, discovered, changed);
    } catch (error) {
      const message = error instanceof Error ? error.message.split('\n')[0] : String(error);
      forceAllReasons.push(`Could not compare functions against the release base: ${message}`);
    }
  }
  const typeOnly = await Promise.all(changed
    .filter((file) => /^(?:functions|libs\/backend|libs\/shared-types)\/.*\.[cm]?tsx?$/.test(file))
    .map(async (file) => await runtimeChanged(file, fileAt(baseSha, file), fileAt(headSha, file)) ? null : file));
  const typeOnlyChanges = typeOnly.filter((file): file is string => file !== null);
  const typeOnlySet = new Set(typeOnlyChanges);
  const legacy = hasFlag('preview')
    ? await legacyGraph(baseSha, changed, typeOnlySet, discovered).catch((error: unknown) => {
        console.warn('Could not calculate the legacy import graph for comparison:', error instanceof Error ? error.message : String(error));
        return undefined;
      })
    : undefined;

  const deployed = online ? deployedFunctions() : null;
  const secrets = online ? existingSecrets() : null;

  const exports: IFunctionExport[] = [];
  const hits = new Map(graphAffected.map((entry) => [entry.name, entry]));
  for (const entry of discovered) {
    const index = indices.get(entry.codebase);
    const deployedEntry = deployed?.get(entry.name);
    exports.push({ ...entry, module: index ? moduleFor(entry.name, index) : null, deployed: deployed ? Boolean(deployedEntry) : null });
    if (deployedEntry && deployedEntry.codebase !== entry.codebase) {
      const reason = `deployed in Firebase codebase ${deployedEntry.codebase}; move to ${entry.codebase}`;
      const hit = hits.get(entry.name);
      if (hit) hit.reasons.unshift(reason);
      else hits.set(entry.name, { name: entry.name, reasons: [reason] });
    }
  }
  graphAffected = [...hits.values()].sort((a, b) => a.name.localeCompare(b.name));

  const exportNames = new Set(exports.map((entry) => entry.name));
  const deletedFunctions = deployed ? [...deployed.keys()].filter((name) => !exportNames.has(name)).sort() : [];
  const runtimeServiceAccounts = deployed
    ? [...new Set([...deployed.values()].flatMap(({ serviceAccount }) => serviceAccount ? [serviceAccount] : []))].sort()
    : [];
  const referencedSecrets = new Set(exports.flatMap((entry) => entry.secrets));
  const missingSecrets = secrets ? [...referencedSecrets].filter((name) => !secrets.has(name)).sort() : [];

  // --- migrations ---------------------------------------------------------
  const scripts = listMigrationScripts();
  let ledgerSeeded: boolean | null = null;
  let pendingScripts: string[];
  if (online) {
    const ledger = await readLedger();
    ledgerSeeded = ledger.seeded;
    pendingScripts = scripts.filter((script) => !ledger.applied.has(script));
  } else {
    // Offline preview: best effort — only scripts touched by this diff.
    pendingScripts = scripts.filter((script) => changedSet.has(`${MIGRATIONS_DIR}/${script}`));
  }
  const pending: IPendingMigration[] = pendingScripts.map((script) => ({
    script,
    ...readMigration(script),
    changedInDiff: changedSet.has(`${MIGRATIONS_DIR}/${script}`),
  }));

  const facts: IReleaseFacts = {
    project: PROJECT_ID,
    base: baseSha,
    head: headSha,
    mode: deployAll ? 'deploy-all' : 'diff',
    online,
    changedFiles: changed,
    web: webFacts(baseSha, headSha, changed, deployAll),
    rules: {
      firestoreRules: deployAll || changedSet.has(RULES_FILES.firestoreRules),
      firestoreIndexes: deployAll || changedSet.has(RULES_FILES.firestoreIndexes),
      storageRules: deployAll || changedSet.has(RULES_FILES.storageRules),
    },
    workspaceAgentKnowledge: workspaceAgentKnowledgeFacts(changedSet, () => fileAt(headSha, WORKSPACE_AGENT_KNOWLEDGE_PATH)),
    functions: {
      exports,
      forceAll: { value: forceAllReasons.length > 0, reasons: forceAllReasons },
      graphAffected,
      ...(legacy === undefined ? {} : { importGraphAffectedCount: forceAllReasons.length > 0 ? exports.length : legacy }),
      typeOnlyChanges,
      deletedFunctions,
      missingSecrets,
      runtimeServiceAccounts,
    },
    migrations: { ledgerSeeded, pending },
    diff: diffExcerpt(baseSha, headSha, changed),
  };

  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, `${JSON.stringify(facts, null, 2)}\n`);
  const summary = [
    `changed files: ${changed.length}`,
    `web: ${facts.web.deploy}`,
    `functions selected by change analysis: ${graphAffected.length}/${exports.length}${facts.functions.forceAll.value ? ' (force all)' : ''}`,
    `pending migrations: ${pending.length}`,
  ];
  console.log(`Release facts → ${out}\n  ${summary.join('\n  ')}`);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
