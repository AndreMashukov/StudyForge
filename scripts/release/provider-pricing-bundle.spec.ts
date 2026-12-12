import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { build } from 'esbuild';
import { describe, expect, it } from 'vitest';
import { indexSetupSource, loadExternals, parseIndexModules } from './function-graph';

async function bundleEndpoint(name: string): Promise<string> {
  const indexSource = readFileSync('functions/src/index.ts', 'utf8');
  const index = parseIndexModules(indexSource);
  const specifier = index.reExports.get(name);
  const binding = index.reExportBindings.get(name);
  if (!specifier || !binding) throw new Error(`Missing Firebase export ${name}`);
  const { outputFiles } = await build({
    stdin: {
      contents: `${indexSetupSource(indexSource)}\nexport { ${binding} as ${name} } from ${JSON.stringify(specifier)};`,
      resolveDir: resolve('functions/src'),
      loader: 'ts',
    },
    bundle: true,
    write: false,
    platform: 'node',
    target: 'node22',
    format: 'cjs',
    tsconfig: 'tsconfig.base.json',
    minifySyntax: true,
    minifyWhitespace: true,
    external: await loadExternals(),
  });
  return outputFiles[0].text;
}

describe('provider pricing in Firebase bundles', () => {
  it('includes the TTS catalog for narration and drops it from billing', async () => {
    const [narration, billing] = await Promise.all([
      bundleEndpoint('generateDocumentNarrationTask'),
      bundleEndpoint('stripeBillingWebhook'),
    ]);
    expect(narration.includes('2027-01-01')).toBe(true);
    expect(billing.includes('2027-01-01')).toBe(false);
  });
});
