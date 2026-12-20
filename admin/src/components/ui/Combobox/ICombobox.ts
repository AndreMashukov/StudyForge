import type { Control, FieldPath, FieldValues } from 'react-hook-form';

export interface IComboboxOption {
  value: string;
  label: string;
  disabled?: boolean;
}

export interface IComboboxBaseProps {
  options: IComboboxOption[];
  value?: string;
  /** Called only when the user picks an option other than the current one. */
  onValueChange?: (value: string) => void;
  placeholder?: string;
  searchPlaceholder?: string;
  emptyText?: string;
  disabled?: boolean;
  id?: string;
  'aria-label': string;
}

export type IComboboxProps<
  TFieldValues extends FieldValues = FieldValues,
  TName extends FieldPath<TFieldValues> = FieldPath<TFieldValues>,
> = IComboboxBaseProps & {
  control?: Control<TFieldValues>;
  name?: TName;
  /** Maps the option value before writing to RHF state. */
  transformValue?: (value: string) => unknown;
};
