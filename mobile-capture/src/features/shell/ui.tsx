import { useEffect, useState, type ReactNode } from 'react';
import {
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  TextInput,
  View,
} from 'react-native';
import { MaterialCommunityIcons, MaterialIcons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Heading, Text, cn, mobileUiColors } from '@studyforge/mobile-ui';
import type { IAgentPromptMenuItem } from '@shared-types';
import { OFFLINE_MESSAGE, useIsOnline } from '../../lib/network/online';
import {
  AgentPromptChipView,
  AgentPromptMenuView,
  useAgentPromptMenu,
} from '../assistant/agentPromptMenu';

type IconName = keyof typeof MaterialIcons.glyphMap;

const ITEM_ICON_SIZE = 34;

const ITEM_OUTLINE_ICONS: Partial<
  Record<IconName, keyof typeof MaterialCommunityIcons.glyphMap>
> = {
  folder: 'folder-outline',
  'folder-open': 'folder-open-outline',
  description: 'file-document-outline',
  quiz: 'format-list-checks',
  style: 'cards-outline',
  slideshow: 'presentation',
  schema: 'sitemap-outline',
  'format-list-numbered': 'format-list-numbered',
  'compare-arrows': 'swap-horizontal',
  'chat-bubble-outline': 'chat-outline',
  'library-books': 'bookshelf',
  work: 'briefcase-outline',
  'track-changes': 'target',
  bolt: 'lightning-bolt-outline',
  'rocket-launch': 'rocket-launch-outline',
  'menu-book': 'book-open-outline',
  school: 'school-outline',
  layers: 'layers-outline',
  'local-fire-department': 'fire',
  favorite: 'heart-outline',
  verified: 'check-decagram-outline',
  'wb-sunny': 'white-balance-sunny',
  'check-circle': 'check-circle-outline',
  'grid-view': 'view-grid-outline',
};

interface IItemIconTile {
  icon: IconName;
  /** Icon color (a directory's color); the foreground when unset. */
  iconColor?: string;
  /** Icon tile background, e.g. a tinted directory color. */
  iconTint?: string;
  accentColors?: readonly string[];
}

export interface IItemRow extends IItemIconTile {
  title: string;
  subtitle?: string;
  badge?: string;
  onPress?: () => void;
  trailingIcon?: IconName | null;
  accessibilityHint?: string;
  selected?: boolean;
}

export function ItemIconTile({
  icon,
  iconColor,
  iconTint,
  accentColors,
}: IItemIconTile) {
  const outlineIcon = ITEM_OUTLINE_ICONS[icon];
  const color = iconColor ?? mobileUiColors.foreground;
  const iconStyle = accentColors?.length ? { marginBottom: 4 } : undefined;
  return (
    <View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      className="h-[52px] w-[52px] shrink-0 items-center justify-center rounded-[14px] bg-border"
      style={iconTint ? { backgroundColor: iconTint } : undefined}
    >
      {outlineIcon ? (
        <MaterialCommunityIcons
          name={outlineIcon}
          size={ITEM_ICON_SIZE}
          color={color}
          style={iconStyle}
        />
      ) : (
        <MaterialIcons
          name={icon}
          size={ITEM_ICON_SIZE}
          color={color}
          style={iconStyle}
        />
      )}
      {accentColors?.length ? (
        <View className="absolute bottom-[5px] h-[3px] w-[18px] flex-row self-center overflow-hidden rounded-full">
          {accentColors.map((accent, index) => (
            <View
              key={index}
              className="flex-1"
              style={{ backgroundColor: accent }}
            />
          ))}
        </View>
      ) : null}
    </View>
  );
}

/** Shared library item row with space for a status badge or navigation affordance. */
export function ItemRow({
  icon,
  iconColor,
  iconTint,
  accentColors,
  title,
  subtitle,
  badge,
  onPress,
  trailingIcon = 'chevron-right',
  accessibilityHint,
  selected,
}: IItemRow) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={subtitle ? `${title}, ${subtitle}` : title}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: !onPress, selected }}
      onPress={onPress}
      disabled={!onPress}
      className="flex-row items-center gap-3 py-[11px] active:opacity-60"
    >
      <ItemIconTile
        icon={icon}
        iconColor={iconColor}
        iconTint={iconTint}
        accentColors={accentColors}
      />
      <View className="min-w-0 flex-1 gap-0.5">
        <Text
          numberOfLines={2}
          className="font-sans-semibold text-[17px] leading-[22px]"
        >
          {title}
        </Text>
        {subtitle ? (
          <Text
            variant="caption"
            tone="muted"
            numberOfLines={1}
            className="leading-[18px]"
          >
            {subtitle}
          </Text>
        ) : null}
      </View>
      {badge ? (
        <View className="rounded-full bg-card px-2 py-0.5">
          <Text variant="caption" tone="muted">
            {badge}
          </Text>
        </View>
      ) : selected ? (
        <MaterialIcons name="check" size={20} color={mobileUiColors.accent} />
      ) : trailingIcon ? (
        <MaterialIcons
          name={trailingIcon}
          size={18}
          color={mobileUiColors.placeholder}
        />
      ) : null}
    </Pressable>
  );
}

