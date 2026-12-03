import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { waitFor } from "@testing-library/react";
import { clearOfflineCache, keepOffline, registerServiceWorker } from "./register";

/*
 * Contract: src/lib/pwa/register.ts (browser only).
 * - registerServiceWorker(): when process.env.NODE_ENV is "production" and navigator.serviceWorker
 *   exists, calls navigator.serviceWorker.register("/sw.js", ...) (scope "/" if given). Otherwise it
 *   does nothing. It never throws, even when register rejects.
 * - keepOffline(slug): posts { type: "cache-recipe", slug } to the service worker (the controller, or
 *   the active worker of navigator.serviceWorker.ready) for a valid Shef slug (SLUG_RE, not reel-*).
 *   Anything else posts nothing. Never throws, and does nothing without service worker support.
 * - clearOfflineCache(): posts { type: "clear-private" } and also deletes every CacheStorage cache
 *   from the page (window.caches), so it works even before the worker answers. Never throws.
 */

type Posted = unknown[];

function installFakeServiceWorker() {
  const posted: Posted = [];
  const controller = { postMessage: vi.fn((m: unknown) => posted.push(m)) };
  const active = { postMessage: vi.fn((m: unknown) => posted.push(m)) };
  const sw = {
    controller,
    ready: Promise.resolve({ active }),
    register: vi.fn(async () => ({ active, scope: "http://localhost:3000/" })),
    getRegistration: vi.fn(async () => ({ active })),
  };
  Object.defineProperty(navigator, "serviceWorker", { value: sw, configurable: true });
  return { sw, posted };
}

function removeServiceWorker() {
  // jsdom has no service worker support; make sure no fake is left behind.
  if ("serviceWorker" in navigator) delete (navigator as unknown as Record<string, unknown>).serviceWorker;
}

function installFakeCaches(names: string[]) {
  const store = new Set(names);
  const fake = {
    keys: vi.fn(async () => [...store]),
    delete: vi.fn(async (n: string) => store.delete(n)),
    open: vi.fn(),
    match: vi.fn(),
    has: vi.fn(async (n: string) => store.has(n)),
  };
  Object.defineProperty(globalThis, "caches", { value: fake, configurable: true, writable: true });
  return { fake, store };
}

beforeEach(() => {
  removeServiceWorker();
});

afterEach(() => {
  vi.unstubAllEnvs();
  removeServiceWorker();
  delete (globalThis as Record<string, unknown>).caches;
});

describe("pwa register", () => {
  it("registers /sw.js only in production when serviceWorker is supported", async () => {
    // Production + supported: registers.
    vi.stubEnv("NODE_ENV", "production");
    const { sw } = installFakeServiceWorker();
    await registerServiceWorker();
    await waitFor(() => expect(sw.register).toHaveBeenCalledTimes(1));
    expect((sw.register.mock.calls[0] as unknown[])[0]).toBe("/sw.js");
    const opts = (sw.register.mock.calls[0] as unknown[])[1] as { scope?: string } | undefined;
    if (opts?.scope !== undefined) expect(opts.scope).toBe("/");

    // A failed registration never throws.
    sw.register.mockRejectedValueOnce(new Error("SecurityError"));
    await expect(registerServiceWorker()).resolves.not.toThrow();

    // Development: never registers (a stale worker would fight hot reload).
    vi.stubEnv("NODE_ENV", "development");
    const dev = installFakeServiceWorker();
    await registerServiceWorker();
    await new Promise((r) => setTimeout(r, 20));
    expect(dev.sw.register).not.toHaveBeenCalled();

    // Production without support: does nothing and does not throw.
    vi.stubEnv("NODE_ENV", "production");
    removeServiceWorker();
    await expect(registerServiceWorker()).resolves.not.toThrow();
  });

  it("keepOffline posts cache-recipe for the slug", async () => {
    const { posted } = installFakeServiceWorker();
    await keepOffline("masala-chai");
    await waitFor(() => expect(posted).toContainEqual({ type: "cache-recipe", slug: "masala-chai" }));
    expect(posted.filter((m) => JSON.stringify(m) === JSON.stringify({ type: "cache-recipe", slug: "masala-chai" }))).toHaveLength(1);

    // Outside recipes and anything that is not a Shef slug are never sent.
    posted.length = 0;
    for (const bad of ["reel-my-curry-abc123", "../settings", "masala-chai/remix", "Masala-Chai", "", "a b", "/admin"]) {
      await keepOffline(bad);
    }
    await new Promise((r) => setTimeout(r, 20));
    expect(posted).toEqual([]);

    // Without service worker support it quietly does nothing.
    removeServiceWorker();
    await expect(keepOffline("masala-chai")).resolves.not.toThrow();
  });

  it("clearOfflineCache posts clear-private and deletes caches from the page too", async () => {
    const { posted } = installFakeServiceWorker();
    const { fake, store } = installFakeCaches(["smc-pages-v1", "smc-static-v1", "smc-shell-v1"]);
    await clearOfflineCache();
    await waitFor(() => expect(posted).toContainEqual({ type: "clear-private" }));
    await waitFor(() => expect(store.size).toBe(0));
    expect(fake.delete).toHaveBeenCalledWith("smc-pages-v1");
    expect(fake.delete).toHaveBeenCalledWith("smc-static-v1");
    expect(fake.delete).toHaveBeenCalledWith("smc-shell-v1");

    // No worker yet (first visit, or unsupported): the page still clears its caches.
    removeServiceWorker();
    const second = installFakeCaches(["smc-pages-v1"]);
    await expect(clearOfflineCache()).resolves.not.toThrow();
    await waitFor(() => expect(second.store.size).toBe(0));

    // No CacheStorage at all (old browser): never throws.
    delete (globalThis as Record<string, unknown>).caches;
    await expect(clearOfflineCache()).resolves.not.toThrow();
  });
});
