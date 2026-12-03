"use client";
// The /admin "Send a test error" button, with a polite line saying what happened.
import { useActionState } from "react";

export type SentryTestState = "sent" | "off" | null;

const RESULT: Record<"sent" | "off", string> = {
  sent: "Test error sent to Sentry. It should show up in Sentry within a minute.",
  off: "Sentry is not set up yet (SENTRY_DSN is empty), so no test error went out.",
};

export default function SentryTestButton({
  action,
}: {
  action: (prev: SentryTestState, formData: FormData) => Promise<SentryTestState>;
}) {
  const [result, send, pending] = useActionState(action, null);
  return (
    <form action={send} className="mt-3">
      <button
        type="submit"
        disabled={pending}
        className="inline-flex min-h-11 items-center rounded-full border-2 border-copper bg-white px-6 font-semibold text-cocoa hover:bg-blush-light focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-copper disabled:opacity-60"
      >
        {pending ? "Sending a test error…" : "Send a test error"}
      </button>
      <p aria-live="polite" className="mt-2 min-h-6">
        {result ? RESULT[result] : ""}
      </p>
    </form>
  );
}
