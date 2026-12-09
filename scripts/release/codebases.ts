import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';

export const DEFAULT_CODEBASE = 'default';
export const FUNCTION_CODEBASE_LABEL = 'firebase-functions-codebase';

const codebaseName = /^[a-z0-9_-]{1,62}$/;
const functionName = /^[A-Za-z][A-Za-z0-9_]{0,62}$/;
const workspacePath = /^(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_.-]+$/;
const source = z.string().regex(workspacePath).refine((path) => path !== '.' && path !== '..');
const codebase = z.object({
  codebase: z.string().regex(codebaseName).default(DEFAULT_CODEBASE),
  source,
  runtime: z.string().optional(),
  ignore: z.array(z.string()).default(['node_modules', '.git']),
}).passthrough();
const configSchema = z.object({ functions: z.union([codebase, z.array(codebase).nonempty()]) });
const manifestSchema = z.object({ main: source });

export interface IFunctionCodebase {
  name: string;
  source: string;
  entry: string;
  bundle: string;
  deploymentConfig: Record<string, unknown>;
}

export function readCodebases(root = process.cwd()): IFunctionCodebase[] {
  const config = configSchema.parse(JSON.parse(readFileSync(join(root, 'firebase.json'), 'utf8'))).functions;
  const entries = Array.isArray(config) ? config : [config];
  if (new Set(entries.map((entry) => entry.codebase)).size !== entries.length) {
    throw new Error('Firebase configuration defines a codebase more than once');
  }
  return entries.map(({ codebase: name, source, ...config }) => {
    const { main } = manifestSchema.parse(JSON.parse(readFileSync(join(root, source, 'package.json'), 'utf8')));
    return {
      name,
      source,
      entry: join(source, 'src/index.ts'),
      bundle: join(source, main),
      deploymentConfig: config,
    };
  });
}

export function functionSelector(name: string, codebase: string): string {
  if (!functionName.test(name)) throw new Error(`Refusing unsafe function name: ${name}`);
  if (!codebaseName.test(codebase)) throw new Error(`Refusing unsafe codebase name: ${codebase}`);
  return `functions:${codebase}:${name}`;
}
