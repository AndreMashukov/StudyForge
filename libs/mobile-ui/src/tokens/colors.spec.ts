import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { mobileUiColors } from './colors';

const css = readFileSync(path.resolve(__dirname, '../../global.css'), 'utf8');

/** `--muted-foreground: 180 180 180;` → `['mutedForeground', 'rgb(180, 180, 180)']`. */
const cssColors = [...css.matchAll(/--([a-z-]+): (\d+) (\d+) (\d+);/g)].map(
  ([, name, red, green, blue]) => [
    name.replace(/-(.)/g, (_match, letter: string) => letter.toUpperCase()),
    `rgb(${red}, ${green}, ${blue})`,
  ],
);

describe('mobileUiColors', () => {
  it('matches the CSS variables that Tailwind classes use', () => {
    expect(cssColors.length).toBeGreaterThan(0);
    expect(mobileUiColors).toMatchObject(Object.fromEntries(cssColors));
  });
});
