// Sentry init options for the server, edge and browser SDKs (task 4 slice D).
// Each side starts only with its own DSN, and every event and breadcrumb goes through the
// scrubbers, so nothing personal is sent. Client-safe: holds no secret (the DSNs are not secrets).
import { scrubBreadcrumb, scrubEvent, type ScrubBreadcrumb, type ScrubEvent } from "./scrub";

export interface SentryOptions {
  dsn: string;
  environment: string;
  sendDefaultPii: false;
  /** Left unset: no tracing. */
  tracesSampleRate?: number;
  /** The SDK collects no URL query strings at all (the scrubber strips them too). */
  dataCollection: { urlQueryParams: false };
  beforeSend: (event: ScrubEvent, hint?: unknown) => ScrubEvent | null;
  beforeBreadcrumb: (breadcrumb: ScrubBreadcrumb, hint?: unknown) => ScrubBreadcrumb | null;
  /** Never set: no extra integrations (no Replay). */
  integrations?: never[];
  replaysSessionSampleRate?: number;
  replaysOnErrorSampleRate?: number;
  [key: string]: unknown;
}

/** Netlify's deploy context (production, deploy-preview, branch-deploy), else the Node env. */
function environment(): string {
  return process.env.CONTEXT?.trim() || process.env.NODE_ENV || "development";
}

function options(dsn: string | undefined): SentryOptions | null {
  const trimmed = dsn?.trim();
  if (!trimmed) return null;
  return {
    dsn: trimmed,
    environment: environment(),
    sendDefaultPii: false,
    dataCollection: { urlQueryParams: false },
    replaysSessionSampleRate: 0,
    replaysOnErrorSampleRate: 0,
    beforeSend: scrubEvent,
    beforeBreadcrumb: scrubBreadcrumb,
  };
}

/** Options for the server and edge Sentry SDK, or null when SENTRY_DSN is not set. */
export function serverOptions(): SentryOptions | null {
  return options(process.env.SENTRY_DSN);
}

/** Options for the browser Sentry SDK, or null when NEXT_PUBLIC_SENTRY_DSN is not set. */
export function browserOptions(): SentryOptions | null {
  return options(process.env.NEXT_PUBLIC_SENTRY_DSN);
}
