// VERSION and SHELL are filled in by build.py.
const VERSION = 'c817a1bbcc', SHELL = ["./", "style.css", "app.js", "local.js", "thumbs.js", "season.js", "extra.js", "treks.js", "seed.json", "credits.json", "manifest.webmanifest", "lib/font.css", "lib/leaflet.css", "lib/leaflet.js", "lib/gsap.min.js", "icons/192.png", "icons/180.png", "icons/512.png", "world.json", "labels.json", "gaz.json", "files.json"];
const CACHE = 'trips-map-shell-' + VERSION, FILES = 'trips-map-files';
self.addEventListener('install', e => e.waitUntil((async () => {
  const c = await caches.open(CACHE);
  await c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' })));
  await self.skipWaiting();
})()));
self.addEventListener('activate', e => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith('trips-map-shell-') && k !== CACHE) await caches.delete(k);
  await self.clients.claim();
})()));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || !u.href.startsWith(self.registration.scope)) return;
  if (u.search && u.pathname.match(/\/(img|t|y|hill)\//)) return; // the downloader itself
  e.respondWith((async () => {
    const shell = await caches.open(CACHE), page = e.request.mode === 'navigate';
    const s = await shell.match(page ? './' : e.request, { ignoreSearch: true });
    if (s) return s;
    const f = await (await caches.open(FILES)).match(u.origin + u.pathname, { ignoreSearch: true });
    return f || fetch(e.request);
  })());
});
