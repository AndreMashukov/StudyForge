/**
 * Decide whether a change to the root package.json or yarn.lock can change what functions run.
 *
 * The compiled comparison resolves both revisions against the installed (head) packages, so it
 * can't see a package version change. This check covers that gap: it selects every function when
 * the build toolchain or a package bundled from the root node_modules may have resolved
 * differently at the base. Packages that nothing bundles, such as UI libraries, are ignored.
 */
import { isDeepStrictEqual } from 'node:util';
import { build, type Metafile } from 'esbuild';
import { z } from 'zod';
import { readCodebases } from './codebases';
import { FUNCTION_TOOLCHAIN_PACKAGES } from './config';
import { loadExternals } from './function-graph';

export const ROOT_MANIFEST = 'package.json';
export const ROOT_LOCKFILE = 'yarn.lock';

export interface IRootDependencies {
  manifest: string | null;
  lockfile: string | null;
}

export interface IBundledPackages {
  /** Packages whose files are read from the root node_modules. */
  packages: Set<string>;
  /** Imports between packages. `importer` is null for this repository's own source. */
  imports: { importer: string | null; target: string }[];
}

interface ILockEntry {
  version: string;
  dependencies: Set<string>;
  /** Everything yarn recorded for the entry: version, tarball, integrity and dependency ranges. */
  body: string;
}

const ranges = z.record(z.string(), z.string()).default({});
const manifestSchema = z.object({
  dependencies: ranges,
  devDependencies: ranges,
  optionalDependencies: ranges,
}).passthrough();

const PACKAGE_DIRECTORY = 'node_modules/';

/** `@scope/name@^1.0.0` → `@scope/name` */
function patternName(pattern: string): string {
  const separator = pattern.indexOf('@', 1);
  if (separator < 0) throw new Error(`Unrecognized yarn.lock pattern: ${pattern}`);
  return pattern.slice(0, separator);
}

function unquote(text: string): string {
  return text.replace(/^"(.*)"$/, '$1');
}

/** Yarn v1 lockfile → one entry per `name@range` pattern. Throws on anything it doesn't recognize. */
export function parseLockfile(source: string): Map<string, ILockEntry> {
  if (!source.includes('# yarn lockfile v1')) throw new Error('yarn.lock is not a Yarn v1 lockfile');
  const entries = new Map<string, ILockEntry>();
  const blocks = source
    .replace(/\r\n/g, '\n')
    .split(/\n{2,}/)
    .map((block) => block.split('\n').filter((line) => line && !line.startsWith('#')))
    .filter((lines) => lines.length > 0);

  for (const [header, ...lines] of blocks) {
    const version = lines.map((line) => /^ {2}version "(.+)"$/.exec(line)?.[1]).find(Boolean);
    if (!/^\S.*:$/.test(header) || !version || lines.some((line) => !line.startsWith('  '))) {
      throw new Error(`Unrecognized yarn.lock entry: ${header}`);
    }
    const dependencies = new Set(
      lines.flatMap((line) => {
        const name = /^ {4}("[^"]+"|\S+) /.exec(line)?.[1];
        return name ? [unquote(name)] : [];
      }),
    );
    for (const quoted of header.slice(0, -1).split(', ')) {
      const pattern = unquote(quoted);
      patternName(pattern);
      if (entries.has(pattern)) throw new Error(`Duplicate yarn.lock pattern: ${pattern}`);
      entries.set(pattern, { version, dependencies, body: lines.join('\n') });
    }
  }
  return entries;
}

function parseManifest(source: string) {
  const { dependencies, devDependencies, optionalDependencies, ...settings } = manifestSchema.parse(JSON.parse(source));
  return { ranges: new Map(Object.entries({ ...devDependencies, ...dependencies, ...optionalDependencies })), settings };
}

