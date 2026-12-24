'use client';

import type { IProviderConnectionCatalogEntry } from '@shared-types';
import {
  DEFAULT_DOCUMENT_NARRATION_VOICE,
  GENERATION_KIND_METADATA,
} from '@shared-types';
import { zodResolver } from '@hookform/resolvers/zod';
import { Button, Label } from '@study-forge/ui';
import { usePathname, useRouter } from 'next/navigation';
import { Fragment, useState } from 'react';
import {
  useForm,
  useFormState,
  useWatch,
  type Control,
  type Path,
  type UseFormSetValue,
} from 'react-hook-form';
import {
  isAdminUnauthorizedResponse,
  redirectToAdminLogin,
} from '@admin/auth/client-login-redirect';
import { deleteLlmSetup, saveLlmSetup } from '@admin/mutations/llm-setups';
import { filterModelsForModality } from '@admin/domain/provider-model-catalog/ui';
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from '@admin/components/ui/Card';
import { Input } from '@admin/components/ui/Input';
import { Checkbox } from '@admin/components/ui/Checkbox';
import { Form, FormField, FormItem } from '@admin/components/ui/Form';
import { Combobox } from '@admin/components/ui/Combobox';
import { ConnectionModelSelect } from '@admin/components/connections/ConnectionModelSelect';
import {
  type ILlmSetupFormValues,
  filterConnectionsForModality,
  getGenerationKindGroups,
  getSupportedWorkflowOptions,
  getWorkflowHelpText,
  formatWorkflowOptionLabel,
  type IAdminConfigurableGenerationKind,
  isSpeechGenerationKind,
  isWorkflowOptionDisabled,
  llmSetupFormSchema,
  parseWorkflowValue,
  toGenerationRoutes,
} from './LlmSetupForm.form';
import { RouteTestButton } from './RouteTestButton';

export type { ILlmSetupFormValues } from './LlmSetupForm.form';

export interface ILlmSetupFormProps {
  setupId?: string;
  defaultValues: ILlmSetupFormValues;
  providerConnections: IProviderConnectionCatalogEntry[];
  providerWarnings?: string[];
}

function defaultModelForConnection(
  connection: IProviderConnectionCatalogEntry | undefined,
  modality: import('@shared-types').LlmModality,
): string {
  if (!connection) {
    return '';
  }

  const models = filterModelsForModality(connection.availableModels, modality);
  return models[0]?.id ?? '';
}

function formatConnectionLabel(
  connection: IProviderConnectionCatalogEntry,
): string {
  const credentials = connection.apiKeyConfigured
    ? ''
    : ' — missing credentials';
  const models =
    connection.availableModels.length === 0 ? ' — models not synced' : '';
  return `${connection.label} (${connection.providerKind})${credentials}${models}`;
}

function generationRouteField(
  kind: IAdminConfigurableGenerationKind,
  field: 'connectionId' | 'model' | 'workflow' | 'voice',
): Path<ILlmSetupFormValues> {
  return `generationRoutes.${kind}.${field}`;
}

function GenerationKindRow({
  kind,
  connections,
  control,
  setValue,
}: {
  kind: IAdminConfigurableGenerationKind;
  connections: IProviderConnectionCatalogEntry[];
  control: Control<ILlmSetupFormValues>;
  setValue: UseFormSetValue<ILlmSetupFormValues>;
}) {
  const metadata = GENERATION_KIND_METADATA[kind];
  const label =
    kind === 'diagramQuiz'
      ? 'Diagram quiz generator + refiner'
      : metadata.label;
  const filteredConnections = filterConnectionsForModality(
    connections,
    metadata.requiredModality,
  );
  const workflowOptions = getSupportedWorkflowOptions(kind);
  const workflowHelpText = getWorkflowHelpText(kind);
  const connectionField = generationRouteField(kind, 'connectionId');
  const modelField = generationRouteField(kind, 'model');
  const workflowField = generationRouteField(kind, 'workflow');

  const connectionId = (useWatch({ control, name: connectionField }) ??
    '') as string;
  const modelValue = (useWatch({ control, name: modelField }) ?? '') as string;
  const selectedConnection = connections.find(
    (connection) => connection.id === connectionId,
  );

  return (
    <tr className="border-b border-border last:border-0">
      <td className="px-3 py-3 align-top">
        <div className="font-medium">{label}</div>
        <p className="text-xs text-muted-foreground">{metadata.description}</p>
        <p className="mt-1 text-xs text-muted-foreground">
          Modality: {metadata.requiredModality}
        </p>
      </td>
      <td className="px-3 py-3 align-top">
        <Combobox
          control={control}
          name={connectionField}
          aria-label={`${label} provider connection`}
          placeholder="Select connection"
          searchPlaceholder="Search connections…"
          options={filteredConnections.map((connection) => ({
            value: connection.id,
            label: formatConnectionLabel(connection),
          }))}
          onValueChange={(nextConnectionId) => {
            const nextConnection = connections.find(
              (connection) => connection.id === nextConnectionId,
            );
            const nextModel = defaultModelForConnection(
              nextConnection,
              metadata.requiredModality,
            );
            setValue(modelField, nextModel, {
              shouldDirty: true,
              shouldValidate: true,
            });
          }}
        />
      </td>
      <td className="px-3 py-3 align-top">
        <ConnectionModelSelect
          control={control}
          name={modelField}
          models={selectedConnection?.availableModels ?? []}
          modality={metadata.requiredModality}
          currentValue={modelValue}
          ariaLabel={`${label} model`}
          emptyHint="Open Provider connections, then Test or Save to sync models."
        />
      </td>
      <td className="px-3 py-3 align-top">
        <Combobox
          control={control}
          name={workflowField}
          transformValue={parseWorkflowValue}
          aria-label={`${metadata.label} workflow`}
          placeholder="Select workflow"
          searchPlaceholder="Search workflows…"
          options={workflowOptions.map((workflow) => ({
            value: workflow,
            label: formatWorkflowOptionLabel(kind, workflow),
            disabled: isWorkflowOptionDisabled(kind, workflow),
          }))}
        />
        {workflowHelpText ? (
          <p className="mt-1 text-xs text-muted-foreground">
            {workflowHelpText}
          </p>
        ) : null}
        {isSpeechGenerationKind(kind) ? (
          <div className="mt-3">
            <Label htmlFor={`${kind}-voice`}>Voice</Label>
            <Input
              id={`${kind}-voice`}
              control={control}
              name={generationRouteField(kind, 'voice')}
              placeholder={DEFAULT_DOCUMENT_NARRATION_VOICE}
              aria-label={`${metadata.label} voice`}
            />
            <p className="mt-1 text-xs text-muted-foreground">
              Prebuilt voice name, for example Kore or Puck. Changing it makes
              the next edit of each document regenerate its whole narration.
            </p>
          </div>
        ) : null}
      </td>
      <td className="px-3 py-3 align-top">
        <RouteTestButton kind={kind} control={control} />
      </td>
    </tr>
  );
}

