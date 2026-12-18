import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { supportEventContractErrors } from './support-event-contract';

// Fixtures are shared with sf-support, which runs the same cases through its
// Python validator, so both languages accept and reject the same events.
const fixtures = resolve(__dirname, '../contracts/fixtures');

function load(kind: 'valid' | 'invalid'): [string, unknown][] {
  const folder = resolve(fixtures, kind);
  return readdirSync(folder)
    .filter((name) => name.endsWith('.json'))
    .sort()
    .map((name) => [
      name,
      JSON.parse(readFileSync(resolve(folder, name), 'utf8')),
    ]);
}

describe('support event contract', () => {
  it('has fixtures for every event type', () => {
    const names = load('valid').map(([name]) => name);
    for (const prefix of [
      'command-submitted',
      'account-snapshot-updated',
      'ask-completed',
      'ticket-updated',
    ]) {
      expect(names.some((name) => name.startsWith(prefix))).toBe(true);
    }
    expect(load('invalid').length).toBeGreaterThan(0);
  });

  it.each(load('valid'))('accepts %s exactly as written', (_name, event) => {
    expect(supportEventContractErrors(event, { strict: true })).toEqual([]);
  });

  it.each(load('invalid'))('rejects %s', (_name, event) => {
    expect(supportEventContractErrors(event)).not.toEqual([]);
  });

  it('tolerates an unknown field at runtime but not in strict mode', () => {
    const event = load('valid').find(([name]) =>
      name.startsWith('account-snapshot-updated'),
    )?.[1];
    if (!event || typeof event !== 'object') {
      throw new Error('account snapshot fixture is missing');
    }
    const withExtra = { ...event, new_field: 1 };
    expect(supportEventContractErrors(withExtra)).toEqual([]);
    expect(supportEventContractErrors(withExtra, { strict: true })).toEqual([
      '/ must NOT have additional properties (new_field)',
    ]);
  });
});
