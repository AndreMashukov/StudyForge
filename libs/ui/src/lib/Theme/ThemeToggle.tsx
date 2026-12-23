'use client';

import { useSyncExternalStore } from 'react';
import { Moon, Sun } from 'lucide-react';
import { Button } from '../Button';
import { useTheme } from './ThemeProvider';

const subscribe = () => () => undefined;
const getClientSnapshot = () => true;
const getServerSnapshot = () => false;

export function ThemeToggle() {
  const { isDark, toggleTheme } = useTheme();
  // Stored theme preferences are only available in the browser.
  const hydrated = useSyncExternalStore(
    subscribe,
    getClientSnapshot,
    getServerSnapshot,
  );
  const label = hydrated
    ? isDark
      ? 'Switch to light theme'
      : 'Switch to dark theme'
    : 'Toggle color theme';

  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className="relative h-9 w-9"
      onClick={toggleTheme}
      aria-label={label}
      title={label}
    >
      <Sun
        className="absolute h-5 w-5 rotate-0 scale-100 opacity-100 transition-all duration-300 dark:rotate-90 dark:scale-0 dark:opacity-0"
        aria-hidden
      />
      <Moon
        className="absolute h-5 w-5 -rotate-90 scale-0 opacity-0 transition-all duration-300 dark:rotate-0 dark:scale-100 dark:opacity-100"
        aria-hidden
      />
    </Button>
  );
}
