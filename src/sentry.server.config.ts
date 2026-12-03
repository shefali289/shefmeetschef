// Server (Node.js) Sentry. Starts only when SENTRY_DSN is set; loaded by src/instrumentation.ts.
import "server-only";
import * as Sentry from "@sentry/nextjs";
import { serverOptions } from "@/lib/monitoring/sentry-options";

const options = serverOptions();
// The scrubbers are typed on the fields they clean, a structural subset of Sentry's own event types.
if (options) Sentry.init(options as unknown as Parameters<typeof Sentry.init>[0]);
