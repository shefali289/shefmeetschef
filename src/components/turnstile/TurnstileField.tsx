"use client";
// Cloudflare Turnstile widget for a form. Renders nothing without the site key. The widget's token
// goes into a hidden cf-turnstile-response field, which the server action checks.
import { useEffect, useRef, useState } from "react";
import { TURNSTILE_FIELD, type TurnstileAction } from "@/lib/turnstile/actions";

export interface TurnstileFieldProps {
  action: TurnstileAction;
}

interface TurnstileApi {
  render: (container: HTMLElement, options: Record<string, unknown>) => string | undefined;
  reset: (widgetId?: string) => void;
  remove: (widgetId?: string) => void;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

const SCRIPT_ID = "cf-turnstile-script";
const SCRIPT_SRC = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

/** Loads Cloudflare's script once per page, however many fields there are. */
function loadTurnstile(): Promise<TurnstileApi> {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  let script = document.getElementById(SCRIPT_ID) as HTMLScriptElement | null;
  if (!script) {
    script = document.createElement("script");
    script.id = SCRIPT_ID;
    script.src = SCRIPT_SRC;
    script.async = true;
    script.defer = true;
    document.head.appendChild(script);
  }
  const loading = script;
  return new Promise((resolve, reject) => {
    loading.addEventListener("load", () => (window.turnstile ? resolve(window.turnstile) : reject(new Error("no turnstile"))));
    loading.addEventListener("error", () => reject(new Error("turnstile failed to load")));
  });
}

/** The Turnstile widget and its hidden cf-turnstile-response field, when the site key is set. */
export default function TurnstileField({ action }: TurnstileFieldProps) {
  const siteKey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY?.trim();
  const containerRef = useRef<HTMLDivElement>(null);
  // Kept in state (a controlled field): a hidden input's value is its default value, so an
  // uncontrolled one would be wiped whenever the parent form re-renders.
  const [token, setToken] = useState("");

  useEffect(() => {
    const container = containerRef.current;
    if (!siteKey || !container) return;
    let cancelled = false;
    let api: TurnstileApi | null = null;
    let widgetId: string | undefined;

    // A token can be used once. After each submit (the form has read the token by then), ask the
    // widget for a fresh one so a second try is not refused.
    const form = container.closest("form");
    let resetTimer: ReturnType<typeof setTimeout> | undefined;
    const onSubmit = () => {
      resetTimer = setTimeout(() => {
        setToken("");
        if (api && widgetId !== undefined) api.reset(widgetId);
      }, 0);
    };
    form?.addEventListener("submit", onSubmit);

    loadTurnstile()
      .then((turnstile) => {
        if (cancelled) return;
        api = turnstile;
        widgetId = turnstile.render(container, {
          sitekey: siteKey,
          action,
          // Our own hidden field below is the only cf-turnstile-response in the form.
          "response-field": false,
          size: "flexible",
          callback: setToken,
          "expired-callback": () => setToken(""),
          "error-callback": () => setToken(""),
        });
      })
      .catch(() => undefined); // the server refuses without a token and says to try again

    return () => {
      cancelled = true;
      clearTimeout(resetTimer);
      form?.removeEventListener("submit", onSubmit);
      if (api && widgetId !== undefined) api.remove(widgetId);
    };
  }, [siteKey, action]);

  if (!siteKey) return null;
  return (
    <div>
      <div ref={containerRef} data-action={action} className="min-h-[65px]" />
      <input type="hidden" name={TURNSTILE_FIELD} value={token} readOnly />
    </div>
  );
}
