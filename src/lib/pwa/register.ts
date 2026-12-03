// Browser-only helpers for the service worker in public/sw.js.

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** A Shef recipe slug. Outside recipes ("reel-*") are private and never kept offline. */
function isShefSlug(slug: unknown): slug is string {
  return typeof slug === "string" && SLUG_RE.test(slug) && !slug.startsWith("reel-");
}

function container(): ServiceWorkerContainer | null {
  return typeof navigator !== "undefined" && "serviceWorker" in navigator ? navigator.serviceWorker : null;
}

/** The worker that controls this page, or the active one (first visit, before it takes control). */
async function activeWorker(): Promise<ServiceWorker | null> {
  const sw = container();
  if (!sw) return null;
  if (sw.controller) return sw.controller;
  const registration = await sw.getRegistration();
  return registration?.active ?? null;
}

async function post(message: { type: string; slug?: string }): Promise<void> {
  try {
    (await activeWorker())?.postMessage(message);
  } catch {
    // Offline support is a bonus; never break the page for it.
  }
}

/** Registers /sw.js in production when the browser supports service workers. Never throws. */
export async function registerServiceWorker(): Promise<void> {
  if (process.env.NODE_ENV !== "production") return;
  const sw = container();
  if (!sw) return;
  try {
    await sw.register("/sw.js", { scope: "/" });
  } catch {
    // Private mode or a blocked worker: the site still works online.
  }
}

/** Asks the service worker to keep a Shef recipe page offline. */
export async function keepOffline(slug: string): Promise<void> {
  if (!isShefSlug(slug)) return;
  await post({ type: "cache-recipe", slug });
}

/**
 * Empties every offline cache (service worker message plus the page's own CacheStorage). This is the
 * real clearing on sign-out and account deletion: Clear-Site-Data "cache" only covers the HTTP cache.
 */
export async function clearOfflineCache(): Promise<void> {
  await post({ type: "clear-private" });
  try {
    const storage = (globalThis as { caches?: CacheStorage }).caches;
    if (!storage) return;
    const names = await storage.keys();
    await Promise.all(names.map((name) => storage.delete(name)));
  } catch {
    // CacheStorage unavailable (old browser or private mode): nothing to clear here.
  }
}
