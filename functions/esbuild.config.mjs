import * as esbuild from 'esbuild';
import { readFile } from 'node:fs/promises';
import { isBuiltin } from 'node:module';
import { resolve } from 'node:path';
import { externalPackages } from './esbuild.externals.mjs';

const workspaceRoot = resolve(import.meta.dirname, '..');

async function build() {
  const { functions } = JSON.parse(await readFile(resolve(workspaceRoot, 'firebase.json'), 'utf8'));
  const codebases = Array.isArray(functions) ? functions : [functions];
  await Promise.all(codebases.map(async ({ source }) => {
    const sourceDirectory = resolve(workspaceRoot, source);
    const { main, dependencies = {}, optionalDependencies = {} } = JSON.parse(
      await readFile(resolve(sourceDirectory, 'package.json'), 'utf8'),
    );
    const { metafile } = await esbuild.build({
      entryPoints: [resolve(sourceDirectory, 'src/index.ts')],
      bundle: true,
      platform: 'node',
      target: 'node22',
      format: 'cjs',
      outfile: resolve(sourceDirectory, main),
      sourcemap: true,
      tsconfig: resolve(workspaceRoot, 'tsconfig.base.json'),
      external: externalPackages,
      metafile: true,
      logLevel: 'info',
    });
    // Local Node resolution can find packages in an ancestor directory. Firebase
    // installs each deployment package using only the dependencies it declares.
    for (const { imports } of Object.values(metafile.outputs)) {
      for (const { path, external } of imports) {
        if (!external || isBuiltin(path)) continue;
        const name = path.split('/').slice(0, path.startsWith('@') ? 2 : 1).join('/');
        if (!Object.hasOwn(dependencies, name) && !Object.hasOwn(optionalDependencies, name)) {
          throw new Error(`${source}/package.json is missing the runtime dependency ${name}`);
        }
      }
    }
  }));
}

build().catch((error) => {
  console.error(error);
  process.exit(1);
});
