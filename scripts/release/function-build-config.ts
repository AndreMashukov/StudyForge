import { isDeepStrictEqual } from 'node:util';
import ts from 'typescript';
import { z } from 'zod';

const configSchema = z.object({
  compilerOptions: z.object({
    paths: z.record(z.string(), z.array(z.string())),
  }).passthrough(),
}).passthrough();

function parseConfig(source: string | null) {
  if (source === null) return null;
  const { config, error } = ts.parseConfigFileTextToJson('tsconfig.base.json', source);
  if (error) return null;
  const parsed = configSchema.safeParse(config);
  return parsed.success ? parsed.data : null;
}

/** New, non-overlapping aliases can be checked by comparing the compiled functions. */
export function onlyAddsTypeScriptAliases(beforeSource: string | null, afterSource: string | null): boolean {
  const before = parseConfig(beforeSource);
  const after = parseConfig(afterSource);
  if (!before || !after) return false;

  const { compilerOptions: { paths: oldPaths, ...oldOptions }, ...oldConfig } = before;
  const { compilerOptions: { paths: newPaths, ...newOptions }, ...newConfig } = after;
  if (!isDeepStrictEqual(oldConfig, newConfig) || !isDeepStrictEqual(oldOptions, newOptions)) {
    return false;
  }

  const previousAliases = Object.keys(oldPaths);
  const currentExistingAliases = Object.keys(newPaths).filter((alias) => Object.hasOwn(oldPaths, alias));
  if (
    !isDeepStrictEqual(previousAliases, currentExistingAliases) ||
    previousAliases.some((alias) => !isDeepStrictEqual(oldPaths[alias], newPaths[alias]))
  ) {
    return false;
  }

  const wildcards = previousAliases.filter((alias) => alias.includes('*'));
  return Object.keys(newPaths).every((alias) => {
    if (Object.hasOwn(oldPaths, alias)) return true;
    if (alias.includes('*')) return false;
    return wildcards.every((wildcard) => {
      const [prefix, suffix] = wildcard.split('*');
      return !alias.startsWith(prefix) || !alias.endsWith(suffix);
    });
  });
}
