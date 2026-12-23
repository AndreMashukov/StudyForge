'use client';

import { useFormStatus } from 'react-dom';
import { LoaderCircle } from 'lucide-react';
import { Button, type IButtonProps } from '@admin/components/ui/Button';

export function SubmitButton({ children, disabled, ...props }: IButtonProps) {
  const { pending } = useFormStatus();
  return (
    <Button
      {...props}
      type="submit"
      disabled={disabled || pending}
      aria-busy={pending}
    >
      {pending && (
        <LoaderCircle className="mr-2 size-4 animate-spin" aria-hidden="true" />
      )}
      {children}
    </Button>
  );
}
