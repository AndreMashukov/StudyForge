import type { LucideIcon } from 'lucide-react';

export interface ISidebar {
  className?: string;
}

export interface ISidebarNavigationItem {
  id: string;
  title: string;
  path: string;
  icon: LucideIcon;
  activePaths?: string[];
  /** Unread count shown as a badge; hidden when 0 or missing. */
  badgeCount?: number;
}

export interface SidebarSection {
  id: string;
  title: string;
  icon: React.ComponentType<{ size?: number; className?: string }>;
  items: SidebarItem[];
}

export interface SidebarItem {
  id: string;
  title: string;
  path: string;
  icon?: React.ComponentType<{ size?: number; className?: string }>;
  isActive?: boolean;
}
