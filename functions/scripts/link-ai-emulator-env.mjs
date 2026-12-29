import { lstatSync, readdirSync, symlinkSync } from 'node:fs';
import { resolve } from 'node:path';

const functionsRoot = resolve(import.meta.dirname, '..');
const aiRoot = resolve(functionsRoot, 'ai');

// The emulator reads environment and secret files separately for each codebase.
// Keep local overrides in their original location unless the AI codebase has
// an explicit override of its own. This script runs only for local emulation.
for (const name of readdirSync(functionsRoot)) {
  if (!(name === '.env' || (name.startsWith('.env.') && !name.endsWith('.example')) || name === '.secret.local')) continue;
  const destination = resolve(aiRoot, name);
  if (lstatSync(destination, { throwIfNoEntry: false })) continue;
  symlinkSync(`../${name}`, destination, 'file');
}
