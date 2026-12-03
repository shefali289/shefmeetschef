/*
 * Test harness for public/sw.js. Runs the worker source in node:vm with fake `caches`, `fetch`,
 * `clients` and `self`, and lets a test dispatch install, activate, fetch and message events.
 *
 * The fake server tags every same-origin response body with how it was fetched:
 *   "COOKIE <METHOD> <url> #<n>"  the request carried cookies (credentials not "omit")
 *   "ANON <METHOD> <url> #<n>"    the request was made with credentials: "omit"
 * and appends " RSC" when the request had an RSC header or an _rsc query. Cached bodies are kept
 * as text, so a test can prove which fetch a cached copy came from.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import vm from "node:vm";

export const ORIGIN = "https://shefmeetschef.test";
export const SUPABASE = "https://abcdefghijklmnop.supabase.co";
export const PUBLIC_IMAGE = `${SUPABASE}/storage/v1/object/public/recipe-images/masala-chai/cover.jpg`;

const SW_PATH = resolve(__dirname, "../../public/sw.js");

export interface FetchCall {
  url: string;
  method: string;
  credentials: string;
  mode: string | undefined;
  cookie: boolean;
  rsc: boolean;
  by: "worker" | "browser";
}

export interface CachedEntry {
  cacheName: string;
  url: string;
  status: number;
  type: string;
  headers: Headers;
  body: string;
}

interface ServerReply {
  status?: number;
  body?: string;
  headers?: Record<string, string>;
}

type Listener = (event: unknown) => void;

/** A Response whose status, type, url and clone() behave like a browser's. */
function makeResponse(
  body: string,
  init: { status: number; headers: Headers; type: string; url: string },
): Response {
  const realStatus = init.status === 0 || init.status < 200 || init.status > 599 ? 200 : init.status;
  const res = new Response(init.status === 204 || init.status === 304 ? null : body, {
    status: realStatus,
    headers: init.headers,
  });
  Object.defineProperty(res, "status", { value: init.status });
  Object.defineProperty(res, "ok", { value: init.status >= 200 && init.status < 300 });
  Object.defineProperty(res, "type", { value: init.type });
  Object.defineProperty(res, "url", { value: init.url });
  Object.defineProperty(res, "clone", {
    value: () => {
      if (res.bodyUsed) throw new TypeError("Response body is already used");
      return makeResponse(body, { ...init, headers: new Headers(init.headers) });
    },
  });
  return res;
}

function absolute(input: RequestInfo | URL): string {
  if (typeof input === "string") return new URL(input, ORIGIN).href;
  if (input instanceof URL) return input.href;
  return new URL(input.url, ORIGIN).href;
}

class FakeCache {
  readonly entries = new Map<string, Omit<CachedEntry, "cacheName">>();

  constructor(
    readonly name: string,
    private readonly doFetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>,
  ) {}

  private keyOf(req: RequestInfo | URL, ignoreSearch = false): string {
    const u = new URL(absolute(req));
    u.hash = "";
    if (ignoreSearch) u.search = "";
    return u.href;
  }

  async match(req: RequestInfo | URL, opts: { ignoreSearch?: boolean } = {}): Promise<Response | undefined> {
    const wanted = this.keyOf(req, opts.ignoreSearch);
    for (const [key, e] of this.entries) {
      const k = opts.ignoreSearch ? this.keyOf(key, true) : key;
      if (k === wanted) {
        return makeResponse(e.body, { status: e.status, headers: new Headers(e.headers), type: e.type, url: e.url });
      }
    }
    return undefined;
  }

  async matchAll(req?: RequestInfo | URL, opts: { ignoreSearch?: boolean } = {}): Promise<Response[]> {
    const out: Response[] = [];
    for (const key of this.entries.keys()) {
      if (req === undefined || this.keyOf(key, opts.ignoreSearch) === this.keyOf(req, opts.ignoreSearch)) {
        const r = await this.match(key);
        if (r) out.push(r);
      }
    }
    return out;
  }

