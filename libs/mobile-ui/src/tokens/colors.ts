/**
 * Dark carbon color tokens, the app's only theme: charcoal canvas, near-white ink,
 * lighter gray fills. Same values as the CSS variables in `global.css`.
 */
export const mobileUiColors = {
  background: 'rgb(33, 33, 33)',
  foreground: 'rgb(236, 236, 236)',
  card: 'rgb(47, 47, 47)',
  primary: 'rgb(255, 255, 255)',
  primaryForeground: 'rgb(13, 13, 13)',
  accent: 'rgb(25, 195, 125)',
  muted: 'rgb(47, 47, 47)',
  mutedForeground: 'rgb(180, 180, 180)',
  placeholder: 'rgb(155, 155, 155)',
  destructive: 'rgb(248, 113, 113)',
  errorContainer: 'rgb(74, 29, 29)',
  onErrorContainer: 'rgb(252, 165, 165)',
  border: 'rgb(61, 61, 61)',
  input: 'rgb(47, 47, 47)',
  ring: 'rgb(255, 255, 255)',
  surfaceContainerHigh: 'rgb(48, 48, 48)',
  surfaceContainerLowest: 'rgb(23, 23, 23)',
  outline: 'rgb(155, 155, 155)',
  outlineVariant: 'rgb(77, 77, 77)',
  switchOff: 'rgb(77, 77, 77)',
  tabBar: 'rgb(47, 47, 47)',
  tabBarInactive: 'rgb(180, 180, 180)',
  sidebar: 'rgb(23, 23, 23)',
  /** Dims the screen behind sheets and the drawer. */
  scrim: 'rgba(0, 0, 0, 0.6)',
} as const;

export const mobileUiDesignSystem = {
  name: 'Dark Carbon Chat',
} as const;
