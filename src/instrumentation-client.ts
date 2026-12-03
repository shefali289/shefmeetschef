// Browser Sentry. Starts only when NEXT_PUBLIC_SENTRY_DSN is set; never sends personal data.
// The SDK is loaded with a dynamic import, so visitors download no Sentry code while it is off.
import { browserOptions } from "@/lib/monitoring/sentry-options";

const options = browserOptions();
if (options) {
  void import("@sentry/nextjs").then((Sentry) =>
    // The scrubbers are typed on the fields they clean, a structural subset of Sentry's own event types.
    Sentry.init(options as unknown as Parameters<typeof Sentry.init>[0]),
  );
}