  async put(req: RequestInfo | URL, res: Response): Promise<void> {
    if (typeof req !== "string" && !(req instanceof URL) && req.method !== "GET") {
      throw new TypeError("Cache.put: only GET requests can be cached");
    }
    if (res.status === 206) throw new TypeError("Cache.put: partial responses cannot be cached");
    if (res.bodyUsed) throw new TypeError("Cache.put: response body is already used");
    const body = await res.text(); // consumes the body, like the real Cache API
    const key = this.keyOf(req);
    // Like the spec: a put removes the old entry and appends the new one (it moves to the end).
    this.entries.delete(key);
    this.entries.set(key, { url: key, status: res.status, type: res.type, headers: new Headers(res.headers), body });
  }

  async add(req: RequestInfo | URL): Promise<void> {
    await this.addAll([req]);
  }

  /** Like the real addAll: fetches each with default credentials, so same-origin cookies are sent. */
  async addAll(reqs: (RequestInfo | URL)[]): Promise<void> {
    const responses = await Promise.all(
      reqs.map(async (r) => {
        const request = typeof r === "string" || r instanceof URL ? new Request(absolute(r)) : r;
        const res = await this.doFetch(request);
        if (!res.ok) throw new TypeError(`Cache.addAll: bad status ${res.status}`);
        return [request, res] as const;
      }),
    );
    for (const [request, res] of responses) await this.put(request, res);
  }

  async delete(req: RequestInfo | URL, opts: { ignoreSearch?: boolean } = {}): Promise<boolean> {
    let removed = false;
    const wanted = this.keyOf(req, opts.ignoreSearch);
    for (const key of [...this.entries.keys()]) {
      if (this.keyOf(key, opts.ignoreSearch) === wanted) {
        this.entries.delete(key);
        removed = true;
      }
    }
    return removed;
  }

  async keys(): Promise<Request[]> {
    return [...this.entries.keys()].map((k) => new Request(k));
  }
}

class FakeCacheStorage {
  readonly map = new Map<string, FakeCache>();

  constructor(private readonly doFetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>) {}

  async open(name: string): Promise<FakeCache> {
    let c = this.map.get(name);
    if (!c) {
      c = new FakeCache(name, this.doFetch);
      this.map.set(name, c);
    }
    return c;
  }

  async has(name: string): Promise<boolean> {
    return this.map.has(name);
  }

  async delete(name: string): Promise<boolean> {
    return this.map.delete(name);
  }

  async keys(): Promise<string[]> {
    return [...this.map.keys()];
  }

  async match(req: RequestInfo | URL, opts: { ignoreSearch?: boolean; cacheName?: string } = {}) {
    for (const [name, cache] of this.map) {
      if (opts.cacheName && opts.cacheName !== name) continue;
      const r = await cache.match(req, opts);
      if (r) return r;
    }
    return undefined;
  }
}

export interface WorkerOptions {
  /** Caches that exist before this worker version installs (e.g. left by an older version). */
  seedCaches?: Record<string, Record<string, string>>;
}

export interface FetchResult {
  /** The response the page receives, or null when the request failed (network error). */
  response: Response | null;
  /** True when the worker called respondWith. */
  handled: boolean;
}

