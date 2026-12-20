'use client';

import * as PopoverPrimitive from '@radix-ui/react-popover';
import { cn, selectContentStyles, selectTriggerStyles } from '@study-forge/ui';
import { Command } from 'cmdk';
import { Check, ChevronDown, Search } from 'lucide-react';
import { useRef, useState } from 'react';
import { Controller, type FieldPath, type FieldValues } from 'react-hook-form';
import { filterByLabel } from './Combobox.filter';
import type { IComboboxBaseProps, IComboboxProps } from './ICombobox';

function BaseCombobox({
  options,
  value,
  onValueChange,
  placeholder = 'Select an option',
  searchPlaceholder = 'Search…',
  emptyText = 'No results found.',
  disabled = false,
  id,
  'aria-label': ariaLabel,
}: IComboboxBaseProps) {
  const [open, setOpen] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const selected = options.find((option) => option.value === value);

  const handleSelect = (nextValue: string) => {
    setOpen(false);
    if (nextValue !== value) {
      onValueChange?.(nextValue);
    }
  };

  // Wait for the filtered items to render, then show the best match.
  const scrollToFirstMatch = () => {
    requestAnimationFrame(() => listRef.current?.scrollTo({ top: 0 }));
  };

  return (
    <PopoverPrimitive.Root open={open} onOpenChange={setOpen}>
      <PopoverPrimitive.Trigger asChild>
        <button
          type="button"
          id={id}
          role="combobox"
          aria-expanded={open}
          aria-haspopup="listbox"
          aria-label={ariaLabel}
          disabled={disabled}
          title={selected?.label}
          data-placeholder={selected ? undefined : ''}
          className={selectTriggerStyles}
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault();
              setOpen(true);
            }
          }}
        >
          <span>{selected?.label ?? placeholder}</span>
          <ChevronDown className="h-4 w-4 shrink-0 opacity-50" aria-hidden />
        </button>
      </PopoverPrimitive.Trigger>
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content
          align="start"
          sideOffset={4}
          collisionPadding={8}
          className={cn(
            selectContentStyles,
            'w-[max(var(--radix-popover-trigger-width,0px),20rem)] max-w-[var(--radix-popover-content-available-width)] outline-none',
          )}
        >
          <Command
            label={ariaLabel}
            defaultValue={selected?.value}
            filter={filterByLabel}
          >
            <div className="flex items-center gap-2 border-b border-border/60 px-3.5">
              <Search className="h-4 w-4 shrink-0 opacity-50" aria-hidden />
              <Command.Input
                placeholder={searchPlaceholder}
                onValueChange={scrollToFirstMatch}
                className="h-10 w-full bg-transparent text-sm outline-none placeholder:text-muted-foreground"
              />
            </div>
            <Command.List
              ref={listRef}
              label={ariaLabel}
              className="max-h-[min(18rem,calc(var(--radix-popover-content-available-height,21rem)-3rem))] overflow-y-auto p-1.5"
            >
              <Command.Empty className="px-3 py-4 text-sm text-muted-foreground">
                {emptyText}
              </Command.Empty>
              {options.map((option) => (
                <Command.Item
                  key={option.value}
                  value={option.value}
                  keywords={[option.label]}
                  disabled={option.disabled}
                  onSelect={() => handleSelect(option.value)}
                  className={cn(
                    'relative flex cursor-default select-none items-center rounded-lg py-2 pl-8 pr-3 text-left text-sm outline-none',
                    'data-[selected=true]:bg-foreground/[0.07]',
                    'data-[disabled=true]:pointer-events-none data-[disabled=true]:opacity-50',
                  )}
                >
                  {option.value === value ? (
                    <Check className="absolute left-2.5 h-4 w-4" aria-hidden />
                  ) : null}
                  <span className="min-w-0 break-words">{option.label}</span>
                </Command.Item>
              ))}
            </Command.List>
          </Command>
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}

export function Combobox<
  TFieldValues extends FieldValues = FieldValues,
  TName extends FieldPath<TFieldValues> = FieldPath<TFieldValues>,
>({
  control,
  name,
  value,
  onValueChange,
  transformValue,
  ...props
}: IComboboxProps<TFieldValues, TName>) {
  if (control && name) {
    return (
      <Controller
        control={control}
        name={name}
        render={({ field }) => (
          <BaseCombobox
            {...props}
            value={field.value ? String(field.value) : undefined}
            onValueChange={(nextValue) => {
              field.onChange(
                transformValue ? transformValue(nextValue) : nextValue,
              );
              onValueChange?.(nextValue);
            }}
          />
        )}
      />
    );
  }

  return (
    <BaseCombobox {...props} value={value} onValueChange={onValueChange} />
  );
}
