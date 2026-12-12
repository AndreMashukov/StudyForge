import { describe, expect, it } from 'vitest';
import { onlyAddsTypeScriptAliases } from './function-build-config';

const existing = { '@shared-types/*': ['libs/shared-types/src/*'], '@api': ['libs/api/src/index.ts'] };

function config(paths: Record<string, string[]> = existing, target = 'es2015') {
  return JSON.stringify({ compilerOptions: { target, paths } });
}

describe('onlyAddsTypeScriptAliases', () => {
  it('lets the compiled comparison handle a new exact alias', () => {
    expect(onlyAddsTypeScriptAliases(config(), config({
      ...existing,
      '@study-forge/provider-pricing': ['libs/provider-pricing/src/index.ts'],
    }))).toBe(true);
  });

  it('forces a broad deploy if a compiler option or existing alias changes', () => {
    expect(onlyAddsTypeScriptAliases(config(), config(existing, 'esnext'))).toBe(false);
    expect(onlyAddsTypeScriptAliases(config(), config({ ...existing, '@api': ['other/index.ts'] }))).toBe(false);
    expect(onlyAddsTypeScriptAliases(config(), config({ ...existing, '@api': [] }))).toBe(false);
  });

  it('forces a broad deploy when an alias shadows a wildcard or introduces a wildcard', () => {
    expect(onlyAddsTypeScriptAliases(config(), config({ ...existing, '@shared-types/new': ['new.ts'] }))).toBe(false);
    expect(onlyAddsTypeScriptAliases(config(), config({ ...existing, '@new/*': ['new/*'] }))).toBe(false);
  });

  it('requires readable configurations from both revisions', () => {
    expect(onlyAddsTypeScriptAliases(null, config())).toBe(false);
    expect(onlyAddsTypeScriptAliases(config(), '{"compilerOptions":')).toBe(false);
  });
});
