'use client';

import type { IProviderConnectionCatalogEntry } from '@shared-types';
import {
  DEFAULT_DOCUMENT_NARRATION_VOICE,
  GENERATION_KIND_METADATA,
} from '@shared-types';
import { zodResolver } from '@hookform/resolvers/zod';
import { Button, Label, cn } from '@study-forge/ui';
import { ChevronDown } from 'lucide-react';
import { usePathname, useRouter } from 'next/navigation';
import { useState } from 'react';
import {
  useForm,
  useFormState,
  useWatch,
  type Control,
  type FieldErrors,
  type Path,
  type UseFormSetValue,
} from 'react-hook-form';
import {
  isAdminUnauthorizedResponse,
  redirectToAdminLogin,
} from '@admin/auth/client-login-redirect';
import { deleteLlmSetup, saveLlmSetup } from '@admin/mutations/llm-setups';
import { filterModelsForModality } from '@admin/domain/provider-model-catalog/ui';
import { Card, CardContent } from '@admin/components/ui/Card';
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

const generationGroups = getGenerationKindGroups();

function FieldErrorMessage({ message }: { message?: string }) {
  if (!message) {
    return null;
  }

  return <p className="text-xs text-destructive">{message}</p>;
}

function routeNeedsConfiguration(route: {
  connectionId: string;
  model: string;
}): boolean {
  return !route.connectionId?.trim() || !route.model?.trim();
}

function routeHasErrors(
  errors: FieldErrors<ILlmSetupFormValues>,
  kind: IAdminConfigurableGenerationKind,
): boolean {
  return Boolean(
    errors.generationRoutes?.[kind] ||
      (kind === 'diagramQuiz' && errors.diagramQuizCriticRoute),
  );
}