/** Reasons to select every function; empty when the change can't affect a function bundle. */
export function rootDependencyReasons(
  before: IRootDependencies,
  after: IRootDependencies,
  bundled: IBundledPackages,
): string[] {
  if (before.manifest === null || after.manifest === null || before.lockfile === null || after.lockfile === null) {
    return ['root package.json or yarn.lock was added or removed'];
  }
  const oldManifest = parseManifest(before.manifest);
  const newManifest = parseManifest(after.manifest);
  // Resolutions, install scripts and other settings can change any installed package.
  if (!isDeepStrictEqual(oldManifest.settings, newManifest.settings)) {
    return ['package.json settings other than dependencies changed'];
  }

  const oldLock = parseLockfile(before.lockfile);
  const newLock = parseLockfile(after.lockfile);

  // A new pattern needs no check of its own: only a changed root range, a changed importing
  // package or changed source code can start using it, and each of those is detected.
  const changed = new Set<string>();
  for (const [pattern, entry] of oldLock) {
    const current = newLock.get(pattern);
    if (current && current.body !== entry.body) changed.add(patternName(pattern));
  }
  for (const name of new Set([...oldManifest.ranges.keys(), ...newManifest.ranges.keys()])) {
    if (oldManifest.ranges.get(name) !== newManifest.ranges.get(name)) changed.add(name);
  }

  const reasons: string[] = [];
  const toolchain = FUNCTION_TOOLCHAIN_PACKAGES.filter((name) => changed.has(name));
  if (toolchain.length > 0) reasons.push(`build toolchain dependency changed: ${toolchain.join(', ')}`);
  const packages = [...bundled.packages].filter((name) => changed.has(name)).sort();
  if (packages.length > 0) reasons.push(`bundled root dependency changed: ${packages.join(', ')}`);

  // An import its importer doesn't declare gets whichever version yarn hoists, and an unrelated
  // package can change that choice. It's only predictable while the lockfile has one version.
  const locks = [oldLock, newLock];
  const versions = (name: string) =>
    new Set(locks.flatMap((lock) => [...lock].flatMap(([pattern, { version }]) => patternName(pattern) === name ? [version] : [])));
  const declares = (importer: string, target: string) =>
    [...newLock].some(([pattern, entry]) => patternName(pattern) === importer && entry.dependencies.has(target));
  const ambiguous = new Set(
    bundled.imports
      .filter(({ importer, target }) =>
        importer !== target &&
        !newManifest.ranges.has(target) &&
        !(importer !== null && declares(importer, target)) &&
        versions(target).size !== 1)
      .map(({ target }) => target),
  );
  if (ambiguous.size > 0) {
    reasons.push(`bundled root dependency is undeclared and its version is ambiguous: ${[...ambiguous].sort().join(', ')}`);
  }
  return reasons;
}

function packageName(path: string): string | null {
  const start = path.lastIndexOf(PACKAGE_DIRECTORY);
  if (start < 0) return null;
  const [first, second] = path.slice(start + PACKAGE_DIRECTORY.length).split('/');
  return first.startsWith('@') ? `${first}/${second}` : first;
}

export function bundledPackagesFrom(inputs: Metafile['inputs'], codebaseSources: string[]): IBundledPackages {
  const packages = new Set<string>();
  const imports = new Map<string, { importer: string | null; target: string }>();
  // Each codebase has its own lockfile, which the codebase comparison already covers.
  const isRootPackage = (path: string) => {
    if (packageName(path) === null || codebaseSources.some((source) => path.startsWith(`${source}/${PACKAGE_DIRECTORY}`))) return false;
    if (!path.startsWith(PACKAGE_DIRECTORY)) throw new Error(`Unexpected package location: ${path}`);
    return true;
  };
  for (const [path, input] of Object.entries(inputs)) {
    const importer = packageName(path);
    if (isRootPackage(path) && importer !== null) packages.add(importer);
    for (const { path: imported, external } of input.imports) {
      if (external || !isRootPackage(imported)) continue;
      const target = packageName(imported);
      if (target !== null) imports.set(`${importer} ${target}`, { importer, target });
    }
  }
  return { packages, imports: [...imports.values()] };
}

/** Packages that the checked-out function codebases bundle from the root node_modules. */
export async function readBundledPackages(root = process.cwd()): Promise<IBundledPackages> {
  const codebases = readCodebases(root);
  const { metafile } = await build({
    absWorkingDir: root,
    entryPoints: codebases.map(({ name, entry }) => ({ in: entry, out: name })),
    outdir: 'release-bundled-packages',
    bundle: true,
    platform: 'node',
    target: 'node22',
    format: 'cjs',
    tsconfig: 'tsconfig.base.json',
    external: await loadExternals(),
    write: false,
    metafile: true,
    logLevel: 'silent',
  });
  return bundledPackagesFrom(metafile.inputs, codebases.map(({ source }) => source));
}
