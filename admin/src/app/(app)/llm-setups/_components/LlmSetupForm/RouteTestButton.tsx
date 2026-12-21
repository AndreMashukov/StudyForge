'use client';

import { GENERATION_KIND_METADATA } from '@shared-types';
import { Button } from '@study-forge/ui';
import { usePathname, useRouter } from 'next/navigation';
import { useState } from 'react';
import { useWatch, type Control } from 'react-hook-form';
import {
  isAdminUnauthorizedResponse,
  redirectToAdminLogin,
} from '@admin/auth/client-login-redirect';
import { testGenerationRoute } from '@admin/mutations/llm-setups';
import {
  toGenerationRoute,
  type IAdminConfigurableGenerationKind,
  type ILlmSetupFormValues,
} from './LlmSetupForm.form';

interface IRouteTestOutcome {
  /** The route that was tested; the outcome is hidden once the form differs. */
  routeKey: string;
  success: boolean;
  message: string;
}

export function RouteTestButton({
  kind,
  control,
}: {
  kind: IAdminConfigurableGenerationKind;
  control: Control<ILlmSetupFormValues>;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [isTesting, setIsTesting] = useState(false);
  const [outcome, setOutcome] = useState<IRouteTestOutcome | null>(null);

  const entry = useWatch({ control, name: `generationRoutes.${kind}` });
  const route = toGenerationRoute(kind, entry);
  const routeKey = JSON.stringify(route);

  const handleTest = async () => {
    setIsTesting(true);
    setOutcome(null);

    try {
      const { response, payload } = await testGenerationRoute(kind, route);

      if (isAdminUnauthorizedResponse(response)) {
        redirectToAdminLogin(router, pathname);
        return;
      }

      const success = response.ok && payload.success === true;
      setOutcome({
        routeKey,
        success,
        message:
          payload.message ?? (success ? 'Works.' : 'Failed to test the route.'),
      });
    } catch {
      setOutcome({
        routeKey,
        success: false,
        message: 'Failed to test the route.',
      });
    } finally {
      setIsTesting(false);
    }
  };

  return (
    <div className="space-y-2">
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={isTesting || !route.connectionId || !route.model}
        onClick={handleTest}
        aria-label={`Test ${GENERATION_KIND_METADATA[kind].label} route`}
      >
        {isTesting ? 'Testing…' : 'Test route'}
      </Button>
      <p
        role="status"
        className={`max-w-xs break-words text-xs ${
          outcome?.success ? 'text-muted-foreground' : 'text-destructive'
        }`}
      >
        {outcome?.routeKey === routeKey ? outcome.message : null}
      </p>
    </div>
  );
}