function GenerationKindRow({
  kind,
  connections,
  control,
  setValue,
  expanded,
  onToggle,
}: {
  kind: IAdminConfigurableGenerationKind;
  connections: IProviderConnectionCatalogEntry[];
  control: Control<ILlmSetupFormValues>;
  setValue: UseFormSetValue<ILlmSetupFormValues>;
  expanded: boolean;
  onToggle: () => void;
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

  const route = useWatch({ control, name: `generationRoutes.${kind}` });
  const { errors } = useFormState({ control });
  const routeErrors = errors.generationRoutes?.[kind];
  const selectedConnection = connections.find(
    (connection) => connection.id === route.connectionId,
  );
  const needsConfiguration = routeNeedsConfiguration(route);
  const hasErrors = routeHasErrors(errors, kind);
  const workflowLabel = route.workflow
    ? formatWorkflowOptionLabel(kind, route.workflow).split(' — ')[0]
    : 'No workflow selected';
  const showWorkflow =
    workflowOptions.length > 1 || !workflowOptions.includes(route.workflow);
  const summaryWorkflow =
    workflowLabel === 'directWithRepair'
      ? 'Direct with repair'
      : workflowLabel.charAt(0).toUpperCase() + workflowLabel.slice(1);

  return (
    <div className="border-b border-border last:border-0">
      <Button
        id={`${kind}-summary`}
        type="button"
        variant="ghost"
        aria-expanded={expanded}
        aria-controls={`${kind}-details`}
        onClick={onToggle}
        className={cn(
          'h-auto w-full justify-between gap-3 rounded-none px-3 py-2.5 text-left whitespace-normal sm:px-4',
          expanded && 'bg-muted/40',
        )}
      >
        <span className="grid min-w-0 flex-1 gap-x-4 gap-y-1 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)_minmax(0,0.65fr)] lg:items-center">
          <span className="min-w-0">
            <span className="block font-medium">{label}</span>
            <span className="block text-xs font-normal text-muted-foreground capitalize">
              {metadata.requiredModality}
            </span>
          </span>
          <span className="min-w-0 text-xs font-normal">
            {needsConfiguration || hasErrors ? (
              <span className="block text-destructive">
                {hasErrors ? 'Review required fields' : 'Needs configuration'}
              </span>
            ) : null}
            <span
              title={route.model}
              className="block truncate text-sm font-medium"
            >
              {route.model || 'No model selected'}
            </span>
            <span
              title={selectedConnection?.label ?? route.connectionId}
              className="block truncate text-muted-foreground"
            >
              {selectedConnection?.label ??
                (route.connectionId || 'No connection selected')}
            </span>
          </span>
          <span className="text-xs font-normal text-muted-foreground">
            {summaryWorkflow}
          </span>
        </span>
        <ChevronDown
          className={cn(
            'h-4 w-4 shrink-0 text-muted-foreground transition-transform',
            expanded && 'rotate-180',
          )}
          aria-hidden
        />
      </Button>

      <div id={`${kind}-details`} hidden={!expanded} className="scroll-mt-4">
        <div className="space-y-4 border-t border-border/60 bg-muted/20 px-3 py-4 sm:px-4">
          <p className="text-sm text-muted-foreground">
            {metadata.description}
          </p>
          <div
            className={cn(
              'grid gap-4 md:grid-cols-2',
              (showWorkflow || isSpeechGenerationKind(kind)) &&
                'xl:grid-cols-3',
            )}
          >
            <div className="min-w-0 space-y-1.5">
              <Label htmlFor={`${kind}-connection`}>Provider connection</Label>
              <Combobox
                id={`${kind}-connection`}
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
              <FieldErrorMessage message={routeErrors?.connectionId?.message} />
            </div>
            <div className="min-w-0 space-y-1.5">
              <Label>Model</Label>
              <ConnectionModelSelect
                control={control}
                name={modelField}
                models={selectedConnection?.availableModels ?? []}
                modality={metadata.requiredModality}
                currentValue={route.model}
                ariaLabel={`${label} model`}
                emptyHint="Open Provider connections, then Test or Save to sync models."
              />
              <FieldErrorMessage message={routeErrors?.model?.message} />
            </div>
            {showWorkflow ? (
              <div className="min-w-0 space-y-1.5">
                <Label htmlFor={`${kind}-workflow`}>Workflow</Label>
                <Combobox
                  id={`${kind}-workflow`}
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
                  <p className="text-xs text-muted-foreground">
                    {workflowHelpText}
                  </p>
                ) : null}
                <FieldErrorMessage message={routeErrors?.workflow?.message} />
              </div>
            ) : null}
            {isSpeechGenerationKind(kind) ? (
              <div className="min-w-0 space-y-1.5">
                <Label htmlFor={`${kind}-voice`}>Voice</Label>
                <Input
                  id={`${kind}-voice`}
                  control={control}
                  name={generationRouteField(kind, 'voice')}
                  placeholder={DEFAULT_DOCUMENT_NARRATION_VOICE}
                  aria-label={`${metadata.label} voice`}
                />
                <p className="text-xs text-muted-foreground">
                  Prebuilt voice name, for example Kore or Puck. Changing it
                  makes the next edit of each document regenerate its whole
                  narration.
                </p>
                <FieldErrorMessage message={routeErrors?.voice?.message} />
              </div>
            ) : null}
          </div>
          {kind === 'diagramQuiz' ? (
            <DiagramQuizCriticRow
              connections={connections}
              control={control}
              setValue={setValue}
            />
          ) : null}
          <RouteTestButton kind={kind} control={control} />
        </div>
      </div>
    </div>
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
    <div className="space-y-3 rounded-lg border border-border/60 bg-card p-3">
      <div className="font-medium text-sm">Diagram quiz critic</div>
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
      {critic.enabled ? (
        <>
          <div className="grid gap-3 md:grid-cols-2">
            <div className="min-w-0 space-y-1.5">
              <Label htmlFor="critic-connection">Provider connection</Label>
              <Combobox
                id="critic-connection"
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
              <FieldErrorMessage
                message={errors.diagramQuizCriticRoute?.connectionId?.message}
              />
            </div>
            <div className="min-w-0 space-y-1.5">
              <Label>Model</Label>
              <ConnectionModelSelect
                control={control}
                name="diagramQuizCriticRoute.model"
                models={selectedConnection?.availableModels ?? []}
                modality="text"
                currentValue={critic.model}
                ariaLabel="Diagram quiz critic model"
              />
              <FieldErrorMessage
                message={errors.diagramQuizCriticRoute?.model?.message}
              />
            </div>
          </div>
          <p className="text-xs text-muted-foreground">
            Used for every critic round.
          </p>
        </>
      ) : (
        <p className="text-xs text-muted-foreground">
          Inherits the generator + refiner model
          {inheritedModel ? ` (${inheritedModel})` : ''} and follows the
          Escalation route when triggered.
        </p>
      )}
    </div>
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
  const [activeGroup, setActiveGroup] = useState(generationGroups[0].id);
  const [expandedKind, setExpandedKind] =
    useState<IAdminConfigurableGenerationKind | null>(null);

  const form = useForm<ILlmSetupFormValues>({
    resolver: zodResolver(llmSetupFormSchema),
    defaultValues,
    shouldFocusError: false,
  });
  const { errors, isDirty } = form.formState;
  const [routes, critic] = useWatch({
    control: form.control,
    name: ['generationRoutes', 'diagramQuizCriticRoute'],
  });

  const handleInvalidSubmit = (
    validationErrors: FieldErrors<ILlmSetupFormValues>,
  ) => {
    setNotice(null);
    if (validationErrors.name) {
      form.setFocus('name');
      return;
    }

    for (const group of generationGroups) {
      const kind = group.kinds.find((entry) =>
        routeHasErrors(validationErrors, entry),
      );
      if (kind) {
        setActiveGroup(group.id);
        setExpandedKind(kind);
        requestAnimationFrame(() =>
          document.getElementById(`${kind}-summary`)?.focus(),
        );
        return;
      }
    }
  };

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
  }, handleInvalidSubmit);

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

  return (
    <Form {...form}>
      <form onSubmit={handleSubmit}>
        <Card>
          <CardContent className="space-y-5 p-3 sm:p-5">
            {providerWarnings.length > 0 ? (
              <div className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
                {providerWarnings.map((warning) => (
                  <p key={warning}>{warning}</p>
                ))}
              </div>
            ) : null}

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="name">Name</Label>
                <Input
                  id="name"
                  control={form.control}
                  name="name"
                  aria-invalid={Boolean(errors.name)}
                />
                <FieldErrorMessage message={errors.name?.message} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="description">Description</Label>
                <Input
                  id="description"
                  control={form.control}
                  name="description"
                />
              </div>
            </div>

            <section
              aria-labelledby="generation-routes-heading"
              className="space-y-3"
            >
              <div>
                <h2
                  id="generation-routes-heading"
                  className="text-base font-semibold"
                >
                  Generation routes
                </h2>
                <p className="text-xs text-muted-foreground">
                  Expand a route to change its configuration or run a test.
                  Tests use the current selections, incur provider charges, and
                  generate one image for image routes.
                </p>
              </div>
              <div
                role="group"
                aria-label="Generation route group"
                className="flex flex-wrap gap-2"
              >
                {generationGroups.map((group) => {
                  const reviewCount = group.kinds.filter(
                    (kind) =>
                      routeHasErrors(errors, kind) ||
                      routeNeedsConfiguration(routes[kind]) ||
                      (kind === 'diagramQuiz' &&
                        critic.enabled &&
                        routeNeedsConfiguration(critic)),
                  ).length;
                  return (
                    <Button
                      key={group.id}
                      type="button"
                      size="sm"
                      variant={activeGroup === group.id ? 'default' : 'outline'}
                      aria-pressed={activeGroup === group.id}
                      aria-controls={`routes-${group.id}`}
                      onClick={() => setActiveGroup(group.id)}
                      className="gap-2"
                    >
                      {group.label}
                      <span className="text-xs opacity-80">
                        {group.kinds.length}
                      </span>
                      {reviewCount > 0 ? (
                        <span className="rounded-full bg-destructive px-1.5 text-xs text-destructive-foreground">
                          {reviewCount} to review
                        </span>
                      ) : null}
                    </Button>
                  );
                })}
              </div>

              {generationGroups.map((group) => (
                <div
                  key={group.id}
                  id={`routes-${group.id}`}
                  hidden={activeGroup !== group.id}
                  className="overflow-hidden rounded-lg border border-border"
                >
                  <div
                    aria-hidden
                    className="hidden border-b border-border bg-muted/50 px-4 py-2 text-xs font-medium text-muted-foreground lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)_minmax(0,0.65fr)_1rem] lg:gap-4"
                  >
                    <span>Generation kind</span>
                    <span>Model / provider</span>
                    <span>Workflow</span>
                  </div>
                  {group.kinds.map((kind) => (
                    <GenerationKindRow
                      key={kind}
                      kind={kind}
                      connections={providerConnections}
                      control={form.control}
                      setValue={form.setValue}
                      expanded={expandedKind === kind}
                      onToggle={() =>
                        setExpandedKind((current) =>
                          current === kind ? null : kind,
                        )
                      }
                    />
                  ))}
                </div>
              ))}
            </section>
          </CardContent>

          <div className="sticky bottom-0 z-10 space-y-2 rounded-b-2xl border-t border-border bg-card p-3 shadow-[0_-4px_12px_rgb(0_0_0/0.04)] sm:px-5">
            {notice ? (
              <p role="alert" className="text-sm text-destructive">
                {notice}
              </p>
            ) : Object.keys(errors).length > 0 ? (
              <p role="alert" className="text-sm text-destructive">
                Review the required fields before saving.
              </p>
            ) : isDirty ? (
              <p className="text-xs text-muted-foreground">Unsaved changes</p>
            ) : null}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="submit"
                  size="sm"
                  disabled={isSubmitting || isDeleting}
                >
                  {isSubmitting ? 'Saving…' : 'Save setup'}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => router.push('/llm-setups')}
                >
                  Cancel
                </Button>
              </div>
              {setupId ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="text-destructive hover:text-destructive"
                  disabled={isSubmitting || isDeleting}
                  onClick={handleDelete}
                >
                  {isDeleting ? 'Deleting…' : 'Delete setup'}
                </Button>
              ) : null}
            </div>
          </div>
        </Card>
      </form>
    </Form>
  );
}