export function loadWorker(options: WorkerOptions = {}) {
  const listeners = new Map<string, Listener[]>();
  const fetchLog: FetchCall[] = [];
  const replies = new Map<string, ServerReply>();
  const counter = new Map<string, number>();
  const state = { online: true };
  let currentCaller: FetchCall["by"] = "worker";

  async function fakeFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    const req = input instanceof Request ? input : null;
    const url = absolute(input);
    const u = new URL(url);
    const method = String(init?.method ?? req?.method ?? "GET").toUpperCase();
    const credentials = String(init?.credentials ?? req?.credentials ?? "same-origin");
    const mode = (init?.mode ?? req?.mode) as string | undefined;
    const headers = new Headers(init?.headers ?? req?.headers ?? undefined);
    const sameOrigin = u.origin === ORIGIN;
    const cookie = sameOrigin && credentials !== "omit";
    const rsc = headers.has("rsc") || u.searchParams.has("_rsc");
    fetchLog.push({ url, method, credentials, mode, cookie, rsc, by: currentCaller });

    if (!state.online) throw new TypeError("Failed to fetch");

    const n = (counter.get(url) ?? 0) + 1;
    counter.set(url, n);
    const reply = replies.get(u.pathname) ?? replies.get(url) ?? {};
    const status = reply.status ?? 200;
    const body = reply.body ?? `${cookie ? "COOKIE" : "ANON"} ${method} ${url} #${n}${rsc ? " RSC" : ""}`;
    const h = new Headers(reply.headers);
    if (!h.has("content-type")) {
      if (rsc) h.set("content-type", "text/x-component");
      else if (u.pathname.endsWith(".js")) h.set("content-type", "application/javascript");
      else if (u.pathname.endsWith(".woff2")) h.set("content-type", "font/woff2");
      else if (u.pathname.endsWith(".css")) h.set("content-type", "text/css");
      else if (u.pathname.endsWith(".jpg")) h.set("content-type", "image/jpeg");
      else if (u.pathname.startsWith("/icons/")) h.set("content-type", "image/png");
      else if (u.pathname === "/manifest.webmanifest") h.set("content-type", "application/manifest+json");
      else if (u.pathname.startsWith("/api/")) h.set("content-type", "application/json");
      else h.set("content-type", "text/html; charset=utf-8");
    }
    let type = "basic";
    let finalStatus = status;
    if (!sameOrigin) {
      if (mode === "no-cors") {
        type = "opaque";
        finalStatus = 0;
      } else {
        type = "cors";
      }
    }
    return makeResponse(body, { status: finalStatus, headers: h, type, url });
  }

  const cacheStorage = new FakeCacheStorage(fakeFetch);
  for (const [name, entries] of Object.entries(options.seedCaches ?? {})) {
    const c = new FakeCache(name, fakeFetch);
    for (const [url, body] of Object.entries(entries)) {
      const key = new URL(url, ORIGIN).href;
      c.entries.set(key, { url: key, status: 200, type: "basic", headers: new Headers({ "content-type": "text/html" }), body });
    }
    cacheStorage.map.set(name, c);
  }

  const clientsApi = {
    claim: async () => undefined,
    matchAll: async () => [],
    get: async () => undefined,
    openWindow: async () => null,
  };

  const sandbox: Record<string, unknown> = {
    addEventListener: (type: string, fn: Listener) => {
      listeners.set(type, [...(listeners.get(type) ?? []), fn]);
    },
    removeEventListener: (type: string, fn: Listener) => {
      listeners.set(type, (listeners.get(type) ?? []).filter((l) => l !== fn));
    },
    skipWaiting: async () => undefined,
    clients: clientsApi,
    registration: { scope: `${ORIGIN}/`, unregister: async () => true },
    location: new URL(`${ORIGIN}/sw.js`),
    origin: ORIGIN,
    caches: cacheStorage,
    fetch: (input: RequestInfo | URL, init?: RequestInit) => fakeFetch(input, init),
    Request,
    Response,
    Headers,
    URL,
    URLSearchParams,
    TypeError,
    console,
    setTimeout,
    clearTimeout,
    queueMicrotask,
    structuredClone,
    TextEncoder,
    TextDecoder,
  };
  sandbox.self = sandbox;
  const context = vm.createContext(sandbox);
  vm.runInContext(readFileSync(SW_PATH, "utf8"), context, { filename: "public/sw.js" });

  async function settle(pending: Promise<unknown>[]) {
    // Wait for every waitUntil promise, including ones added while waiting, then a few macrotasks
    // for any fire-and-forget work.
    let seen = 0;
    while (seen < pending.length) {
      const batch = pending.slice(seen);
      seen = pending.length;
      await Promise.allSettled(batch);
    }
    for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
    if (pending.length > seen) await settle(pending);
  }

  function dispatch(type: string, event: Record<string, unknown>) {
    for (const fn of listeners.get(type) ?? []) fn(event);
    const prop = (context as Record<string, unknown>)[`on${type}`];
    if (typeof prop === "function") (prop as Listener)(event);
  }

  async function lifecycle(type: "install" | "activate") {
    const pending: Promise<unknown>[] = [];
    dispatch(type, { type, waitUntil: (p: Promise<unknown>) => pending.push(Promise.resolve(p)) });
    await settle(pending);
    const failed = (await Promise.allSettled(pending)).find((r) => r.status === "rejected");
    if (failed) throw (failed as PromiseRejectedResult).reason;
  }

  async function fetchEvent(request: Request): Promise<FetchResult> {
    const pending: Promise<unknown>[] = [];
    let responded: Promise<Response> | null = null;
    currentCaller = "worker";
    dispatch("fetch", {
      type: "fetch",
      request,
      clientId: "client-1",
      resultingClientId: "client-2",
      preloadResponse: Promise.resolve(undefined),
      respondWith: (p: Response | Promise<Response>) => {
        responded = Promise.resolve(p);
      },
      waitUntil: (p: Promise<unknown>) => pending.push(Promise.resolve(p)),
    });
    let response: Response | null;
    if (responded) {
      response = await (responded as Promise<Response>).then(
        (r) => r ?? null,
        () => null,
      );
    } else {
      // Not handled: the browser goes to the network itself.
      currentCaller = "browser";
      response = await fakeFetch(request).catch(() => null);
      currentCaller = "worker";
    }
    await settle(pending);
    return { response, handled: responded !== null };
  }

  async function message(data: unknown) {
    const pending: Promise<unknown>[] = [];
    dispatch("message", {
      type: "message",
      data,
      origin: ORIGIN,
      ports: [],
      source: { id: "client-1", url: `${ORIGIN}/cookbook`, type: "window", postMessage: () => undefined },
      waitUntil: (p: Promise<unknown>) => pending.push(Promise.resolve(p)),
    });
    await settle(pending);
  }

  async function entries(): Promise<CachedEntry[]> {
    const out: CachedEntry[] = [];
    for (const [cacheName, cache] of cacheStorage.map) {
      for (const e of cache.entries.values()) out.push({ cacheName, ...e });
    }
    return out;
  }

  async function cachedPaths(): Promise<string[]> {
    return (await entries()).map((e) => {
      const u = new URL(e.url);
      return u.origin === ORIGIN ? `${u.pathname}${u.search}` : u.href;
    });
  }

  /** The cached copy for a same-origin path (exact path, any query), or undefined. */
  async function cachedFor(path: string): Promise<CachedEntry | undefined> {
    return (await entries()).find((e) => {
      const u = new URL(e.url);
      return u.origin === ORIGIN && u.pathname === path;
    });
  }

  return {
    install: () => lifecycle("install"),
    activate: () => lifecycle("activate"),
    /** Install then activate, then forget the precache fetches. */
    async start() {
      await lifecycle("install");
      await lifecycle("activate");
      fetchLog.length = 0;
    },
    fetchEvent,
    message,
    entries,
    cachedPaths,
    cachedFor,
    cacheNames: () => cacheStorage.keys(),
    fetchLog,
    reply: (pathOrUrl: string, r: ServerReply) => replies.set(pathOrUrl, r),
    setOnline: (on: boolean) => {
      state.online = on;
    },
    clients: clientsApi,
  };
}

