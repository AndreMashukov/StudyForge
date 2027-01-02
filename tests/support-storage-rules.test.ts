import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { deleteObject, getBytes, ref, uploadBytes } from 'firebase/storage';
import { afterAll, beforeAll, describe, it } from 'vitest';

const projectId = 'demo-study-forge-rules-test';
const ticketId = 'c2050f0c-83a0-48a1-ade8-5e95532151af';
const rawPath = `support-uploads/owner/${ticketId}/0`;
const safePath = `support-attachments/owner/${ticketId}/0.png`;
const image = new Uint8Array([1, 2, 3]);
const metadata = { contentType: 'image/png' };
let env: RulesTestEnvironment;

describe('Support attachment Storage rules', () => {
  beforeAll(async () => {
    env = await initializeTestEnvironment({
      projectId,
      storage: {
        rules: readFileSync(resolve(__dirname, '../storage.rules'), 'utf8'),
      },
    });
  });
  afterAll(async () => {
    await env.cleanup();
  });

  it('allows only an authenticated owner to stage the permitted image slots', async () => {
    const owner = env
      .authenticatedContext('owner', {
        firebase: { sign_in_provider: 'password' },
      })
      .storage();
    const other = env
      .authenticatedContext('other', {
        firebase: { sign_in_provider: 'password' },
      })
      .storage();
    const anonymous = env
      .authenticatedContext('owner', {
        firebase: { sign_in_provider: 'anonymous' },
      })
      .storage();
    await assertFails(uploadBytes(ref(other, rawPath), image, metadata));
    await assertFails(uploadBytes(ref(anonymous, rawPath), image, metadata));
    await assertFails(
      uploadBytes(ref(owner, rawPath.replace(/0$/, '3')), image, metadata),
    );
    await assertFails(
      uploadBytes(ref(owner, rawPath), image, { contentType: 'text/html' }),
    );
    await assertSucceeds(uploadBytes(ref(owner, rawPath), image, metadata));
    await assertFails(uploadBytes(ref(owner, rawPath), image, metadata));
    await assertFails(getBytes(ref(owner, rawPath)));
    await assertFails(deleteObject(ref(other, rawPath)));
    await assertSucceeds(deleteObject(ref(owner, rawPath)));
  });

  it('allows authenticated owner reads of validated images and denies client writes or cross-user reads', async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      await uploadBytes(ref(context.storage(), safePath), image, metadata);
    });
    const owner = env
      .authenticatedContext('owner', {
        firebase: { sign_in_provider: 'password' },
      })
      .storage();
    const other = env
      .authenticatedContext('other', {
        firebase: { sign_in_provider: 'password' },
      })
      .storage();
    const anonymous = env.unauthenticatedContext().storage();
    await assertSucceeds(getBytes(ref(owner, safePath)));
    await assertFails(getBytes(ref(other, safePath)));
    await assertFails(getBytes(ref(anonymous, safePath)));
    await assertFails(uploadBytes(ref(owner, safePath), image, metadata));
    await assertFails(deleteObject(ref(owner, safePath)));
  });
});
