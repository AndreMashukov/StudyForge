import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import {
  Button,
  HeaderIconButton,
  Heading,
  Text,
  mobileUiColors,
} from '@studyforge/mobile-ui';
import {
  resolveFlashcardHtml,
  type FlashcardStudySessionCard,
} from '@shared-types';
import { FlashcardHtmlView } from './FlashcardHtmlView';
import { telemetryOutbox } from './telemetry';
import { artifactStudyContext, useStudyActivity } from './useStudyActivity';
import { useRecordOnLeave } from './useRecordOnLeave';
import type { IMobileFlashcardSet } from './studyData';

interface IFlashcardPlayerProps {
  userId: string;
  set: IMobileFlashcardSet;
}

interface IFlashcardFaceScrollProps {
  children: ReactNode;
  isFront?: boolean;
}

interface IScrollMeasurements {
  contentHeight: number;
  viewportHeight: number;
  offsetY: number;
}

const styles = StyleSheet.create({
  frontContent: { flexGrow: 1 },
  backContent: { paddingHorizontal: 20, paddingBottom: 20 },
  summaryContent: { alignItems: 'center', gap: 12, paddingVertical: 32 },
  overflowFade: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 5,
    height: 28,
    pointerEvents: 'none',
    experimental_backgroundImage: `linear-gradient(180deg, transparent, ${mobileUiColors.background})`,
  },
});

function FlashcardFaceScroll({
  children,
  isFront = false,
}: IFlashcardFaceScrollProps) {
  const measurements = useRef<IScrollMeasurements>({
    contentHeight: 0,
    viewportHeight: 0,
    offsetY: 0,
  });
  const [hasMoreBelow, setHasMoreBelow] = useState(false);

  function updateOverflow(next: Partial<IScrollMeasurements>) {
    const { contentHeight, viewportHeight, offsetY } = Object.assign(
      measurements.current,
      next,
    );
    setHasMoreBelow(
      viewportHeight > 0 &&
        contentHeight - viewportHeight - Math.max(0, offsetY) > 1,
    );
  }

  return (
    <View className="min-h-0 flex-1">
      <ScrollView
        className="flex-1"
        contentContainerStyle={
          isFront ? styles.frontContent : styles.backContent
        }
        alwaysBounceVertical={false}
        contentInsetAdjustmentBehavior="never"
        onLayout={({ nativeEvent }) =>
          updateOverflow({ viewportHeight: nativeEvent.layout.height })
        }
        onContentSizeChange={(_width, contentHeight) =>
          updateOverflow({ contentHeight })
        }
        onScroll={({ nativeEvent }) =>
          updateOverflow({ offsetY: nativeEvent.contentOffset.y })
        }
        scrollEventThrottle={16}
      >
        {children}
      </ScrollView>
      {hasMoreBelow ? <View style={styles.overflowFade} /> : null}
    </View>
  );
}

export function FlashcardPlayer({ userId, set }: IFlashcardPlayerProps) {
  const { touchProps, markAction } = useStudyActivity(
    artifactStudyContext('player', 'flashcardSet', set.id, set.directoryId),
  );
  const [index, setIndex] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [outcomes, setOutcomes] = useState<
    Record<string, FlashcardStudySessionCard['outcome']>
  >({});
  const startedAt = useRef(new Date().toISOString());
  const cards = set.flashcards;
  const card = cards[index];
  const finished = index >= cards.length;
  const frontHtml = resolveFlashcardHtml(card?.frontHtml, card?.front);
  const backHtml = resolveFlashcardHtml(card?.backHtml, card?.back);
  const descriptionHtml = resolveFlashcardHtml(
    card?.descriptionHtml,
    card?.description,
  );
  const marked = Object.keys(outcomes).length;
  const failed = useMemo(
    () =>
      Object.values(outcomes).filter((outcome) => outcome === 'failed').length,
    [outcomes],
  );

  const session = useRecordOnLeave(marked > 0, () => {
    void telemetryOutbox.enqueue({
      kind: 'flashcardSession',
      userId,
      request: {
        flashcardSetId: set.id,
        startedAt: startedAt.current,
        completedAt: new Date().toISOString(),
        cards: Object.entries(outcomes).map(([cardId, outcome]) => ({
          cardId,
          outcome,
        })),
      },
    });
  });

  useEffect(() => {
    if (finished) session.recordNow();
  }, [finished, session]);

  const mark = (outcome: FlashcardStudySessionCard['outcome']) => {
    if (!card) return;
    markAction();
    setOutcomes((current) => ({ ...current, [card.id]: outcome }));
    if (outcome === 'learned' && set.isLanguageLearning) {
      void telemetryOutbox.enqueue({
        kind: 'learnedVocabulary',
        userId,
        request: {
          flashcardSetId: set.id,
          flashcardId: card.id,
          ...(card.term ? { term: card.term } : {}),
        },
      });
    }
    setFlipped(false);
    setIndex((value) => value + 1);
  };

  if (!cards.length)
    return <Text tone="muted">This flashcard set has no cards yet.</Text>;

  if (finished || !card) {
    return (
      <ScrollView contentContainerStyle={styles.summaryContent}>
        <Heading level={2}>Session done</Heading>
        <Text tone="muted">
          {marked - failed} got it · {failed} to review again
        </Text>
        <Button
          label="Study again"
          onPress={() => {
            session.recordNow();
            session.reset();
            startedAt.current = new Date().toISOString();
            setIndex(0);
            setOutcomes({});
          }}
        />
      </ScrollView>
    );
  }

  return (
    <View className="min-h-0 flex-1 gap-4" {...touchProps}>
      <Text variant="caption" tone="muted" className="text-center">
        Card {index + 1} of {cards.length}
      </Text>
      <View className="min-h-0 flex-1 overflow-hidden rounded-[26px] border border-border bg-background">
        {flipped ? (
          <>
            <View className="flex-row items-center justify-between px-3">
              <View className="w-11" />
              <Text
                accessibilityRole="header"
                variant="caption"
                tone="muted"
                className="flex-1 text-center"
              >
                Answer
              </Text>
              <HeaderIconButton
                icon="swap-horiz"
                accessibilityLabel="Show question"
                onPress={() => setFlipped(false)}
                className="h-11 w-11"
              />
            </View>
            <FlashcardFaceScroll key={`${card.id}-back`}>
              <FlashcardHtmlView html={backHtml} variant="back" />
              {card.explanation ? (
                <Text tone="muted" className="mt-3">
                  {card.explanation}
                </Text>
              ) : null}
              {descriptionHtml ? (
                <View className="mt-4 rounded-[20px] border border-border bg-muted px-4 py-3">
                  <FlashcardHtmlView
                    html={descriptionHtml}
                    variant="description"
                  />
                </View>
              ) : null}
            </FlashcardFaceScroll>
          </>
        ) : (
          <FlashcardFaceScroll key={`${card.id}-front`} isFront>
            <Pressable
              accessibilityRole="button"
              accessibilityHint="Shows the answer"
              onPress={() => setFlipped(true)}
              className="grow items-center justify-center p-5"
            >
              <Text variant="caption" tone="muted" className="mb-3">
                Tap to flip
              </Text>
              <FlashcardHtmlView html={frontHtml} variant="front" />
            </Pressable>
          </FlashcardFaceScroll>
        )}
      </View>
      <View className="flex-row gap-2">
        <View className="flex-1">
          <Button
            label="Again"
            variant="secondary"
            onPress={() => mark('failed')}
          />
        </View>
        <View className="flex-1">
          <Button label="Got it" onPress={() => mark('learned')} />
        </View>
      </View>
    </View>
  );
}