export type Worker = ReturnType<typeof loadWorker>;

/** A top-level page navigation, as the browser sends it (cookies included). */
export function navigation(path: string, init: { method?: string; headers?: Record<string, string> } = {}) {
  const req = new Request(new URL(path, ORIGIN).href, {
    method: init.method ?? "GET",
    headers: init.headers,
    credentials: "include",
    body: init.method && init.method !== "GET" && init.method !== "HEAD" ? "x=1" : undefined,
  });
  Object.defineProperty(req, "mode", { value: "navigate" });
  Object.defineProperty(req, "destination", { value: "document" });
  return req;
}

/** A subresource or fetch() request from the page. */
export function subresource(
  url: string,
  init: { method?: string; headers?: Record<string, string>; mode?: RequestMode; destination?: string } = {},
) {
  const abs = new URL(url, ORIGIN).href;
  const sameOrigin = new URL(abs).origin === ORIGIN;
  const req = new Request(abs, {
    method: init.method ?? "GET",
    headers: init.headers,
    mode: init.mode ?? (sameOrigin ? "same-origin" : "cors"),
    credentials: sameOrigin ? "same-origin" : "include",
    body: init.method && init.method !== "GET" && init.method !== "HEAD" ? "x=1" : undefined,
  });
  Object.defineProperty(req, "destination", { value: init.destination ?? "" });
  return req;
}
