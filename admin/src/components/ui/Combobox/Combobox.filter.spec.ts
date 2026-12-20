import { describe, expect, it } from 'vitest';
import { filterByLabel } from './Combobox.filter';

describe('filterByLabel', () => {
  const keywords = ['MiniMax M3.1 Flash (minimax/m3.1-flash)'];

  it('matches words case-insensitively and in any order', () => {
    expect(filterByLabel('id', 'flash minimax', keywords)).toBe(1);
  });

  it('rejects when any word is missing', () => {
    expect(filterByLabel('id', 'minimax pro', keywords)).toBe(0);
  });

  it('ignores the option value', () => {
    expect(filterByLabel('abc123', 'abc123', keywords)).toBe(0);
  });

  it('matches everything for a blank search', () => {
    expect(filterByLabel('id', '  ', keywords)).toBe(1);
  });
});
