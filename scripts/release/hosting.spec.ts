import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { run } from './exec';
import { fingerprintHosting, publishHosting } from './hosting';

vi.mock('./exec', () => ({ run: vi.fn() }));

const plan = {
  head: '123456789abcdef',
  mode: 'diff',
  project: 'study-forge-test',
  web: { deploy: true, reasons: ['nx: project `web` is affected'] },
} satisfies Parameters<typeof publishHosting>[0];

const defaultConfig = {
  public: 'dist/web',
  ignore: ['**/*.tmp'],
  rewrites: [{ source: '**', destination: '/index.html' }],
};

let root: string;

function config(hosting: unknown = defaultConfig): void {
  writeFileSync(join(root, 'firebase.json'), JSON.stringify({ hosting }));
}

function setLiveRelease(message: string, type = 'DEPLOY'): void {
  vi.mocked(run).mockReturnValue({
    status: 0,
    stderr: '',
    stdout: JSON.stringify({
      result: {
        channels: [
          { name: 'sites/test/channels/preview', release: { type: 'DEPLOY', message } },
          { name: 'sites/test/channels/live', release: { type, message } },
        ],
      },
    }),
  });
}

function currentMessage(): string {
  const content = fingerprintHosting(root);
  if (!content) throw new Error('Expected fingerprint for the fixture');
  return `release 7654321 web [hosting-v1:${content.digest}]`;
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'studyforge-hosting-test-'));
  mkdirSync(join(root, 'dist/web'), { recursive: true });
  writeFileSync(join(root, 'dist/web/index.html'), 'Published site');
  config();
  vi.mocked(run).mockReset();
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe('Hosting publish', () => {
  it('uses Nx as the build gate and skips looking up Hosting when web is unaffected', async () => {
    const publish = vi.fn();
    await publishHosting({ ...plan, web: { deploy: false, reasons: [] } }, publish, root);
    expect(run).not.toHaveBeenCalled();
    expect(publish).not.toHaveBeenCalled();
  });

  it('skips when the deployable files and Hosting configuration match live', async () => {
    setLiveRelease(currentMessage());
    writeFileSync(join(root, 'dist/web/build.tmp'), 'Ignored by Firebase');
    const publish = vi.fn();

    await publishHosting(plan, publish, root);

    expect(publish).not.toHaveBeenCalled();
    expect(run).toHaveBeenCalledOnce();
  });

  it('publishes when the bytes of a web page change', async () => {
    setLiveRelease(currentMessage());
    writeFileSync(join(root, 'dist/web/index.html'), 'Updated site');
    const publish = vi.fn();

    await publishHosting(plan, publish, root);

    expect(publish).toHaveBeenCalledExactlyOnceWith(currentMessage().replace('7654321', '1234567'));
  });

  it('publishes when a deployed file is removed', async () => {
    const obsolete = join(root, 'dist/web/old.js');
    writeFileSync(obsolete, 'No longer part of the build');
    const previous = currentMessage();
    setLiveRelease(previous);
    rmSync(obsolete);
    const publish = vi.fn();

    await publishHosting(plan, publish, root);

    expect(publish).toHaveBeenCalledExactlyOnceWith(currentMessage().replace('7654321', '1234567'));
    expect(currentMessage()).not.toBe(previous);
  });

  it('publishes when a rewrite or header changes even if all files match', async () => {
    const previous = currentMessage();
    setLiveRelease(previous);
    config({
      ...defaultConfig,
      rewrites: [{ source: '**', destination: '/fallback.html' }],
      headers: [{ source: '**', headers: [{ key: 'Cache-Control', value: 'no-store' }] }],
    });
    const publish = vi.fn();

    await publishHosting(plan, publish, root);

    expect(publish).toHaveBeenCalledOnce();
    expect(currentMessage()).not.toBe(previous);
  });

  it.each(['old release without metadata', 'rolled back', 'lookup failed'])(
    'publishes when it cannot establish a live baseline (%s)',
    async (scenario) => {
      if (scenario === 'lookup failed') {
        vi.mocked(run).mockReturnValue({ status: 1, stdout: '', stderr: '' });
      } else {
        setLiveRelease(
          scenario === 'rolled back' ? currentMessage() : 'release 7654321 web',
          scenario === 'rolled back' ? 'ROLLBACK' : 'DEPLOY',
        );
      }
      const publish = vi.fn();

      await publishHosting(plan, publish, root);

      expect(publish).toHaveBeenCalledExactlyOnceWith(currentMessage().replace('7654321', '1234567'));
    },
  );

  it('honors deploy-all and stamps the fingerprint for future releases', async () => {
    setLiveRelease(currentMessage());
    const publish = vi.fn();
    await publishHosting({ ...plan, mode: 'deploy-all' }, publish, root);
    expect(run).not.toHaveBeenCalled();
    expect(publish).toHaveBeenCalledExactlyOnceWith(currentMessage().replace('7654321', '1234567'));
  });

  it('publishes configurations with dynamic server rewrites without attempting deduplication', async () => {
    config({
      ...defaultConfig,
      rewrites: [{ source: '/api/**', function: { functionId: 'api', pinTag: true } }],
    });
    const publish = vi.fn();
    await publishHosting(plan, publish, root);
    expect(run).not.toHaveBeenCalled();
    expect(publish).toHaveBeenCalledExactlyOnceWith('release 1234567 web');
  });
});