interface IDiagramQuizCriticRowProps {
  connections: IProviderConnectionCatalogEntry[];
  control: Control<ILlmSetupFormValues>;
  setValue: UseFormSetValue<ILlmSetupFormValues>;
}

function DiagramQuizCriticRow({
  connections,
  control,
  setValue,
}: IDiagramQuizCriticRowProps) {
  const critic = useWatch({ control, name: 'diagramQuizCriticRoute' });
  const inheritedModel = useWatch({
    control,
    name: 'generationRoutes.diagramQuiz.model',
  });
  const { errors } = useFormState({ control, name: 'diagramQuizCriticRoute' });
  const textConnections = filterConnectionsForModality(connections, 'text');
  const selectedConnection = textConnections.find(
    (connection) => connection.id === critic.connectionId,
  );

  return (
    <tr className="border-b border-border last:border-0">
      <td className="space-y-2 px-3 py-3 align-top">
        <div className="font-medium">Diagram quiz critic</div>
        <FormField
          control={control}
          name="diagramQuizCriticRoute.enabled"
          render={({ field }) => (
            <FormItem>
              <Checkbox
                checked={field.value}
                onChange={field.onChange}
                onBlur={field.onBlur}
                ref={field.ref}
                label="Use separate critic model"
              />
            </FormItem>
          )}
        />
      </td>
      {critic.enabled ? (
        <>
          <td className="px-3 py-3 align-top">
            <Combobox
              control={control}
              name="diagramQuizCriticRoute.connectionId"
              aria-label="Diagram quiz critic provider connection"
              placeholder="Select connection"
              searchPlaceholder="Search connections…"
              options={textConnections.map((connection) => ({
                value: connection.id,
                label: formatConnectionLabel(connection),
              }))}
              onValueChange={(connectionId) => {
                const connection = textConnections.find(
                  (entry) => entry.id === connectionId,
                );
                setValue(
                  'diagramQuizCriticRoute.model',
                  defaultModelForConnection(connection, 'text'),
                  { shouldDirty: true, shouldValidate: true },
                );
              }}
            />
            {errors.diagramQuizCriticRoute?.connectionId?.message && (
              <p role="alert" className="mt-1 text-xs text-destructive">
                {errors.diagramQuizCriticRoute.connectionId.message}
              </p>
            )}
          </td>
          <td className="px-3 py-3 align-top">
            <ConnectionModelSelect
              control={control}
              name="diagramQuizCriticRoute.model"
              models={selectedConnection?.availableModels ?? []}
              modality="text"
              currentValue={critic.model}
              ariaLabel="Diagram quiz critic model"
            />
            {errors.diagramQuizCriticRoute?.model?.message && (
              <p role="alert" className="mt-1 text-xs text-destructive">
                {errors.diagramQuizCriticRoute.model.message}
              </p>
            )}
          </td>
          <td
            colSpan={2}
            className="px-3 py-3 align-top text-xs text-muted-foreground"
          >
            Used for every critic round.
          </td>
        </>
      ) : (
        <td
          colSpan={4}
          className="px-3 py-3 align-top text-sm text-muted-foreground"
        >
          Inherits the generator + refiner model
          {inheritedModel ? ` (${inheritedModel})` : ''} and follows the
          Escalation route when triggered.
        </td>
      )}
    </tr>
  );
}

