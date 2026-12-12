import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { z } from 'zod';
import { FIREBASE_CLI } from './config';
import { run } from './exec';
import type { IReleasePlan } from './schema';

const staticSiteSchema = z.object({
  public: z.string().min(1),
  site: z.string().min(1).optional(),
  ignore: z.array(z.string()).default([]),
  rewrites: z.array(z.object({ destination: z.string() }).strict().extend({
    source: z.string().optional(),
    regex: z.string().optional(),
  })).optional(),
}).passthrough();

const liveReleaseSchema = z.object({
  result: z.object({
    channels: z.array(z.object({
      name: z.string(),
      release: z.object({
        message: z.string().optional(),
        type: z.string(),
      }).optional(),
    })),
  }),
});

interface IHostingFingerprint {
  digest: string;
  site?: string;
}

type HostingPlan = Pick<IReleasePlan, 'head' | 'mode' | 'project' | 'web'>;

function hash(value: string | Buffer): string {
  return createHash('sha256').update(value).digest('hex');
}

function sortedJson(_key: string, value: unknown): unknown {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return value;
  }
  const record = z.record(z.string(), z.unknown()).parse(value);
  return Object.fromEntries(Object.keys(record).sort().map((key) => [key, record[key]]));
}

function hostingUploadFiles(publicDir: string, ignore: string[]): string[] {
  // Use the pinned CLI's uploader file list so the fingerprint respects the same ignores.
  const picker: unknown = require('firebase-tools/lib/listFiles');
  if (typeof picker !== 'object' || picker === null || !('listFiles' in picker) || typeof picker.listFiles !== 'function') {
    throw new Error('Firebase CLI upload file matcher is unavailable');
  }
  return z.array(z.string()).parse(picker.listFiles(publicDir, ignore)).sort();
}

export function fingerprintHosting(root: string): IHostingFingerprint | null {
  const configFile: unknown = JSON.parse(readFileSync(resolve(root, 'firebase.json'), 'utf8'));
  const config = z.object({ hosting: staticSiteSchema }).safeParse(configFile);
  if (!config.success) return null;

  const site = config.data.hosting;
  // Target aliases, framework builds, and lifecycle hooks can change the served content during deployment.
  if (['target', 'source', 'predeploy', 'postdeploy'].some((key) => Object.hasOwn(site, key))) {
    return null;
  }

  const publicDir = resolve(root, site.public);
  const relativeDir = relative(root, publicDir);
  if (isAbsolute(relativeDir) || relativeDir === '..' || relativeDir.startsWith(`..${sep}`)) {
    return null;
  }

  const files = hostingUploadFiles(publicDir, site.ignore);
  if (files.length === 0) return null;
  const manifest = files.map((file) => [file, hash(readFileSync(resolve(publicDir, file)))]);
  const { version } = z.object({ version: z.string() }).parse(require('firebase-tools/package.json'));
  return {
    digest: hash(JSON.stringify({ cliVersion: version, config: site, files: manifest }, sortedJson)),
    site: site.site,
  };
}

function liveHostingDigest(project: string, site: string | undefined, cwd: string): string | null {
  const args = ['hosting:channel:list', '--project', project, '--non-interactive', '--json'];
  if (site) args.push('--site', site);
  const response = run(FIREBASE_CLI, args, { cwd, timeout: 30_000 });
  if (response.status !== 0) throw new Error(`Firebase channel lookup failed (${response.status})`);

  const parsed = liveReleaseSchema.parse(JSON.parse(response.stdout));
  const live = parsed.result.channels.find(({ name }) => name.endsWith('/channels/live'));
  if (live?.release?.type !== 'DEPLOY') return null;
  return live.release.message?.match(/^release [a-f0-9]{7} web \[hosting-v1:([a-f0-9]{64})\]$/)?.[1] ?? null;
}

export async function publishHosting(
  plan: HostingPlan,
  publish: (message: string) => Promise<void>,
  root = process.cwd(),
): Promise<void> {
  if (!plan.web.deploy) return;

  const message = `release ${plan.head.slice(0, 7)} web`;
  let fingerprint: IHostingFingerprint | null = null;
  try {
    fingerprint = fingerprintHosting(root);
  } catch (error) {
    console.warn('Could not fingerprint the Hosting build. Continuing with publish.', error instanceof Error ? error.message : String(error));
  }

  if (fingerprint && plan.mode !== 'deploy-all') {
    try {
      if (liveHostingDigest(plan.project, fingerprint.site, root) === fingerprint.digest) {
        console.log('Hosting files and configuration match the live release. Skipping publish.');
        return;
      }
    } catch (error) {
      console.warn('Could not verify the live Hosting fingerprint. Continuing with publish.', error instanceof Error ? error.message : String(error));
    }
  }

  await publish(fingerprint ? `${message} [hosting-v1:${fingerprint.digest}]` : message);
}
