import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { functionSelector } from './codebases';
import { runOrThrow } from './exec';
import type { IDiscoveredExport } from './function-graph';
import { compareFunctionRevisions, compareFunctionRuntime, compiledJavaScriptChanged } from './function-runtime';

const defaultName = 'default';
const supportName = 'support';
const defaultSource = 'functions';
const supportSource = 'functions/support';
const roots: string[] = [];
const defaultEntry = "import './startup';\nexport { billing, support } from './handlers';";

function fixture(files: Record<string, string> = {}, split = false): string {
  const root = mkdtempSync(join(tmpdir(), 'studyforge-function-test-'));
  roots.push(root);
  const codebase = { source: defaultSource, runtime: 'nodejs22' };
  const config = split ? [
    codebase,
    { source: supportSource, codebase: supportName, runtime: 'nodejs22' },
  ] : codebase;
  const content: Record<string, string> = {
    'firebase.json': JSON.stringify({ functions: config }),
    'tsconfig.base.json': '{}',
    'functions/package.json': '{"main":"lib/src/index.js"}',
    'functions/src/index.ts': defaultEntry,
    'functions/src/startup.ts': 'console.info("startup");',
    'functions/src/handlers.ts': [
      "import { setting } from './shared';",
      'export const billing = () => setting;',
      'export const support = () => 2;',
    ].join('\n'),
    'functions/src/shared.ts': 'export const setting = 1;',
    ...(split ? {
      'functions/support/package.json': '{"main":"lib/src/index.js"}',
      'functions/support/src/index.ts': "export { support } from '../../src/handlers';",
      'functions/src/index.ts': "import './startup';\nexport { billing } from './handlers';",
    } : {}),
    ...files,
  };
  for (const [file, text] of Object.entries(content)) {
    const path = join(root, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
  }
  return root;
}

function discovered(split = false): IDiscoveredExport[] {
  return [
    { name: 'billing', codebase: defaultName, trigger: 'https', eventType: null, secrets: [], invoker: null },
    { name: 'support', codebase: split ? supportName : defaultName, trigger: 'event', eventType: 'event', secrets: [], invoker: null },
  ];
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('compiledJavaScriptChanged', () => {
  const first = 'function first(){return 1}';
  const second = 'function second(){return first()+1}';
  const initialize = 'exports.value=second();';

  it('ignores reordering of distinct hoisted declarations across other statements', () => {
    expect(compiledJavaScriptChanged(
      `${first}${second}${initialize}`,
      `${second}${initialize}${first}`,
    )).toBe(false);
  });

  it('detects a changed declaration body even when declarations are reordered', () => {
    expect(compiledJavaScriptChanged(
      `${first}${second}${initialize}`,
      `${second}${initialize}function first(){return 2}`,
    )).toBe(true);
  });

  it('preserves the order of runtime initialization', () => {
    expect(compiledJavaScriptChanged(
      `${first}var x=first();var y=x+1;`,
      `var y=x+1;${first}var x=first();`,
    )).toBe(true);
  });

  it('preserves the binding supplied by repeated declarations', () => {
    const replacement = 'function first(){return 2}';
    expect(compiledJavaScriptChanged(
      `${first}${replacement}${initialize}`,
      `${replacement}${first}${initialize}`,
    )).toBe(true);
  });

  it('detects changes to the directive prologue when declarations move', () => {
    expect(compiledJavaScriptChanged(
      `${first}"use strict";${initialize}`,
      `"use strict";${first}${initialize}`,
    )).toBe(true);
  });
});

describe('compareFunctionRuntime', () => {
  it('selects the function using a changed value even when both exports share a module', async () => {
    const shared = 'functions/src/shared.ts';
    const result = await compareFunctionRuntime(fixture(), fixture({
      [shared]: 'export const setting = 3; export const unused = 4;',
    }), discovered(), [shared]);
    expect(result).toEqual([{ name: 'billing', reasons: ['compiled function JavaScript changed'] }]);
  });

  it('skips type changes and unused runtime exports', async () => {
    const shared = 'functions/src/shared.ts';
    const result = await compareFunctionRuntime(fixture(), fixture({
      [shared]: 'export const setting = 1; export type Domain = string; export const unused = 4;',
    }), discovered(), [shared]);
    expect(result).toEqual([]);
  });

  it('skips deployments when a shared function declaration moves to another module', async () => {
    const shared = 'functions/src/shared.ts';
    const helpers = 'functions/src/helpers.ts';
    const handlers = 'functions/src/handlers.ts';
    const first = 'export function first() { return Math.random(); }';
    const second = 'export function second() { return Date.now(); }';
    const entry = "import { first, second } from './shared'; export const billing = () => first() + second(); export const support = () => 2;";
    const base = fixture({ [shared]: `${first}\n${second}`, [handlers]: entry });
    const head = fixture({
      [shared]: `${first}\nexport { second } from './helpers';`,
      [helpers]: second,
      [handlers]: entry,
    });

    expect(await compareFunctionRuntime(base, head, discovered(), [shared, helpers])).toEqual([]);
  });

  it('includes shared startup side effects and changes to trigger options', async () => {
    const startup = 'functions/src/startup.ts';
    const changedStartup = await compareFunctionRuntime(fixture(), fixture({
      [startup]: 'console.info("changed startup");',
    }), discovered(), [startup]);
    expect(changedStartup.map(({ name }) => name)).toEqual(['billing', 'support']);

    const handlers = 'functions/src/handlers.ts';
    const trigger = (memory: number) => `export const billing = { memory: ${memory} }; export const support = () => 2;`;
    const changedOption = await compareFunctionRuntime(
      fixture({ [handlers]: trigger(512) }),
      fixture({ [handlers]: trigger(1024) }),
      discovered(),
      [handlers],
    );
    expect(changedOption.map(({ name }) => name)).toEqual(['billing']);
  });

  it('selects a function when it moves codebases, preserving its function name', async () => {
    const result = await compareFunctionRuntime(fixture(), fixture({}, true), discovered(true), [
      'functions/src/index.ts',
      'functions/support/src/index.ts',
    ]);
    expect(result).toEqual([{ name: 'support', reasons: ['Firebase codebase changed from default to support'] }]);
    expect(functionSelector('support', supportName)).toBe('functions:support:support');
  });

  it('scopes a runtime lockfile change to the owning codebase', async () => {
    const lockfile = 'functions/support/yarn.lock';
    const result = await compareFunctionRuntime(
      fixture({ [lockfile]: 'old' }, true),
      fixture({ [lockfile]: 'new' }, true),
      discovered(true),
      [lockfile],
    );
    expect(result.map(({ name }) => name)).toEqual(['support']);
  });

  it('scopes a Firebase runtime configuration change to the owning codebase', async () => {
    const config = JSON.stringify({ functions: [
      { source: defaultSource, runtime: 'nodejs22' },
      { source: supportSource, codebase: supportName, runtime: 'nodejs20' },
    ] });
    const result = await compareFunctionRuntime(
      fixture({}, true),
      fixture({ 'firebase.json': config }, true),
      discovered(true),
      ['firebase.json'],
    );
    expect(result).toEqual([{ name: 'support', reasons: ['Firebase deployment configuration changed for codebase support'] }]);
  });

  it('falls back to the full affected codebase when its exports cannot be resolved', async () => {
    const entry = 'functions/src/index.ts';
    const result = await compareFunctionRuntime(fixture({}, true), fixture({
      [entry]: "export * from './handlers';",
    }, true), discovered(true), [entry]);
    expect(result).toEqual([{ name: 'billing', reasons: [expect.stringContaining('Could not compare compiled functions in codebase default')] }]);
  });
});

it('ignores CommonJS wrapper path differences when comparing a web-only release', async () => {
  const checkout = fixture({
    '.gitignore': '/node_modules/\n',
    'node_modules/release-example/index.js': 'module.exports = { value: 1 };',
    'functions/src/startup.ts': "import example from 'release-example'; console.info(example.value);",
    'web/example.ts': 'export const label = "before";',
  });
  const git = (...args: string[]) => runOrThrow('git', args, { cwd: checkout }).trim();
  const commit = (label: string) => {
    git('add', '.');
    const tree = git('write-tree');
    return git(
      '-c', 'user.name=Release tests',
      '-c', 'user.email=release-test@example.test',
      '-c', 'commit.gpgSign=false',
      'commit-tree', tree, '-m', label,
    );
  };
  git('init', '--quiet');
  const base = commit('before');
  const webFile = 'web/example.ts';
  writeFileSync(join(checkout, webFile), 'export const label = "after";');
  const head = commit('after');

  expect(await compareFunctionRevisions(base, head, discovered(), [webFile], checkout)).toEqual([]);
});
