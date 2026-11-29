import type { MaterialIcons } from '@expo/vector-icons';

type IconName = keyof typeof MaterialIcons.glyphMap;

/**
 * Directory icon names are the web's Lucide names (see `FOLDER_ICONS` in
 * web `folderConstants.ts`); the app draws them with the closest Material icon.
 */
const DIRECTORY_ICONS = {
  Folder: 'folder',
  'Folder Open': 'folder-open',
  FolderOpen: 'folder-open',
  Briefcase: 'work',
  Target: 'track-changes',
  Zap: 'bolt',
  Rocket: 'rocket-launch',
  BookOpen: 'menu-book',
  GraduationCap: 'school',
  FileText: 'description',
  Layers: 'layers',
  Flame: 'local-fire-department',
  Heart: 'favorite',
  BadgeCheck: 'verified',
  Sun: 'wb-sunny',
  CircleCheck: 'check-circle',
  LayoutGrid: 'grid-view',
} satisfies Record<string, IconName>;

const HEX_COLOR_RE = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;

export interface IDirectoryAppearance {
  icon: IconName;
  /** The directory's color for the icon; unset when it has none. */
  color?: string;
  /** A light wash of the color for the icon tile. */
  tint?: string;
}

function isDirectoryIconName(
  name: string,
): name is keyof typeof DIRECTORY_ICONS {
  return Object.prototype.hasOwnProperty.call(DIRECTORY_ICONS, name);
}

/** `#rgb` / `#rrggbb` → `rgba(r, g, b, alpha)`. */
function hexToRgba(hex: string, alpha: number): string {
  const digits = hex.slice(1);
  const full =
    digits.length === 3
      ? digits
          .split('')
          .map((digit) => digit + digit)
          .join('')
      : digits;
  const value = Number.parseInt(full, 16);
  return `rgba(${(value >> 16) & 255}, ${(value >> 8) & 255}, ${value & 255}, ${alpha})`;
}

/** Icon and color the web shows for a directory; plain folder when unset or unknown. */
export function directoryAppearance(directory: {
  color?: string;
  icon?: string;
}): IDirectoryAppearance {
  const icon =
    directory.icon && isDirectoryIconName(directory.icon)
      ? DIRECTORY_ICONS[directory.icon]
      : 'folder';
  const color = directory.color?.trim();
  if (!color || !HEX_COLOR_RE.test(color)) return { icon };
  return { icon, color, tint: hexToRgba(color, 0.14) };
}

/** `ItemRow` icon props for a directory row. */
export function directoryRowIcon(directory: {
  color?: string;
  icon?: string;
}): { icon: IconName; iconColor?: string; iconTint?: string } {
  const { icon, color, tint } = directoryAppearance(directory);
  return {
    icon,
    ...(color ? { iconColor: color } : {}),
    ...(tint ? { iconTint: tint } : {}),
  };
}
