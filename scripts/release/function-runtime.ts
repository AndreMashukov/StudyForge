import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { build } from 'esbuild';
import ts from 'typescript';
import { readCodebases, type IFunctionCodebase } from './codebases';
import { runOrThrow } from './exec';
import { indexSetupSource, loadExternals, parseIndexModules } from './function-graph';
import type { IDiscoveredExport, IIndexModules } from './function-graph';
import type { IGraphHit } from './schema';

interface ICodebaseSource {
  codebase: IFunctionCodebase;
  source: string;
  index: IIndexModules;
}

function codebaseSources(root: string): ICodebaseSource[] {
  return readCodebases(root).map((codebase) => {
    const source = readFileSync(join(root, codebase.entry), 'utf8');
    return { codebase, source, index: parseIndexModules(source) };
  });
}

async function withSourceAt<T>(
  revision: string,
  checkout: string,
  work: (root: string) => Promise<T>,
): Promise<T> {
  const directory = mkdtempSync(join(tmpdir(), 'studyforge-release-'));
  try {
    const archive = join(directory, 'source.tar');
    runOrThrow('git', ['archive', '--format=tar', '--output', archive, revision], { cwd: checkout });
    runOrThrow('tar', ['-xf', archive, '-C', directory]);
    // root-dependencies.ts checks package and toolchain changes. Both sides of
    // the source comparison deliberately resolve the same installed packages.
    const dependencyDirectories = new Set([
      'node_modules',
      'functions/node_modules',
      ...readCodebases(checkout).map(({ source }) => join(source, 'node_modules')),
    ]);
    for (const dependencyDirectory of dependencyDirectories) {
      const target = resolve(checkout, dependencyDirectory);
      const link = join(directory, dependencyDirectory);
      if (existsSync(target) && existsSync(dirname(link))) symlinkSync(target, link, 'dir');
    }
    return await work(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

export function compareFunctionRevisions(
  base: string,
  head: string,
  discovered: IDiscoveredExport[],
  changedFiles: string[],
  checkout = process.cwd(),
): Promise<IGraphHit[]> {
  // esbuild includes paths to bundled CommonJS modules in generated wrappers.
  // Both snapshots must have the same layout relative to their shared dependencies.
  return withSourceAt(base, checkout, (baseRoot) =>
    withSourceAt(head, checkout, (headRoot) =>
      compareFunctionRuntime(baseRoot, headRoot, discovered, changedFiles),
    ),
  );
}

/** Top-level named function declarations in a CommonJS bundle are hoisted. A
 * module move can reorder them without changing the code that runs. Preserve
 * the order and text of every other statement, including the directive prologue.
 */
function normalizeCompiledJavaScript(source: string): string {
  const file = ts.createSourceFile('bundle.js', source, ts.ScriptTarget.ESNext, false, ts.ScriptKind.JS);
  const raw = () => JSON.stringify(['raw', source]);
  if (!('parseDiagnostics' in file) || !Array.isArray(file.parseDiagnostics) || file.parseDiagnostics.length > 0) {
    return raw();
  }

  const declarations = new Map<string, string>();
  const statements: string[] = [];
  for (const statement of file.statements) {
    if (!ts.isFunctionDeclaration(statement)) {
      statements.push(statement.getText(file));
      continue;
    }
    const name = statement.name?.text;
    // Repeated names can change which declaration supplies the hoisted binding.
    if (!name || !statement.body || declarations.has(name)) return raw();
    declarations.set(name, statement.getText(file));
  }

  let directiveCount = 0;
  for (const statement of file.statements) {
    if (!ts.isExpressionStatement(statement) || !ts.isStringLiteral(statement.expression)) break;
    directiveCount++;
  }
  return JSON.stringify([ts.getShebang(source), directiveCount, statements, [...declarations.values()].sort()]);
}

export function compiledJavaScriptChanged(before: string | undefined, after: string | undefined): boolean {
  if (before === undefined || after === undefined) return true;
  return before !== after && normalizeCompiledJavaScript(before) !== normalizeCompiledJavaScript(after);
}

async function compileFunctions(
  root: string,
  { codebase: { entry }, source, index }: ICodebaseSource,
  names: string[],
  external: string[],
): Promise<Map<string, string>> {
  if (names.length === 0) return new Map();
  const setup = indexSetupSource(source);
  const entries = new Map<string, string>();
  for (const name of names) {
    const specifier = index.reExports.get(name);
    const binding = index.reExportBindings.get(name);
    const declaration = index.inlineDeclarations.get(name);
    if (declaration === undefined && (specifier === undefined || binding === undefined)) {
      throw new Error(`Cannot isolate ${name} from ${entry}`);
    }
    const selectedExport = declaration ?? `export { ${binding} as ${name} } from ${JSON.stringify(specifier)};`;
    entries.set(name, `${setup}\n${selectedExport}`);
  }

  const resolveDir = resolve(root, dirname(entry));
  const result = await build({
    absWorkingDir: root,
    entryPoints: names.map((name) => ({ in: `release-function:${name}`, out: name })),
    outdir: 'release-function-output',
    bundle: true,
    platform: 'node',
    target: 'node22',
    format: 'cjs',
    tsconfig: 'tsconfig.base.json',
    external,
    write: false,
    // Normalize emitted syntax and remove source path comments. Keep identifiers
    // and exclude sourcemaps so the comparison can account for moved declarations.
    minifyWhitespace: true,
    minifySyntax: true,
    legalComments: 'none',
    logLevel: 'silent',
    plugins: [{
      name: 'release-function-entry',
      setup(plugin) {
        plugin.onResolve({ filter: /^release-function:/ }, ({ path }) => ({
          path: path.slice('release-function:'.length),
          namespace: 'release-function',
        }));
        plugin.onLoad({ filter: /.*/, namespace: 'release-function' }, ({ path }) => ({
          contents: entries.get(path),
          resolveDir,
          loader: 'ts',
        }));
      },
    }],
  });
  const outputs = new Map(result.outputFiles.map((file) => [basename(file.path), file.text]));
  return new Map(names.map((name) => {
    const source = outputs.get(`${name}.js`);
    if (source === undefined) throw new Error(`Missing compiled JavaScript for ${name}`);
    return [name, source];
  }));
}

function codebaseFileChanged(path: string, codebases: IFunctionCodebase[], candidate: IFunctionCodebase): boolean {
  // Nested codebases have their own runtime dependencies and environment files.
  const owner = codebases
    .filter(({ source }) => path.startsWith(`${source}/`))
    .sort((a, b) => b.source.length - a.source.length)[0];
  if (owner?.name !== candidate.name) return false;
  const relative = path.slice(candidate.source.length + 1);
  return /^(?:package(?:-lock)?\.json|npm-shrinkwrap\.json|yarn\.lock|\.npmrc|\.yarnrc(?:\.yml)?|\.nvmrc|\.runtimeconfig\.json|\.env(?:\..+)?)$/.test(relative) &&
    !relative.endsWith('.example');
}

export async function compareFunctionRuntime(
  baseRoot: string,
  headRoot: string,
  discovered: IDiscoveredExport[],
  changedFiles: string[],
): Promise<IGraphHit[]> {
  const before = codebaseSources(baseRoot);
  const after = codebaseSources(headRoot);
  const external = await loadExternals();
  const previousOwner = new Map(before.flatMap(({ codebase, index }) =>
    [...index.reExports.keys(), ...index.inlineExports].map((name) => [name, codebase.name]),
  ));
  const codebases = after.map(({ codebase }) => codebase);
  const hits = await Promise.all(after.map(async (current) => {
    const { codebase, index } = current;
    const toCompare = discovered.filter((entry) => entry.codebase === codebase.name);
    if (toCompare.length === 0) return [];
    const old = before.find((entry) => entry.codebase.name === codebase.name);
    const reasons = changedFiles
      .filter((file) => codebaseFileChanged(file, codebases, codebase))
      .map((file) => `${file} changed (runtime configuration for codebase ${codebase.name})`);
    if (old && (!isDeepStrictEqual(old.codebase.deploymentConfig, codebase.deploymentConfig) ||
                old.codebase.source !== codebase.source || old.codebase.bundle !== codebase.bundle)) {
      reasons.push(`Firebase deployment configuration changed for codebase ${codebase.name}`);
    }

    const named = toCompare.map((entry) => entry.name);
    const common = named.filter((name) => previousOwner.get(name) === codebase.name);
    let compiledBefore: Map<string, string> | undefined;
    let compiledAfter: Map<string, string> | undefined;
    if (old && reasons.length === 0) {
      try {
        if (old.index.unsupportedExports || old.index.starModules.length > 0 ||
            index.unsupportedExports || index.starModules.length > 0) {
          throw new Error('Unsupported entry point exports');
        }
        [compiledBefore, compiledAfter] = await Promise.all([
          compileFunctions(baseRoot, old, common, external),
          compileFunctions(headRoot, current, common, external),
        ]);
      } catch (error) {
        const message = error instanceof Error ? error.message.split('\n')[0] : String(error);
        reasons.push(`Could not compare compiled functions in codebase ${codebase.name}: ${message}`);
      }
    }

    return named.flatMap((name) => {
      const changes = [...reasons];
      const previous = previousOwner.get(name);
      if (previous === undefined) {
        changes.push('new function export in this release');
      } else if (previous !== codebase.name) {
        changes.unshift(`Firebase codebase changed from ${previous} to ${codebase.name}`);
      } else if (compiledBefore && compiledAfter && compiledJavaScriptChanged(compiledBefore.get(name), compiledAfter.get(name))) {
        changes.push('compiled function JavaScript changed');
      }
      return changes.length > 0 ? [{ name, reasons: changes }] : [];
    });
  }));
  return hits.flat().sort((a, b) => a.name.localeCompare(b.name));
}
