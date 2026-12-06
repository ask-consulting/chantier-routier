import { HttpException } from '@nestjs/common';
import * as Sentry from '@sentry/nestjs';
import type { ErrorEvent, EventHint, NodeOptions } from '@sentry/nestjs';
import { scrubErrorEvent } from '@chantia/shared';
import { DomainException } from '../domain/domain.exception';

/**
 * Error tracking (`docs/18-suivi-des-erreurs.md`): the unexpected only, and
 * nothing of what someone typed. Without `SENTRY_DSN`, nothing is set up and
 * nothing leaves — locally, in CI, in the tests.
 */

/** The tags this API sets: the only ones that leave. */
export const REPORT_TAGS = ['status', 'task'] as const;

/**
 * Whether an error is worth a report: an answer of 500 or more, or an error
 * that is no HTTP answer at all. A 4xx — a business refusal, the validation
 * pipe, the throttler's 429, Fastify's 404 — is an answer, not a failure.
 */
export function isReportable(error: unknown): boolean {
  if (error instanceof DomainException) {
    return false;
  }
  if (error instanceof HttpException) {
    return error.getStatus() >= 500;
  }
  const status = typeof error === 'object' && error !== null ? (error as { statusCode?: unknown; status?: unknown }).statusCode ?? (error as { status?: unknown }).status : undefined;
  return typeof status !== 'number' || status >= 500;
}

/** A Prisma error's code and model — all that is said of it. */
export function prismaOf(error: unknown): { code?: string; model?: string } | undefined {
  if (typeof error !== 'object' || error === null || !/^Prisma/.test((error as Error).constructor?.name ?? '')) {
    return undefined;
  }
  const { code, meta } = error as { code?: unknown; meta?: { modelName?: unknown } };
  return {
    ...(typeof code === 'string' ? { code } : {}),
    ...(typeof meta?.modelName === 'string' ? { model: meta.modelName } : {}),
  };
}

/** What leaves: a reportable error, its event rebuilt by the shared rule. */
export function beforeSend(event: ErrorEvent, hint: EventHint): ErrorEvent | null {
  if (!isReportable(hint.originalException)) {
    return null;
  }
  const prisma = prismaOf(hint.originalException);
  return scrubErrorEvent(event as unknown as Record<string, unknown>, { tags: REPORT_TAGS, ...(prisma ? { prisma } : {}) }) as unknown as ErrorEvent;
}

/** SDK 11's collection, all of it off but the three harmless headers. */
export const NOTHING_COLLECTED: NonNullable<NodeOptions['dataCollection']> = {
  userInfo: false,
  cookies: false,
  httpHeaders: { request: { allow: ['content-type', 'user-agent', 'accept-language'] }, response: false },
  httpBodies: [],
  urlQueryParams: false,
  graphQL: { document: false, variables: false },
  genAI: { inputs: false, outputs: false },
  mcp: { inputs: false, outputs: false },
  databaseQueryData: false,
  queues: false,
  stackFrameVariables: false,
  frameContextLines: 0,
};

/** The options to start with, or null without a DSN: then nothing is started. */
export function errorTrackingOptions(env: NodeJS.ProcessEnv): NodeOptions | null {
  const dsn = env.SENTRY_DSN?.trim();
  if (!dsn) {
    return null;
  }
  const release = env.RENDER_GIT_COMMIT?.trim() || env.GIT_SHA?.trim() || undefined;
  return {
    dsn,
    environment: env.SENTRY_ENVIRONMENT?.trim() || env.NODE_ENV || 'development',
    ...(release ? { release } : {}),
    // No `tracesSampleRate`, not even 0: it would set up the tracing.
    // Nothing collected at the source either — `beforeSend` rebuilds the event
    // anyway, but what is never gathered cannot leak.
    dataCollection: NOTHING_COLLECTED,
    includeLocalVariables: false,
    maxBreadcrumbs: 0,
    beforeBreadcrumb: () => null,
    beforeSend,
  };
}

/**
 * An error said in a log line or a message: its name and code, never its
 * message — which may quote a query, a row, a third party's body. A message
 * never interpolates a value someone typed (`docs/18-suivi-des-erreurs.md`).
 */
export function describeError(error: unknown): string {
  if (!(error instanceof Error)) {
    return 'unknown error';
  }
  const code = (error as { code?: unknown }).code;
  return typeof code === 'string' && /^[A-Za-z0-9_]{1,40}$/.test(code) ? `${error.name} ${code}` : error.name;
}

/**
 * A failure of work no request waits for — the daily purge, a notification —
 * reported with its task's name. Nothing happens without a DSN.
 */
export function reportError(error: unknown, task: string): void {
  Sentry.withScope((scope) => {
    scope.setTag('task', task);
    Sentry.captureException(error);
  });
}
