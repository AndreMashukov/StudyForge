'use client';

import { useId } from 'react';
import {
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  cn,
} from '@study-forge/ui';

interface ISelectFieldProps {
  name: string;
  label: string;
  defaultValue: string;
  options: { value: string; label: string }[];
  className?: string;
}

export function SelectField({
  name,
  label,
  defaultValue,
  options,
  className,
}: ISelectFieldProps) {
  const id = useId();
  // Anchor the select’s hidden native form field within the scroll container.
  return (
    <div className={cn('relative min-w-0 space-y-1.5', className)}>
      <Label htmlFor={id}>{label}</Label>
      <Select name={name} defaultValue={defaultValue}>
        <SelectTrigger id={id}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
