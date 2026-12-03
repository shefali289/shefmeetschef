// Next.js start-up hook: server and edge Sentry, each only when SENTRY_DSN is set.
import * as Sentry from "@sentry/nextjs";

export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME === "nodejs") await import("./sentry.server.config");
  if (process.env.NEXT_RUNTIME === "edge") await import("./sentry.edge.config");
}

// Server component, route handler and middleware errors (a no-op while Sentry is off).
export const onRequestError = Sentry.captureRequestError;
