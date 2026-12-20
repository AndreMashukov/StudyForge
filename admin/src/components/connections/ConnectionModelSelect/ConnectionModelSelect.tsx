'use client';

import type { IProviderAvailableModel, LlmModality } from '@shared-types';
import type { Control, FieldPath, FieldValues } from 'react-hook-form';
import {
  filterModelsForModality,
  isModelInCatalogForModality,
} from '@admin/domain/provider-model-catalog/ui';
import { Combobox, type IComboboxOption } from '@admin/components/ui/Combobox';

const EMPTY_MODEL_VALUE = '__none__';

export interface IConnectionModelSelectProps<
  TFieldValues extends FieldValues = FieldValues,
  TName extends FieldPath<TFieldValues> = FieldPath<TFieldValues>,
> {
  control: Control<TFieldValues>;
  name: TName;
  models: IProviderAvailableModel[];
  modality: LlmModality;
  currentValue?: string;
  ariaLabel: string;
  disabled?: boolean;
  emptyHint?: string;
  allowEmpty?: boolean;
}

export function ConnectionModelSelect<
  TFieldValues extends FieldValues = FieldValues,
  TName extends FieldPath<TFieldValues> = FieldPath<TFieldValues>,
>({
  control,
  name,
  models,
  modality,
  currentValue = '',
  ariaLabel,
  disabled = false,
  emptyHint = 'Test or save the provider connection to sync models.',
  allowEmpty = false,
}: IConnectionModelSelectProps<TFieldValues, TName>) {
  const catalogModels = filterModelsForModality(models, modality);
  const hasCatalog = models.length > 0;
  const currentIsValid =
    currentValue.length > 0 &&
    isModelInCatalogForModality(models, currentValue, modality);
  const showInvalidOption =
    currentValue.length > 0 && hasCatalog && !currentIsValid;

  if (!hasCatalog) {
    return (
      <div className="space-y-1">
        <Combobox
          control={control}
          name={name}
          disabled
          aria-label={ariaLabel}
          placeholder="No models synced"
          options={
            currentValue ? [{ value: currentValue, label: currentValue }] : []
          }
        />
        <p className="text-xs text-muted-foreground">{emptyHint}</p>
      </div>
    );
  }

  const options: IComboboxOption[] = [
    ...(allowEmpty ? [{ value: EMPTY_MODEL_VALUE, label: 'None' }] : []),
    ...(showInvalidOption
      ? [{ value: currentValue, label: `${currentValue} (not in catalog)` }]
      : []),
    ...catalogModels.map((model) => ({
      value: model.id,
      label:
        model.label === model.id ? model.id : `${model.label} (${model.id})`,
    })),
  ];

  return (
    <div className="space-y-1">
      <Combobox
        control={control}
        name={name}
        disabled={disabled}
        aria-label={ariaLabel}
        placeholder="Select model"
        searchPlaceholder="Search models…"
        options={options}
        transformValue={(nextValue) =>
          nextValue === EMPTY_MODEL_VALUE ? '' : nextValue
        }
      />
      {showInvalidOption ? (
        <p className="text-xs text-destructive">
          Selected model is not in the uploaded catalog for {modality}. Test the
          provider connection to refresh the catalog.
        </p>
      ) : null}
      {catalogModels.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          No uploaded models support the {modality} modality.
        </p>
      ) : null}
    </div>
  );
}
