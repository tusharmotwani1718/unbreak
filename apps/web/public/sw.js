// Unbreak service worker: the offline app shell (step 4).
//
// A service worker is a script the browser runs in front of every request this
// site makes, even when the page is reloaded with no network. It decides, per
// request, whether to go to the network or answer from Cache Storage:
//
//   page loads (HTML)      depends on the network mode the page reports (step 6):
//                            normal / cautious / recovery: network first; if it
//                              fails or is slower than NAV_TIMEOUT_MS, the saved copy
//                            constrained: the saved copy at once, refreshed in the background
//                            offline: the saved copy only, without trying the network
//   /_next/static/*        cache first: file names contain a content hash, so
//                          a saved copy can never be out of date
//   /api/* (sync, ping)    never touched: a cached ping measures nothing and a
//                          cached sync reply would be a lie
//   everything else        never touched (server actions, client-side
//                          navigation data, router.refresh)
//
// Answers don't live here: they're in IndexedDB (step 3). This only makes sure
// the page itself can start without a network.

const VERSION = "v1";
const STATIC_CACHE = `unbreak-static-${VERSION}`;
const PAGE_CACHE = `unbreak-pages-${VERSION}`;

// Wait this long for a fresh page before falling back to the saved one.
// Bad networks are usually slow before they're dead.
const NAV_TIMEOUT_MS = 4000;

// Pages a student may need to reload offline.
const OFFLINE_PAGES = [/^\/exam\/[^/]+\/?$/, /^\/lobby\/[^/]+\/?$/, /^\/student\/?$/];

// The network mode the page last reported. Trusted only while fresh: the page
// re-reports with every ping snapshot (at most ~18 s apart), so an old report
// (tab closed, worker restarted) never pins later visits to "offline".
const MODE_FRESH_MS = 30_000;
let reportedMode = { mode: "normal", at: 0 };
const currentMode = () => (Date.now() - reportedMode.at < MODE_FRESH_MS ? reportedMode.mode : "normal");

const isOfflinePage = (pathname) => OFFLINE_PAGES.some((re) => re.test(pathname));
const isStatic = (url) => url.pathname.startsWith("/_next/static/") || url.pathname === "/favicon.ico";
// Pages are saved under their path alone, so ?query variations share one copy.
const pageKey = (url) => url.origin + url.pathname;

// ---------------------------------------------------------------------------
// Lifecycle
// ---------------------------------------------------------------------------

self.addEventListener("install", () => {
  // Take over as soon as installed, instead of waiting for every tab to close.
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keep = [STATIC_CACHE, PAGE_CACHE];
      for (const name of await caches.keys()) {
        if (name.startsWith("unbreak-") && !keep.includes(name)) await caches.delete(name);
      }
      // Control pages that are already open (the very first visit), too.
      await self.clients.claim();
    })(),
  );
});

// ---------------------------------------------------------------------------
// Requests
// ---------------------------------------------------------------------------

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/")) return;

  if (request.mode === "navigate") {
    const mode = currentMode();
    if (mode === "offline" && isOfflinePage(url.pathname)) {
      // Device only: trying the network would just hang until it fails.
      event.respondWith(savedPage(url).then((saved) => saved ?? fetchPage(request, url).catch(() => offlinePage())));
      return;
    }
    const network = fetchPage(request, url);
    // Keep the worker alive until the fresh copy is saved, even if the saved
    // copy was already handed to the page.
    event.waitUntil(network.catch(() => {}));
    event.respondWith(mode === "constrained" ? deviceFirst(url, network) : respondToPage(url, network));
    return;
  }

  if (isStatic(url)) event.respondWith(cacheFirst(request));
});

/** Fetch a page from the network, saving a good copy of the ones we keep. */
async function fetchPage(request, url) {
  const response = await fetch(request);
  // Not redirects (e.g. to /login when signed out) and not errors.
  if (isOfflinePage(url.pathname) && response.ok && !response.redirected) {
    const cache = await caches.open(PAGE_CACHE);
    await cache.put(pageKey(url), response.clone());
  }
  return response;
}

