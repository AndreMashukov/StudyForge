import { View } from 'react-native';
import { Text } from '@studyforge/mobile-ui';
import type { IMobileDirectory } from '../directories/api/directoryQueries';
import { directoryRowIcon } from '../library/directoryAppearance';
import { directoryContentsLabel } from '../library/libraryUtils';
import { ItemRow } from './ui';

export interface IDirectoryPicker {
  directories: IMobileDirectory[];
  selectedId: string | null;
  onSelect: (directoryId: string) => void;
  /** Optional first row, e.g. "Whole library" in the scope picker. */
  rootLabel?: string;
  onSelectRoot?: () => void;
}

/** Indented directory list in tree (path) order. */
export function DirectoryPicker({
  directories,
  selectedId,
  onSelect,
  rootLabel,
  onSelectRoot,
}: IDirectoryPicker) {
  const ordered = [...directories].sort((a, b) => a.path.localeCompare(b.path));
  return (
    <View className="rounded-3xl bg-card px-4 py-1">
      {rootLabel && onSelectRoot ? (
        <ItemRow
          title={rootLabel}
          icon="library-books"
          selected={selectedId === null}
          trailingIcon={null}
          onPress={onSelectRoot}
        />
      ) : null}
      {ordered.map((directory) => (
        <View
          key={directory.id}
          style={{ paddingLeft: Math.min(directory.level, 5) * 12 }}
        >
          <ItemRow
            {...directoryRowIcon(directory)}
            title={directory.name}
            subtitle={directoryContentsLabel(directory)}
            selected={directory.id === selectedId}
            trailingIcon={null}
            onPress={() => onSelect(directory.id)}
          />
        </View>
      ))}
      {ordered.length === 0 ? (
        <Text tone="muted" className="px-2 py-3">
          No directories yet.
        </Text>
      ) : null}
    </View>
  );
}
