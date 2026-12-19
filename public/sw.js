/*
 * Service worker for the offline till.
 *
 * - App code and icons (/_next/static, logos): cache-first; their URLs change on every build.
 * - The /checkout page: network-first, and the last good copy is kept so the till still opens
 *   with no internet (or while the server shows its maintenance page).
 * - Every other page: network only; with no internet it shows a short "only billing works" page.
 * - API calls are never cached, except the logo the bill prints.
 */
const VERSION = 'v1';
const STATIC_CACHE = `pos-static-${VERSION}`;
const PAGE_CACHE = `pos-pages-${VERSION}`;
const TILL_PATH = '/checkout';

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keep = new Set([STATIC_CACHE, PAGE_CACHE]);
      for (const key of await caches.keys()) {
        if (key.startsWith('pos-') && !keep.has(key)) await caches.delete(key);
      }
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('message', (event) => {
  // Signing out: forget the cached till page (it was rendered for that person)
  if (event.data && event.data.type === 'clear-pages') {
    event.waitUntil(caches.delete(PAGE_CACHE));
  }
  // First visit: keep what the page loaded before this worker took over, and the till page itself
  if (event.data && event.data.type === 'warm') {
    event.waitUntil(warm(event.data.urls || [], event.data.page));
  }
});

async function warm(urls, pagePath) {
  const statics = await caches.open(STATIC_CACHE);
  await Promise.all(
    urls
      .filter((u) => typeof u === 'string' && isStatic(new URL(u)))
      .map(async (u) => {
        if (await statics.match(u)) return;
        try {
          const res = await fetch(u);
          if (res.ok) await statics.put(u, res);
        } catch {
          // offline: next time
        }
      }),
  );
  if (pagePath === TILL_PATH) {
    try {
      const res = await fetch(TILL_PATH, { credentials: 'same-origin' });
      if (res.ok && !res.redirected) {
        await (await caches.open(PAGE_CACHE)).put(TILL_PATH, res.clone());
        await cacheAssetsOf(res);
      }
    } catch {
      // offline: next time
    }
  }
}

/** Caches the app code a page's HTML points at, so the till page can start with no internet. */
async function cacheAssetsOf(res) {
  const html = await res.text();
  // Script/style tags use /_next/static/...; the page data lists chunks as static/chunks/...
  const found = new Set(
    (html.match(/(?:\/_next\/)?static\/(?:chunks|css|media)\/[^"'\s)\\]+/g) || []).map((p) =>
      p.startsWith('/_next/') ? p : `/_next/${p}`,
    ),
  );
  const statics = await caches.open(STATIC_CACHE);
  await Promise.all(
    [...found].map(async (path) => {
      if (await statics.match(path)) return;
      try {
        const r = await fetch(path);
        if (r.ok) await statics.put(path, r);
      } catch {
        // next time
      }
    }),
  );
}

const isStatic = (url) =>
  url.pathname.startsWith('/_next/static/') ||
  /^\/(icon-192\.png|logo\.png|logo-emblem\.png|logo-invoice\.png|favicon\.ico)$/.test(url.pathname) ||
  url.pathname.startsWith('/icon.png');

async function cacheFirst(request) {
  const cache = await caches.open(STATIC_CACHE);
  const hit = await cache.match(request);
  if (hit) return hit;
  const res = await fetch(request);
  if (res.ok) cache.put(request, res.clone());
  return res;
}

async function networkFirst(request, cacheKey) {
  const cache = await caches.open(STATIC_CACHE);
  try {
    const res = await fetch(request);
    if (res.ok) cache.put(cacheKey, res.clone());
    return res;
  } catch (err) {
    const hit = await cache.match(cacheKey);
    if (hit) return hit;
    throw err;
  }
}

const OFFLINE_PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>No internet</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;font-family:system-ui,-apple-system,Segoe UI,sans-serif;background:#f8fafc;color:#0f172a;padding:24px}.c{max-width:28rem;background:#fff;border:1px solid #e2e8f0;border-radius:16px;padding:32px;text-align:center}h1{font-size:1.35rem;margin:0 0 8px}p{color:#475569;line-height:1.55}a{display:inline-block;margin-top:12px;background:#0f172a;color:#fff;padding:10px 18px;border-radius:10px;text-decoration:none;font-weight:600}@media(prefers-color-scheme:dark){body{background:#020617;color:#f1f5f9}.c{background:#0f172a;border-color:#1e293b}p{color:#94a3b8}a{background:#f1f5f9;color:#0f172a}}</style></head><body><main class="c"><h1>No internet</h1><p>Only billing works offline. Bills you make are saved on this computer and sync by themselves when the internet is back.</p><a href="${TILL_PATH}">Open the till</a></main></body></html>`;

async function page(event, request, url) {
  const isTill = url.pathname === TILL_PATH;
  const cache = await caches.open(PAGE_CACHE);
  try {
    const res = await fetch(request);
    if (isTill) {
      if (res.ok && !res.redirected) {
        const copy = res.clone();
        event.waitUntil(cache.put(TILL_PATH, copy.clone()).then(() => cacheAssetsOf(copy)));
        return res;
      }
      // Maintenance page or a server error: the till's own copy keeps the counter going
      if (res.status >= 500) {
        const hit = await cache.match(TILL_PATH);
        if (hit) return hit;
      }
    }
    return res;
  } catch {
    if (isTill) {
      const hit = await cache.match(TILL_PATH);
      if (hit) return hit;
    }
    return new Response(OFFLINE_PAGE, { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (request.mode === 'navigate') {
    event.respondWith(page(event, request, url));
    return;
  }
  if (isStatic(url)) {
    event.respondWith(cacheFirst(request));
    return;
  }
  if (url.pathname === '/api/logo') {
    event.respondWith(networkFirst(request, url.pathname + url.search));
  }
  // Everything else (API calls, page data): straight to the network
});