async function savedPage(url) {
  if (!isOfflinePage(url.pathname)) return undefined;
  return (await caches.open(PAGE_CACHE)).match(pageKey(url));
}

/** Constrained: the saved copy right away; the network request still refreshes it for next time. */
async function deviceFirst(url, network) {
  return (await savedPage(url)) ?? network.catch(() => offlinePage());
}

async function respondToPage(url, network) {
  const saved = await savedPage(url);

  if (!saved) {
    // Nothing to fall back to: wait for the network however long it takes.
    return network.catch(() => offlinePage());
  }

  try {
    const response = await Promise.race([network, timeout(NAV_TIMEOUT_MS)]);
    // The server answered but is broken (e.g. 502 from a proxy): the saved copy is better.
    return response.status >= 500 ? saved : response;
  } catch {
    return saved;
  }
}

async function cacheFirst(request) {
  const cache = await caches.open(STATIC_CACHE);
  const saved = await cache.match(request);
  if (saved) return saved;
  const response = await fetch(request);
  if (response.ok) await cache.put(request, response.clone());
  return response;
}

function timeout(ms) {
  return new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), ms));
}

function offlinePage() {
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Offline · Unbreak</title>
<style>
  body{font-family:system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;margin:0;color:#333;background:#fafafa}
  main{max-width:24rem;padding:1.5rem;text-align:center}
  button{margin-top:1rem;padding:.5rem 1rem;border-radius:.5rem;border:1px solid #ccc;background:#fff;cursor:pointer}
</style></head>
<body><main>
  <h1 style="font-size:1.25rem">You're offline</h1>
  <p>This page wasn't saved on this device yet, so it can't open without a connection.
     An exam you've already opened here will still load.</p>
  <button onclick="location.reload()">Try again</button>
</main></body></html>`;
  return new Response(html, { status: 503, headers: { "Content-Type": "text/html; charset=utf-8" } });
}

// ---------------------------------------------------------------------------
// Messages from the page
// ---------------------------------------------------------------------------

self.addEventListener("message", (event) => {
  const message = event.data;
  if (message?.type === "WARM") event.waitUntil(warm(message.page, message.assets ?? []));
  if (message?.type === "CLEAR_PAGES") event.waitUntil(caches.delete(PAGE_CACHE));
  if (message?.type === "MODE") reportedMode = { mode: message.mode, at: Date.now() };
});

/**
 * Save a page and its files ahead of time. Needed because Next.js usually
 * reaches a page by client-side navigation (fetching data, not HTML): the
 * browser never loads that page's HTML, so fetchPage never sees it. The page
 * reports where it is and which /_next/static files it loaded.
 */
async function warm(pagePath, assets) {
  const files = new Set(
    assets.filter((u) => {
      try {
        const url = new URL(u);
        return url.origin === self.location.origin && isStatic(url);
      } catch {
        return false;
      }
    }),
  );

  try {
    const url = new URL(pagePath, self.location.origin);
    if (isOfflinePage(url.pathname)) {
      const pages = await caches.open(PAGE_CACHE);
      if (!(await pages.match(pageKey(url)))) {
        const response = await fetch(pageKey(url), { credentials: "same-origin" });
        if (response.ok && !response.redirected) {
          // Also save every script, stylesheet and font the HTML points at.
          // (Inside inline JSON the quotes are escaped, hence the backslash stop.)
          const html = await response.clone().text();
          for (const match of html.matchAll(/\/_next\/static\/[^"'\s\\)]+/g)) files.add(self.location.origin + match[0]);
          await pages.put(pageKey(url), response);
        }
      }
    }

    const statics = await caches.open(STATIC_CACHE);
    await Promise.all(
      [...files].map(async (file) => {
        if (await statics.match(file)) return;
        const response = await fetch(file);
        if (response.ok) await statics.put(file, response);
      }),
    );
  } catch {
    // Offline or a failed fetch: nothing to save now; the next visit tries again.
  }
}
