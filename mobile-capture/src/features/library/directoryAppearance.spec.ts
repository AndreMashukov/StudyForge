import { describe, expect, it } from 'vitest';
import { directoryAppearance } from './directoryAppearance';

describe('directoryAppearance', () => {
  it('maps web icon names and colors', () => {
    expect(directoryAppearance({ icon: 'Rocket', color: '#3b82f6' })).toEqual({
      icon: 'rocket-launch',
      color: '#3b82f6',
      tint: 'rgba(59, 130, 246, 0.14)',
    });
    expect(directoryAppearance({ icon: 'Folder Open' }).icon).toBe(
      'folder-open',
    );
  });

  it('expands short hex colors', () => {
    expect(directoryAppearance({ color: '#f00' }).tint).toBe(
      'rgba(255, 0, 0, 0.14)',
    );
  });

  it('falls back to a plain folder for missing or unknown values', () => {
    expect(directoryAppearance({})).toEqual({ icon: 'folder' });
    expect(
      directoryAppearance({ icon: 'Unknown', color: 'not-a-color' }),
    ).toEqual({ icon: 'folder' });
    expect(directoryAppearance({ icon: 'toString' }).icon).toBe('folder');
  });
});
