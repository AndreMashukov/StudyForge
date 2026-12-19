import { useState } from 'react';
import { View } from 'react-native';
import { SPOKEN_ANSWER_MAX_SECONDS } from '@shared-types';
import {
  formatSpokenAnswerTime,
  type ISpokenAnswerState,
  type SpokenAnswerController,
} from '@studyforge/client-data/scratch-pad/spokenAnswerController';
import { Button, Text } from '@studyforge/mobile-ui';
import { SPOKEN_ANSWER_PLAN_NOTE } from './spokenAnswerErrors';
import type { SpokenAnswerAccess } from './useSpokenAnswer';

interface ISpokenAnswerControls {
  access: SpokenAnswerAccess;
  state: ISpokenAnswerState;
  controller: SpokenAnswerController;
  online: boolean;
  disabled: boolean;
}

export function SpokenAnswerControls({
  access,
  state,
  controller,
  online,
  disabled,
}: ISpokenAnswerControls) {
  const [showPlanNote, setShowPlanNote] = useState(false);

  if (access === 'locked') {
    return (
      <View className="gap-1">
        <View className="flex-row">
          <Button
            label="Speak"
            icon="lock-outline"
            size="sm"
            variant="secondary"
            onPress={() => setShowPlanNote((shown) => !shown)}
            className="bg-background"
          />
        </View>
        {showPlanNote ? (
          <Text variant="caption" tone="muted">
            {SPOKEN_ANSWER_PLAN_NOTE}
          </Text>
        ) : null}
      </View>
    );
  }

  if (state.status === 'recording') {
    return (
      <View className="flex-row items-center gap-2">
        <Button
          label="Stop"
          icon="stop"
          size="sm"
          variant="destructive"
          onPress={controller.stop}
        />
        <Button
          label="Cancel"
          size="sm"
          variant="ghost"
          onPress={controller.reset}
        />
        <Text variant="caption" tone="muted">
          Recording {formatSpokenAnswerTime(state.seconds)} /{' '}
          {formatSpokenAnswerTime(SPOKEN_ANSWER_MAX_SECONDS)}
        </Text>
      </View>
    );
  }

  if (state.status === 'transcribing') {
    return (
      <View className="flex-row items-center gap-2">
        <Text variant="caption" tone="muted">
          Writing your answer…
        </Text>
        <Button
          label="Cancel"
          size="sm"
          variant="ghost"
          onPress={controller.reset}
        />
      </View>
    );
  }

  return (
    <View className="gap-1">
      <View className="flex-row gap-2">
        <Button
          label={state.status === 'starting' ? 'Starting…' : 'Speak'}
          icon="mic"
          size="sm"
          variant="secondary"
          disabled={
            disabled ||
            !online ||
            access === 'loading' ||
            state.status === 'starting'
          }
          onPress={() => void controller.start()}
          className="bg-background"
        />
        {state.failure?.canRetry ? (
          <Button
            label="Try again"
            size="sm"
            variant="secondary"
            disabled={disabled || !online}
            onPress={controller.retry}
            className="bg-background"
          />
        ) : null}
      </View>
      {state.failure ? (
        <Text variant="caption" tone="destructive">
          {state.failure.message}
        </Text>
      ) : null}
    </View>
  );
}
