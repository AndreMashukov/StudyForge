'use client';

import { useState } from 'react';
import { ChevronDown, Settings2 } from 'lucide-react';
import type { IArtifactEvaluationSettings } from '@shared-types/artifact-evaluations';
import { Card, CardContent } from '@admin/components/ui/Card';
import { Checkbox } from '@admin/components/ui/Checkbox';
import { Input } from '@admin/components/ui/Input';
import { Label } from '@admin/components/ui/Label';
import { SelectField } from '@admin/components/ui/SelectField';
import { StatusBadge } from '@admin/components/ui/StatusBadge';
import { SubmitButton } from '@admin/components/ui/SubmitButton';
import { saveEvaluationSettingsAction } from '../actions';

interface IEvaluationSettingsProps {
  settings: IArtifactEvaluationSettings;
}

export function EvaluationSettings({ settings }: IEvaluationSettingsProps) {
  const [enabled, setEnabled] = useState(settings.enabled);
  const [extendRetention, setExtendRetention] = useState(
    settings.extendTraceRetention,
  );
  return (
    <Card>
      <details className="group">
        <summary className="grid cursor-pointer list-none grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 rounded-2xl p-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:grid-cols-[auto_minmax(0,1fr)_auto_auto] [&::-webkit-details-marker]:hidden">
          <span className="rounded-lg bg-muted p-2 text-muted-foreground">
            <Settings2 className="size-4" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <h2 className="text-sm font-semibold">Evaluation settings</h2>
            <p className="text-xs text-muted-foreground">
              {settings.judgeModel.endsWith(':free')
                ? 'Raven-1 (free)'
                : 'Raven-1'}{' '}
              · {settings.maxDailyRequests.toLocaleString()} requests/day
            </p>
            <p className="break-words text-xs text-muted-foreground">
              Rubric reviewer · {settings.rubricModel}
            </p>
          </div>
          <StatusBadge
            tone={settings.enabled ? 'success' : 'neutral'}
            className="col-span-2 col-start-2 row-start-2 justify-self-start sm:col-span-1 sm:col-start-3 sm:row-start-1"
          >
            {settings.enabled
              ? 'Automatic evaluations on'
              : 'Automatic evaluations off'}
          </StatusBadge>
          <ChevronDown
            className="col-start-3 row-start-1 size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180 sm:col-start-4"
            aria-hidden="true"
          />
        </summary>
        <CardContent className="border-t border-border/60 pt-5">
          <form action={saveEvaluationSettingsAction} className="space-y-5">
            <div className="grid gap-5 lg:grid-cols-2">
              <Checkbox
                name="enabled"
                checked={enabled}
                onChange={setEnabled}
                label="Enable automatic evaluations"
                description="Queue an independent evaluation when diagram quiz generation finishes."
              />
              <Checkbox
                name="extendTraceRetention"
                checked={extendRetention}
                onChange={setExtendRetention}
                label="Extend evaluated trace retention"
                description="Preserve evaluated traces in LangSmith for longer."
              />
              <SelectField
                name="judgeModel"
                label="Blind answer judge"
                defaultValue={settings.judgeModel}
                options={[
                  { value: 'langchain/raven-1:free', label: 'Raven-1 (free)' },
                  { value: 'langchain/raven-1', label: 'Raven-1' },
                ]}
              />
              <div className="space-y-1.5">
                <Label htmlFor="evaluation-rubric-model">
                  Rubric reviewer model
                </Label>
                <Input
                  id="evaluation-rubric-model"
                  name="rubricModel"
                  defaultValue={settings.rubricModel}
                  placeholder="typesafe/jev-1.16"
                  aria-describedby="evaluation-rubric-model-help"
                  autoCapitalize="none"
                  spellCheck={false}
                  required
                  maxLength={160}
                />
                <p
                  id="evaluation-rubric-model-help"
                  className="text-xs text-muted-foreground"
                >
                  Enter an{' '}
                  <a
                    href="https://openrouter.ai/models"
                    target="_blank"
                    rel="noreferrer"
                    className="text-primary hover:underline"
                  >
                    OpenRouter model ID
                  </a>
                  : a Jev decision model such as typesafe/jev-1.16, or a chat
                  model that supports JSON output. A decision model takes one
                  request per question and gives a probability instead of a
                  reason. Paid models use credits from the evaluation account.
                </p>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="evaluation-request-limit">
                  Daily request limit
                </Label>
                <Input
                  id="evaluation-request-limit"
                  name="maxDailyRequests"
                  type="number"
                  min={3}
                  max={10000}
                  required
                  defaultValue={settings.maxDailyRequests}
                />
              </div>
            </div>
            <div className="flex justify-end">
              <SubmitButton>Save settings</SubmitButton>
            </div>
          </form>
        </CardContent>
      </details>
    </Card>
  );
}
