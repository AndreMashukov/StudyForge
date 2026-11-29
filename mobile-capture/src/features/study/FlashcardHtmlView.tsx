import { memo, useMemo, useState } from 'react';
import {
  Platform,
  Pressable,
  ScrollView,
  Text as NativeText,
  View,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { mobileUiColors, mobileUiFontFamily } from '@studyforge/mobile-ui';
import {
  parseFlashcardHtml,
  type IFlashcardHtmlBlock,
  type IFlashcardHtmlSpan,
} from '@shared-types';
import { openLink } from '../library/ReaderBlock';

/**
 * Native rendering of a flashcard HTML fragment (front, back or description),
 * mirroring the web's `FlashcardHtmlContent` styles, including the `fc-*`
 * section classes that flashcard rules ask the generator for.
 */

export type FlashcardHtmlVariant = 'front' | 'back' | 'description';

const MONOSPACE = Platform.select({ ios: 'Menlo', default: 'monospace' });
const TABLE_CELL_WIDTH = 140;

/** `rgb(r, g, b)` token → `rgba(r, g, b, alpha)`. */
function withAlpha(color: string, alpha: number): string {
  return color.replace(/^rgb\((.+)\)$/, `rgba($1, ${alpha})`);
}

const baseTextStyles: Record<FlashcardHtmlVariant, TextStyle> = {
  front: {
    fontSize: 22,
    lineHeight: 30,
    fontFamily: mobileUiFontFamily.semibold,
    textAlign: 'center',
    color: mobileUiColors.foreground,
  },
  back: {
    fontSize: 17,
    lineHeight: 25,
    fontFamily: mobileUiFontFamily.medium,
    textAlign: 'left',
    color: mobileUiColors.foreground,
  },
  description: {
    fontSize: 15,
    lineHeight: 22,
    fontFamily: mobileUiFontFamily.regular,
    textAlign: 'left',
    color: mobileUiColors.foreground,
  },
};

/** Text styles for `fc-*` classes; `context` holds the ancestors' classes. */
function classTextStyle(classes: string[], context: Set<string>): TextStyle {
  const style: TextStyle = {};
  for (const name of classes) {
    switch (name) {
      case 'fc-heading':
        Object.assign(style, {
          fontSize: 13,
          lineHeight: 18,
          fontFamily: mobileUiFontFamily.semibold,
          textTransform: 'uppercase',
          letterSpacing: 0.6,
        });
        if (context.has('fc-section-example')) {
          style.color = mobileUiColors.accent;
        } else if (context.has('fc-section-synonyms')) {
          style.color = mobileUiColors.primary;
        }
        break;
      case 'fc-cantonese':
      case 'fc-step-title':
        style.fontFamily = mobileUiFontFamily.semibold;
        if (name === 'fc-step-title') {
          Object.assign(style, { fontSize: 14, lineHeight: 20 });
        }
        break;
      case 'fc-word':
        Object.assign(style, {
          fontFamily: mobileUiFontFamily.semibold,
          color: mobileUiColors.primary,
        });
        break;
      case 'fc-jyutping':
        Object.assign(style, {
          fontSize: 14,
          color: withAlpha(mobileUiColors.accent, 0.9),
        });
        break;
      case 'fc-gloss':
      case 'fc-step-body':
        Object.assign(style, {
          fontSize: 14,
          lineHeight: 20,
          color: mobileUiColors.mutedForeground,
        });
        break;
      case 'fc-syllable':
        Object.assign(style, {
          fontSize: 16,
          fontFamily: mobileUiFontFamily.bold,
          color: mobileUiColors.primary,
        });
        break;
      case 'fc-step-num':
        Object.assign(style, {
          fontSize: 12,
          fontFamily: mobileUiFontFamily.bold,
          color: mobileUiColors.accent,
        });
        break;
    }
  }
  return style;
}

/** Box styles for block-level `fc-*` classes and plain tags. */
function classViewStyle(classes: string[]): ViewStyle {
  const style: ViewStyle = {};
  for (const name of classes) {
    switch (name) {
      case 'fc-desc':
        style.gap = 16;
        break;
      case 'fc-section':
        Object.assign(style, {
          borderRadius: 8,
          borderWidth: 1,
          borderColor: mobileUiColors.border,
          paddingHorizontal: 12,
          paddingVertical: 10,
        });
        break;
      case 'fc-section-example':
        Object.assign(style, {
          borderColor: withAlpha(mobileUiColors.accent, 0.4),
          backgroundColor: withAlpha(mobileUiColors.accent, 0.1),
        });
        break;
      case 'fc-section-synonyms':
        Object.assign(style, {
          borderColor: withAlpha(mobileUiColors.primary, 0.25),
          backgroundColor: withAlpha(mobileUiColors.primary, 0.05),
        });
        break;
      case 'fc-section-pronunciation':
        style.backgroundColor = mobileUiColors.muted;
        break;
      case 'fc-heading':
        style.marginBottom = 8;
        break;
      case 'fc-syllable':
        Object.assign(style, {
          marginBottom: 12,
          paddingBottom: 4,
          borderBottomWidth: 1,
          borderBottomColor: withAlpha(mobileUiColors.primary, 0.3),
        });
        break;
      case 'fc-step':
        Object.assign(style, {
          marginBottom: 12,
          paddingLeft: 8,
          borderLeftWidth: 2,
          borderLeftColor: mobileUiColors.border,
        });
        break;
      case 'fc-step-body':
        style.marginTop = 2;
        break;
    }
  }
  return style;
}

function headingTextStyle(tag: string): TextStyle | undefined {
  if (!/^h[1-6]$/.test(tag)) return undefined;
  return { fontFamily: mobileUiFontFamily.semibold };
}

/** Space after a block when another follows it (web: `p` gets `mb-2`). */
function blockSpacing(block: IFlashcardHtmlBlock): number {
  if (block.kind === 'text' && block.tag === 'span') return 4;
  return 8;
}

function Spans({ spans }: { spans: IFlashcardHtmlSpan[] }) {
  return spans.map((span, index) => (
    <NativeText
      key={index}
      onPress={span.href ? () => openLink(span.href ?? '') : undefined}
      style={[
        span.classes ? classTextStyle(span.classes, new Set()) : null,
        span.bold ? { fontFamily: mobileUiFontFamily.bold } : null,
        span.italic ? { fontStyle: 'italic' } : null,
        span.code
          ? {
              fontFamily: MONOSPACE,
              fontSize: 14,
              backgroundColor: mobileUiColors.muted,
            }
          : null,
        span.href
          ? { color: mobileUiColors.accent, textDecorationLine: 'underline' }
          : null,
      ]}
    >
      {span.text}
    </NativeText>
  ));
}

interface IBlockProps {
  block: IFlashcardHtmlBlock;
  base: TextStyle;
  context: Set<string>;
}

function DetailsBlock({
  block,
  base,
  context,
}: IBlockProps & { block: Extract<IFlashcardHtmlBlock, { kind: 'details' }> }) {
  const [open, setOpen] = useState(block.open);
  return (
    <View
      style={{
        borderRadius: 6,
        borderWidth: 1,
        borderColor: mobileUiColors.border,
        paddingHorizontal: 12,
        paddingVertical: 8,
      }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen((value) => !value)}
        hitSlop={6}
      >
        <NativeText
          style={[
            base,
            {
              textAlign: 'left',
              fontFamily: mobileUiFontFamily.semibold,
              color: mobileUiColors.primary,
            },
          ]}
        >
          {open ? '▾ ' : '▸ '}
          <Spans spans={block.summary} />
        </NativeText>
      </Pressable>
      {open ? (
        <View style={{ marginTop: 8 }}>
          <Blocks blocks={block.children} base={base} context={context} />
        </View>
      ) : null}
    </View>
  );
}

function Block({ block, base, context }: IBlockProps) {
  switch (block.kind) {
    case 'text':
      return (
        <View style={classViewStyle(block.classes)}>
          <NativeText
            style={[
              base,
              headingTextStyle(block.tag),
              classTextStyle(block.classes, context),
            ]}
          >
            <Spans spans={block.spans} />
          </NativeText>
        </View>
      );
    case 'group': {
      const next = new Set([...context, ...block.classes]);
      const quote = block.tag === 'blockquote';
      return (
        <View
          style={[
            quote
              ? {
                  borderLeftWidth: 3,
                  borderLeftColor: mobileUiColors.border,
                  paddingLeft: 10,
                }
              : null,
            classViewStyle(block.classes),
          ]}
        >
          <Blocks
            blocks={block.children}
            base={
              quote ? { ...base, color: mobileUiColors.mutedForeground } : base
            }
            context={next}
            stacked={block.classes.includes('fc-desc')}
          />
        </View>
      );
    }
    case 'list': {
      const next = new Set([...context, ...block.classes]);
      const itemBase: TextStyle = next.has('fc-section-synonyms')
        ? { ...base, fontSize: 14, lineHeight: 20 }
        : base;
      return (
        <View style={[{ gap: 4 }, classViewStyle(block.classes)]}>
          {block.items.map((item, index) => (
            <View key={index} style={{ flexDirection: 'row' }}>
              <NativeText style={[itemBase, { width: 20, textAlign: 'left' }]}>
                {block.ordered ? `${index + 1}.` : '•'}
              </NativeText>
              <View style={[{ flex: 1 }, classViewStyle(item.classes)]}>
                <Blocks
                  blocks={item.children}
                  base={{ ...itemBase, textAlign: 'left' }}
                  context={new Set([...next, ...item.classes])}
                />
              </View>
            </View>
          ))}
        </View>
      );
    }
    case 'code':
      return (
        <View
          style={{
            borderRadius: 8,
            backgroundColor: mobileUiColors.muted,
            paddingHorizontal: 10,
            paddingVertical: 8,
          }}
        >
          {block.language ? (
            <NativeText
              style={{
                fontSize: 11,
                fontFamily: mobileUiFontFamily.medium,
                color: mobileUiColors.mutedForeground,
                marginBottom: 4,
              }}
            >
              {block.language}
            </NativeText>
          ) : null}
          <ScrollView horizontal showsHorizontalScrollIndicator={false}>
            <NativeText
              selectable
              style={{
                fontFamily: MONOSPACE,
                fontSize: 13,
                lineHeight: 19,
                color: mobileUiColors.foreground,
              }}
            >
              {block.code}
            </NativeText>
          </ScrollView>
        </View>
      );
    case 'table':
      return (
        <ScrollView horizontal showsHorizontalScrollIndicator={false}>
          <View
            style={{
              borderTopWidth: 1,
              borderLeftWidth: 1,
              borderColor: mobileUiColors.border,
            }}
          >
            {block.rows.map((row, rowIndex) => (
              <View key={rowIndex} style={{ flexDirection: 'row' }}>
                {row.map((cell, cellIndex) => (
                  <View
                    key={cellIndex}
                    style={{
                      width: TABLE_CELL_WIDTH,
                      borderRightWidth: 1,
                      borderBottomWidth: 1,
                      borderColor: mobileUiColors.border,
                      paddingHorizontal: 8,
                      paddingVertical: 4,
                      backgroundColor: cell.header
                        ? mobileUiColors.muted
                        : undefined,
                    }}
                  >
                    <NativeText
                      style={[
                        base,
                        { fontSize: 14, lineHeight: 20, textAlign: 'left' },
                        cell.header
                          ? { fontFamily: mobileUiFontFamily.semibold }
                          : null,
                      ]}
                    >
                      <Spans spans={cell.spans} />
                    </NativeText>
                  </View>
                ))}
              </View>
            ))}
          </View>
        </ScrollView>
      );
    case 'details':
      return <DetailsBlock block={block} base={base} context={context} />;
  }
}

function Blocks({
  blocks,
  base,
  context,
  stacked = false,
}: {
  blocks: IFlashcardHtmlBlock[];
  base: TextStyle;
  context: Set<string>;
  /** The parent spaces its children with `gap` (`fc-desc`). */
  stacked?: boolean;
}) {
  return blocks.map((block, index) => (
    <View
      key={index}
      style={
        !stacked && index < blocks.length - 1
          ? { marginBottom: blockSpacing(block) }
          : undefined
      }
    >
      <Block block={block} base={base} context={context} />
    </View>
  ));
}

function FlashcardHtmlViewInner({
  html,
  variant,
}: {
  html: string;
  variant: FlashcardHtmlVariant;
}) {
  const blocks = useMemo(() => parseFlashcardHtml(html), [html]);
  const context = useMemo(() => new Set<string>(), []);
  if (!blocks.length) return null;
  return (
    <View style={{ alignSelf: 'stretch' }}>
      <Blocks
        blocks={blocks}
        base={baseTextStyles[variant]}
        context={context}
      />
    </View>
  );
}

export const FlashcardHtmlView = memo(FlashcardHtmlViewInner);