export function SectionLabel({
  children,
  action,
}: {
  children: string;
  action?: ReactNode;
}) {
  return (
    <View className="mt-5 mb-1 flex-row items-baseline justify-between">
      <Text variant="label" tone="muted">
        {children}
      </Text>
      {action}
    </View>
  );
}

export function Chip({
  label,
  icon,
  onPress,
  selected = false,
  disabled = false,
}: {
  label: string;
  icon?: IconName;
  onPress: () => void;
  selected?: boolean;
  disabled?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected, disabled }}
      onPress={onPress}
      disabled={disabled}
      className={cn(
        'h-9 flex-row items-center gap-1.5 rounded-full border px-3.5',
        selected ? 'border-primary bg-primary' : 'border-border bg-background',
        disabled && 'opacity-50',
      )}
    >
      {icon ? (
        <MaterialIcons
          name={icon}
          size={16}
          color={
            selected
              ? mobileUiColors.primaryForeground
              : mobileUiColors.foreground
          }
        />
      ) : null}
      <Text
        variant="caption"
        className={selected ? 'text-primary-foreground' : undefined}
      >
        {label}
      </Text>
    </Pressable>
  );
}

export interface ISheet {
  visible: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
}

/** Bottom sheet on a native Modal, so Android back closes it before navigation (decision 13). */
export function Sheet({ visible, title, onClose, children }: ISheet) {
  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={onClose}
      statusBarTranslucent
    >
      <Pressable
        accessibilityLabel="Close"
        className="flex-1 bg-black/60"
        onPress={onClose}
      />
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <SafeAreaView
          edges={['bottom']}
          className="max-h-[640px] rounded-t-[28px] bg-background px-container pb-4 pt-2"
        >
          <View className="mb-2 h-1.5 w-10 self-center rounded-full bg-border" />
          <View className="mb-2 flex-row items-center justify-between">
            <Heading level={3}>{title}</Heading>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close"
              onPress={onClose}
              className="h-10 w-10 items-center justify-center"
            >
              <MaterialIcons
                name="close"
                size={22}
                color={mobileUiColors.foreground}
              />
            </Pressable>
          </View>
          <ScrollView keyboardShouldPersistTaps="handled">
            {children}
          </ScrollView>
        </SafeAreaView>
      </KeyboardAvoidingView>
    </Modal>
  );
}

/**
 * Screen root that lifts a bottom Composer above the soft keyboard. Android runs
 * edge-to-edge, so adjustResize no longer shrinks the window and both platforms
 * need padding applied in JS.
 */
export function KeyboardAwareView({ children }: { children: ReactNode }) {
  if (Platform.OS === 'android') {
    return <AndroidKeyboardPadding>{children}</AndroidKeyboardPadding>;
  }
  return (
    <KeyboardAvoidingView
      behavior="padding"
      style={{ flex: 1, backgroundColor: mobileUiColors.background }}
    >
      {children}
    </KeyboardAvoidingView>
  );
}

/**
 * Android: pads the bottom by the keyboard height while it is open, and by
 * nothing when it closes. React Native's KeyboardAvoidingView works the padding
 * out from the position the keyboard event reports; edge-to-edge reports a
 * wrong one on hide, so a screen that mounted while the keyboard was closing
 * (Home right after signing in) kept about 200px of phantom padding under the
 * composer.
 */
