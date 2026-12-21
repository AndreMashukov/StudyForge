import { NextResponse } from 'next/server';
import { getAdminApiStatusCode } from '@admin/app/api/_utils/route-utils';
import { requireAdminSession } from '@admin/auth/session';
import { testGenerationRouteFromRequest } from '@admin/data/llm-route-test';

/** Above the provider request timeout, so a slow provider still gets an answer. */
export const maxDuration = 60;

export async function POST(request: Request) {
  try {
    await requireAdminSession();
    const body: unknown = await request.json();
    return NextResponse.json(await testGenerationRouteFromRequest(body));
  } catch (error) {
    const message =
      error instanceof Error ? error.message : 'Failed to test the route.';
    return NextResponse.json(
      { success: false, message },
      { status: getAdminApiStatusCode(error) },
    );
  }
}
