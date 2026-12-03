// Sentry scrubbers: nothing personal leaves the site (task 4 slice D).
// Client-safe: used by the browser and server Sentry options.

export interface ScrubBreadcrumb {
  type?: string;
  category?: string;
  message?: string;
  level?: string;
  timestamp?: number;
  data?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface ScrubEvent {
  message?: string;
  logentry?: { message?: string; params?: unknown[] };
  exception?: { values?: { type?: string; value?: string; [key: string]: unknown }[] };
  user?: Record<string, unknown>;
  request?: {
    url?: string;
    method?: string;
    cookies?: unknown;
    data?: unknown;
    query_string?: unknown;
    headers?: Record<string, string>;
    env?: unknown;
    [key: string]: unknown;
  };
  transaction?: string;
  breadcrumbs?: ScrubBreadcrumb[];
  tags?: Record<string, unknown>;
  contexts?: Record<string, unknown>;
  extra?: Record<string, unknown>;
  [key: string]: unknown;
}

const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const SECRET_PARAM_RE = /\b(access_token|token|apikey)=[^&\s;#"']+/gi;
// Outside recipe slugs are made from a cook's private recipe title.
const REEL_SLUG_RE = /\/recipes\/reel-(?!\[private\])[^/?#\s"']+/g;

/** Redacts emails and token values, and masks private recipe slugs, anywhere in a text. */
function redact(text: string): string {
  return text
    .replace(EMAIL_RE, "[email]")
    .replace(SECRET_PARAM_RE, "$1=[redacted]")
    .replace(REEL_SLUG_RE, "/recipes/reel-[private]");
}

/** Drops the query string and fragment from a URL or path, then redacts what is left. */
function cleanUrl(url: string): string {
  return redact(url.replace(/[?#][\s\S]*$/, ""));
}

const URL_KEYS = new Set(["url", "from", "to"]);
const URL_ISH = /^(?:\/|https?:\/\/)/i;

/**
 * Cleans every string in a context or extra value, at any depth: URL-ish strings like request.url,
 * everything else redacted. Other values are kept as they are.
 */
function scrubDeep(value: unknown): unknown {
  if (typeof value === "string") return URL_ISH.test(value) ? cleanUrl(value) : redact(value);
  if (Array.isArray(value)) return value.map(scrubDeep);
  if (value && typeof value === "object" && [Object.prototype, null].includes(Object.getPrototypeOf(value))) {
    return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, scrubDeep(inner)]));
  }
  return value;
}

export function scrubEvent<T extends ScrubEvent>(event: T): T | null {
  delete event.user;

  if (event.message !== undefined) event.message = redact(event.message);
  if (event.logentry?.message !== undefined) event.logentry.message = redact(event.logentry.message);
  for (const value of event.exception?.values ?? []) {
    if (value.value !== undefined) value.value = redact(value.value);
  }
  if (event.transaction !== undefined) event.transaction = cleanUrl(event.transaction);
  if (event.tags) {
    for (const [key, value] of Object.entries(event.tags)) {
      if (typeof value === "string") event.tags[key] = redact(value);
    }
  }

  // Next.js puts the request path in contexts.nextjs.request_path; code can put anything in extra.
  if (event.contexts) event.contexts = scrubDeep(event.contexts) as typeof event.contexts;
  if (event.extra) event.extra = scrubDeep(event.extra) as typeof event.extra;

  const request = event.request;
  if (request) {
    delete request.cookies;
    delete request.data;
    delete request.query_string;
    delete request.env;
    if (request.url !== undefined) request.url = cleanUrl(request.url);
    if (request.headers) {
      request.headers = Object.fromEntries(
        Object.entries(request.headers).filter(([name]) => name.toLowerCase() === "user-agent"),
      );
    }
  }

  if (event.breadcrumbs) {
    event.breadcrumbs = event.breadcrumbs.flatMap((crumb) => {
      const kept = scrubBreadcrumb(crumb);
      return kept ? [kept] : [];
    });
  }
  return event;
}

export function scrubBreadcrumb<T extends ScrubBreadcrumb>(breadcrumb: T): T | null {
  const category = breadcrumb.category ?? "";
  if (category === "console" || category === "ui" || category.startsWith("ui.")) return null;

  if (breadcrumb.message !== undefined) breadcrumb.message = redact(breadcrumb.message);
  if (breadcrumb.data) {
    for (const [key, value] of Object.entries(breadcrumb.data)) {
      if (typeof value !== "string") continue;
      breadcrumb.data[key] = URL_KEYS.has(key) ? cleanUrl(value) : redact(value);
    }
  }
  return breadcrumb;
}