function AndroidKeyboardPadding({ children }: { children: ReactNode }) {
  const [keyboardHeight, setKeyboardHeight] = useState(() =>
    Keyboard.isVisible() ? (Keyboard.metrics()?.height ?? 0) : 0,
  );
  useEffect(() => {
    const show = Keyboard.addListener('keyboardDidShow', (event) =>
      setKeyboardHeight(event.endCoordinates.height),
    );
    const hide = Keyboard.addListener('keyboardDidHide', () =>
      setKeyboardHeight(0),
    );
    // An event between the first render and subscribing would be missed.
    setKeyboardHeight(
      Keyboard.isVisible() ? (Keyboard.metrics()?.height ?? 0) : 0,
    );
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  return (
    <View
      style={{
        flex: 1,
        backgroundColor: mobileUiColors.background,
        paddingBottom: keyboardHeight,
      }}
    >
      {children}
    </View>
  );
}

export interface IComposer {
  placeholder: string;
  /** `agentPrompt`: a saved prompt picked in the "/" menu; `text` is then optional extra detail. */
  onSend: (text: string, agentPrompt?: IAgentPromptMenuItem) => void;
  /** Typing "/" lists saved agent prompts (ADR 017). */
  agentPrompts?: boolean;
  organizeLibrary?: boolean;
  onOrganizeLibraryChange?: (enabled: boolean) => void;
  onCapture?: () => void;
  disabled?: boolean;
  /** A reply is in progress: the send button becomes Stop (when onStop is set). */
  busy?: boolean;
  onStop?: () => void;
  stopDisabled?: boolean;
}

/** Pill composer: + opens capture for the current directory; send hands the text to the assistant. */
export function Composer({
  placeholder,
  onSend,
  onCapture,
  disabled = false,
  busy = false,
  onStop,
  stopDisabled = false,
  agentPrompts = false,
  organizeLibrary = false,
  onOrganizeLibraryChange,
}: IComposer) {
  const [text, setText] = useState('');
  const [picked, setPicked] = useState<IAgentPromptMenuItem | null>(null);
  const online = useIsOnline();
  const promptMenu = useAgentPromptMenu({
    enabled: agentPrompts && online && !disabled,
    text,
    picked,
  });
  const canSend =
    online && !disabled && (text.trim().length > 0 || Boolean(picked));
  const submit = () => {
    if (!canSend || promptMenu.open) return;
    onSend(text.trim(), picked ?? undefined);
    setText('');
    setPicked(null);
  };
  const handlePick = (item: IAgentPromptMenuItem) => {
    setText(promptMenu.textWithoutTrigger);
    setPicked(item);
  };
  return (
    <SafeAreaView edges={['bottom']} className="bg-background px-3 pb-2 pt-1.5">
      {onOrganizeLibraryChange || organizeLibrary ? (
        <Pressable
          accessibilityRole="togglebutton"
          accessibilityState={{
            checked: organizeLibrary,
            disabled: disabled || !onOrganizeLibraryChange,
          }}
          disabled={disabled || !onOrganizeLibraryChange}
          onPress={() => onOrganizeLibraryChange?.(!organizeLibrary)}
          className={cn(
            'mb-2 self-start rounded-full border border-border px-3 py-2',
            organizeLibrary && 'bg-muted',
          )}
        >
          <Text variant="caption">Organize library</Text>
        </Pressable>
      ) : null}
      {promptMenu.open ? (
        <AgentPromptMenuView menu={promptMenu} onPick={handlePick} />
      ) : null}
      {picked ? (
        <AgentPromptChipView
          name={picked.name}
          onRemove={disabled ? undefined : () => setPicked(null)}
        />
      ) : null}
      <View className="min-h-[52px] flex-row items-center gap-1 rounded-[28px] border border-border bg-surface-high px-1.5">
        {onCapture ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Capture or attach"
            onPress={onCapture}
            className="h-10 w-10 items-center justify-center rounded-full"
          >
            <MaterialIcons
              name="add"
              size={24}
              color={mobileUiColors.foreground}
            />
          </Pressable>
        ) : null}
        <TextInput
          value={text}
          onChangeText={setText}
          placeholder={
            !online
              ? OFFLINE_MESSAGE
              : picked
                ? 'Add details (optional)'
                : organizeLibrary
                  ? 'Describe how to organize your library'
                  : placeholder
          }
          placeholderTextColor={mobileUiColors.placeholder}
          editable={online && !disabled}
          onSubmitEditing={submit}
          returnKeyType="send"
          multiline
          accessibilityLabel="Message"
          className="max-h-28 flex-1 px-1.5 py-2.5 font-sans text-base text-foreground"
        />
        {busy && onStop ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Stop"
            accessibilityState={{ disabled: stopDisabled }}
            disabled={stopDisabled}
            onPress={onStop}
            className="h-10 w-10 items-center justify-center rounded-full bg-border"
          >
            <MaterialIcons
              name="stop"
              size={20}
              color={
                stopDisabled
                  ? mobileUiColors.placeholder
                  : mobileUiColors.foreground
              }
            />
          </Pressable>
        ) : (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Send"
            accessibilityState={{ disabled: !canSend }}
            disabled={!canSend}
            onPress={submit}
            className={cn(
              'h-10 w-10 items-center justify-center rounded-full',
              canSend ? 'bg-primary' : 'bg-border',
            )}
          >
            <MaterialIcons
              name="arrow-upward"
              size={20}
              color={
                canSend
                  ? mobileUiColors.primaryForeground
                  : mobileUiColors.placeholder
              }
            />
          </Pressable>
        )}
      </View>
    </SafeAreaView>
  );
}

export function OfflineBanner() {
  const online = useIsOnline();
  if (online) return null;
  return (
    <View
      accessibilityRole="alert"
      className="flex-row items-center gap-2 bg-card px-container py-2"
    >
      <MaterialIcons
        name="cloud-off"
        size={16}
        color={mobileUiColors.mutedForeground}
      />
      <Text variant="caption" tone="muted">
        Offline. Recently opened items still work.
      </Text>
    </View>
  );
}

export function Notice({
  tone = 'muted',
  children,
}: {
  tone?: 'muted' | 'destructive';
  children: string;
}) {
  return (
    <View className="my-2 rounded-2xl bg-card px-4 py-3">
      <Text variant="caption" tone={tone}>
        {children}
      </Text>
    </View>
  );
}
