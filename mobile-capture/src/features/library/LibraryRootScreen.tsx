import { useMemo } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { MaterialIcons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useIsFocused } from '@react-navigation/native';
import {
  HeaderIconButton,
  Heading,
  Screen,
  ScreenHeader,
  Text,
  mobileUiColors,
} from '@studyforge/mobile-ui';
import { useAuthUser } from '../auth/hooks/useAuthUser';
import { useDirectoryTreeQuery } from '../directories/api/directoryQueries';
import { getRecentlyOpened } from '../../lib/storage/recentlyOpened';
import { getCallableErrorMessage } from '../../lib/api/studyforgeApi';
import { openLibraryItem } from '../assistant/ChatMessageView';
import { BackOrMenuButton } from '../shell/HeaderButtons';
import { useShellStore } from '../shell/shellStore';
import { ItemRow, OfflineBanner, SectionLabel } from '../shell/ui';
import { directoryRowIcon } from './directoryAppearance';
import { directoryContentsLabel, flattenTree } from './libraryUtils';
import { useLiveDirectoryTree } from './libraryData';
import { itemIcon, itemKindLabel } from './itemNavigation';
import { isAgentReferencedItemType } from './libraryTypes';
import { getRecentItemSourceColors } from './sourceColors';
import { compareFolderOrder } from '@shared-types';

export function LibraryRootScreen() {
  const router = useRouter();
  const focused = useIsFocused();
  const { user } = useAuthUser();
  const treeQuery = useDirectoryTreeQuery();
  useLiveDirectoryTree(user?.uid, focused);
  const openCapture = useShellStore((state) => state.openCapture);
  const openNewDirectory = useShellStore((state) => state.openNewDirectory);
  const roots = useMemo(
    () =>
      flattenTree(treeQuery.data?.tree ?? [])
        .filter((directory) => !directory.parentId)
        .sort(compareFolderOrder),
    [treeQuery.data],
  );
  const recent = useMemo(
    () =>
      focused
        ? getRecentlyOpened()
            .flatMap((item) =>
              isAgentReferencedItemType(item.itemType)
                ? [{ ...item, itemType: item.itemType }]
                : [],
            )
            .slice(0, 5)
        : [],
    [focused],
  );

  return (
    <>
      <Screen className="pt-0">
        <ScreenHeader
          title=""
          leading={<BackOrMenuButton />}
          trailing={
            <>
              <HeaderIconButton
                icon="search"
                accessibilityLabel="Search your library"
                onPress={() => router.push('/search')}
              />
              <HeaderIconButton
                icon="add"
                accessibilityLabel="Capture"
                onPress={() => openCapture(null)}
              />
            </>
          }
        />
        <ScrollView contentContainerStyle={{ paddingBottom: 24 }}>
          <View className="mb-2 flex-row items-center justify-between gap-3">
            <Heading level={1} className="min-w-0 flex-1">
              Library
            </Heading>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="New directory"
              className="min-h-11 flex-row items-center gap-1.5 active:opacity-60"
              onPress={() => openNewDirectory(null)}
            >
              <MaterialIcons
                name="add"
                size={18}
                color={mobileUiColors.foreground}
              />
              <Text variant="caption">New directory</Text>
            </Pressable>
          </View>
          {treeQuery.error ? (
            <Text tone="destructive">
              {getCallableErrorMessage(treeQuery.error)}
            </Text>
          ) : null}
          {roots.map((directory) => (
            <ItemRow
              key={directory.id}
              {...directoryRowIcon(directory)}
              title={directory.name}
              subtitle={directoryContentsLabel(directory)}
              onPress={() =>
                router.push({
                  pathname: '/dir/[id]',
                  params: { id: directory.id },
                })
              }
            />
          ))}
          {recent.length ? (
            <>
              <SectionLabel>Recently opened</SectionLabel>
              {recent.map((item) => (
                <ItemRow
                  key={`${item.itemType}:${item.id}`}
                  icon={itemIcon(item.itemType)}
                  accentColors={getRecentItemSourceColors(
                    item.itemType,
                    item.id,
                    item.accentColors,
                  )}
                  title={item.title}
                  subtitle={itemKindLabel(item.itemType)}
                  onPress={() => openLibraryItem(router, item)}
                />
              ))}
            </>
          ) : null}
        </ScrollView>
      </Screen>
      <OfflineBanner />
    </>
  );
}