export function LlmSetupForm({
  setupId,
  defaultValues,
  providerConnections,
  providerWarnings = [],
}: ILlmSetupFormProps) {
  const router = useRouter();
  const pathname = usePathname();
  const [notice, setNotice] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);

  const form = useForm<ILlmSetupFormValues>({
    resolver: zodResolver(llmSetupFormSchema),
    defaultValues,
  });

  const handleSubmit = form.handleSubmit(async (values) => {
    setIsSubmitting(true);
    setNotice(null);

    try {
      const { enabled, connectionId, model } = values.diagramQuizCriticRoute;
      const payload = {
        name: values.name.trim(),
        description: values.description?.trim() || undefined,
        generationRoutes: toGenerationRoutes(values),
        diagramQuizCriticRoute: enabled ? { connectionId, model } : null,
      };

      const { response, payload: result } = await saveLlmSetup(
        setupId,
        payload,
      );

      if (isAdminUnauthorizedResponse(response)) {
        redirectToAdminLogin(router, pathname);
        return;
      }

      if (!response.ok || !result.success) {
        setNotice(result.message ?? 'Failed to save LLM setup.');
        return;
      }

      router.push('/llm-setups');
      router.refresh();
    } catch {
      setNotice('Failed to save LLM setup.');
    } finally {
      setIsSubmitting(false);
    }
  });

  const handleDelete = async () => {
    if (!setupId) {
      return;
    }

    const confirmed = window.confirm(
      'Delete this LLM setup? This is blocked if any user groups still reference it.',
    );
    if (!confirmed) {
      return;
    }

    setIsDeleting(true);
    setNotice(null);

    try {
      const { response, payload: result } = await deleteLlmSetup(setupId);

      if (isAdminUnauthorizedResponse(response)) {
        redirectToAdminLogin(router, pathname);
        return;
      }

      if (!response.ok || !result.success) {
        setNotice(result.message ?? 'Failed to delete LLM setup.');
        return;
      }

      router.push('/llm-setups');
      router.refresh();
    } catch {
      setNotice('Failed to delete LLM setup.');
    } finally {
      setIsDeleting(false);
    }
  };

  const groups = getGenerationKindGroups();

  return (
    <Card>
      <CardHeader>
        <CardTitle>{setupId ? 'Edit LLM setup' : 'Create LLM setup'}</CardTitle>
      </CardHeader>
      <CardContent>
        <form className="space-y-6" onSubmit={handleSubmit}>
          {providerWarnings.length > 0 ? (
            <div className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
              {providerWarnings.map((warning) => (
                <p key={warning}>{warning}</p>
              ))}
            </div>
          ) : null}

          <div className="space-y-2">
            <Label htmlFor="name">Name</Label>
            <Input id="name" control={form.control} name="name" />
          </div>

          <div className="space-y-2">
            <Label htmlFor="description">Description</Label>
            <Input
              id="description"
              control={form.control}
              name="description"
            />
          </div>

          <p className="text-sm text-muted-foreground">
            Test route sends one small real request with the selected
            connection and model, saved or not. The provider charges for it,
            and image routes generate one image.
          </p>

          {groups.map((group) => (
            <div key={group.id} className="space-y-3">
              <h3 className="text-sm font-medium">{group.label}</h3>
              <div className="overflow-x-auto rounded-lg border border-border">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-border bg-muted/50">
                    <tr>
                      <th className="px-3 py-2 font-medium" scope="col">
                        Generation kind
                      </th>
                      <th
                        className="min-w-64 px-3 py-2 font-medium"
                        scope="col"
                      >
                        Provider connection
                      </th>
                      <th className="px-3 py-2 font-medium" scope="col">
                        Model
                      </th>
                      <th className="px-3 py-2 font-medium" scope="col">
                        Workflow
                      </th>
                      <th
                        className="min-w-48 px-3 py-2 font-medium"
                        scope="col"
                      >
                        Test
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {group.kinds.map((kind) => (
                      <Fragment key={kind}>
                        <GenerationKindRow
                          kind={kind}
                          connections={providerConnections}
                          control={form.control}
                          setValue={form.setValue}
                        />
                        {kind === 'diagramQuiz' && (
                          <Form {...form}>
                            <DiagramQuizCriticRow
                              connections={providerConnections}
                              control={form.control}
                              setValue={form.setValue}
                            />
                          </Form>
                        )}
                      </Fragment>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ))}

          {notice ? (
            <p className="text-sm text-destructive">{notice}</p>
          ) : null}

          <div className="flex flex-wrap gap-3">
            <Button type="submit" disabled={isSubmitting || isDeleting}>
              {isSubmitting ? 'Saving…' : 'Save setup'}
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => router.push('/llm-setups')}
            >
              Cancel
            </Button>
            {setupId ? (
              <Button
                type="button"
                variant="destructive"
                disabled={isSubmitting || isDeleting}
                onClick={handleDelete}
              >
                {isDeleting ? 'Deleting…' : 'Delete setup'}
              </Button>
            ) : null}
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
