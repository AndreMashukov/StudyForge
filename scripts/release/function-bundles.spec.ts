import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { build } from 'esbuild';
import { describe, expect, it } from 'vitest';
import { indexSetupSource, loadExternals, parseIndexModules } from './function-graph';
import { readCodebases } from './codebases';

async function bundleEndpoint(name: string): Promise<string> {
  const owner = readCodebases().map(({ entry }) => {
    const source = readFileSync(entry, 'utf8');
    return { entry, source, index: parseIndexModules(source) };
  }).find(({ index }) => index.reExports.has(name));
  if (!owner) throw new Error(`Missing Firebase export ${name}`);
  const { entry, source: indexSource, index } = owner;
  const specifier = index.reExports.get(name);
  const binding = index.reExportBindings.get(name);
  if (!specifier || !binding) throw new Error(`Missing Firebase export ${name}`);
  const { outputFiles } = await build({
    stdin: {
      contents: `${indexSetupSource(indexSource)}\nexport { ${binding} as ${name} } from ${JSON.stringify(specifier)};`,
      resolveDir: resolve(dirname(entry)),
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

describe('shared types in Firebase bundles', () => {
  // Unused shared code in a bundle redeploys that function whenever the code changes.
  // Usual cause: an `await import()` of a local module, or a load-time side effect.
  it('keeps scratch pad code out of unrelated functions', async () => {
    // Part of scratchPadAttemptSchema. A schema is a call, so esbuild keeps it unless
    // the whole module is dropped; an unused constant would go either way.
    const marker = '.uuid(),question:';
    expect(await bundleEndpoint('evaluateScratchPadAnswerCallable')).toContain(marker);
    const unrelated = ['createBillingPortalSession', 'stripeBillingWebhook', 'createApiKey', 'generateQuiz'];
    const bundles = await Promise.all(unrelated.map(bundleEndpoint));
    expect(unrelated.filter((_, index) => bundles[index].includes(marker))).toEqual([]);
  });

  // These functions store or read files, so they carry the storage check, which needs
  // only the plan's limits. With the feature list in it, each new feature redeploys them.
  it('keeps the plan feature list out of functions that only check storage', async () => {
    const marker = 'scratchPadTranscription';
    expect(await bundleEndpoint('getUsageSummary')).toContain(marker);
    const storageOnly = ['syncDocumentSearchRecord', 'clearScratchPadAvoidedQuestions', 'startDocumentVoice'];
    const bundles = await Promise.all(storageOnly.map(bundleEndpoint));
    expect(bundles.every((bundle) => bundle.includes('storageLimitBytes'))).toBe(true);
    expect(storageOnly.filter((_, index) => bundles[index].includes(marker))).toEqual([]);
  });
});

describe('feature boundaries in Firebase bundles', () => {
  it('keeps sample library and billing setup out of skipping onboarding', async () => {
    const [bootstrap, skip] = await Promise.all([
      bundleEndpoint('bootstrapUserProfile'),
      bundleEndpoint('skipOnboarding'),
    ]);
    expect(bootstrap).toContain('Could not create the sample library');
    expect(bootstrap).toContain('billingConfig');
    expect(skip).not.toContain('Could not create the sample library');
    expect(skip).not.toContain('billingConfig');
  });

  it('keeps evaluation implementation out of generation, billing and account functions', async () => {
    const marker = 'Diagram Quiz: Golden Dataset';
    expect(await bundleEndpoint('syncArtifactGoldenCase')).toContain(marker);
    const unrelated = ['generateDiagramQuiz', 'stripeBillingWebhook', 'skipOnboarding'];
    const bundles = await Promise.all(unrelated.map(bundleEndpoint));
    expect(unrelated.filter((_, index) => bundles[index].includes(marker))).toEqual([]);
  });

  it('keeps Stripe portal implementation out of usage summary functions', async () => {
    const marker = 'studyforge_portal_v1';
    expect(await bundleEndpoint('createBillingPortalSession')).toContain(marker);
    const unrelated = ['getUsageSummary', 'refreshUsageSummary'];
    const bundles = await Promise.all(unrelated.map(bundleEndpoint));
    expect(unrelated.filter((_, index) => bundles[index].includes(marker))).toEqual([]);
  });
});
