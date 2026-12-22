// Keeps the site working without a connection (a record shop basement, say).
// The deploy fills in VERSION and FILES (scripts/stamp.mjs), so every release
// gets a fresh worker. Only this site's own files are handled here; previews,
// Discogs and GitHub always go to the network.
const VERSION = 'dev';
const FILES = [];
const APP = `rc-app-${VERSION}`;
const IMG = 'rc-img-1';
const MAX_IMAGES = 1200;

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const c = await caches.open(APP);
    await c.addAll(FILES.map((u) => new Request(u, { cache: 'reload' })));
    self.skipWaiting();
  })());
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    // Keep the version before this one too: a tab still open on it may need its files.
    const old = (await caches.keys()).filter((k) => k.startsWith('rc-app-') && k !== APP);
    await Promise.all(old.slice(0, -1).map((k) => caches.delete(k)));
    await self.clients.claim();
    keepSmallCovers();
  })());
});

/** Small covers for every record, so lists have pictures offline. Best effort. */
async function keepSmallCovers() {
  try {
    const csv = await (await caches.match('/_data/collection.csv')).text();
    const c = await caches.open(IMG);
    const arts = [...new Set(csv.match(/\/assets\/img\/[^,"\n]+?\.(?:jpe?g|png|webp)/gi) || [])];
    for (const art of arts) {
      const u = encodeURI(`/assets/thumbs/sm/${art.split('/').pop().replace(/\.[a-z]+$/i, '')}.webp`);
      if (!(await c.match(u))) await c.add(u).catch(() => {});
    }
  } catch { /* they'll be kept as they're seen */ }
}

const withTimeout = (p, ms) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error('slow')), ms))]);

/** Newest from the network, or the kept copy when that fails or takes too long. */
async function networkFirst(req, key, ms) {
  const c = await caches.open(APP);
  const net = fetch(req).then((r) => { if (r.ok) c.put(key, r.clone()); return r; });
  const kept = (await c.match(key)) || (await caches.match(key));
  if (!kept) return net;
  try { const r = await withTimeout(net, ms); return r.ok ? r : kept; } catch { net.catch(() => {}); return kept; }
}

self.addEventListener('fetch', (e) => {
  const { request: req } = e;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin || req.headers.has('range')) return;
  if (url.searchParams.has('live')) return; // "is my change live yet?" must ask the server
  if (req.mode === 'navigate') {
    if (url.pathname === '/' || url.pathname === '/index.html') e.respondWith(networkFirst(req, '/', 4000));
    return;
  }
  if (/^\/(data|_data)\//.test(url.pathname)) { e.respondWith(networkFirst(req, url.pathname, 5000)); return; }
  if (/^\/assets\/(thumbs|covers|img)\//.test(url.pathname)) {
    // Show the kept cover at once and refresh it behind the scenes.
    e.respondWith((async () => {
      const c = await caches.open(IMG);
      const kept = await c.match(req);
      const net = fetch(req).then((r) => { if (r.ok) c.put(req, r.clone()).then(() => trim(c)).catch(() => {}); return r; });
      if (kept) { e.waitUntil(net.catch(() => {})); return kept; }
      return net;
    })());
    return;
  }
  if (/^\/assets\//.test(url.pathname) || url.pathname === '/manifest.webmanifest') {
    // Versioned files never change; the big scanner files are kept once they've been used.
    e.respondWith((async () => {
      const kept = await caches.match(req);
      if (kept) return kept;
      const r = await fetch(req);
      if (r.ok) { const copy = r.clone(); e.waitUntil(caches.open(APP).then((c) => c.put(req, copy)).catch(() => {})); }
      return r;
    })());
  }
});

let trimming = false;
async function trim(c) {
  if (trimming) return;
  trimming = true;
  const keys = await c.keys();
  for (const k of keys.slice(0, Math.max(0, keys.length - MAX_IMAGES))) await c.delete(k);
  trimming = false;
}
