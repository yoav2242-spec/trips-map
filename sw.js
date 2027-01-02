// VERSION and SHELL are filled in by build.py.
const VERSION = 'aa9008209c', SHELL = ["./", "style.css", "app.js", "local.js", "thumbs.js", "season.js", "extra.js", "treks.js", "seed.json", "stations.json", "credits.json", "manifest.webmanifest", "lib/font.css", "lib/leaflet.css", "lib/leaflet.js", "lib/gsap.min.js", "icons/192.png", "icons/180.png", "icons/512.png", "world.json", "labels.json", "gaz.json", "files.json"];
const CACHE = 'trips-map-shell-' + VERSION, FILES = 'trips-map-files';
self.addEventListener('install', e => e.waitUntil((async () => {
  const c = await caches.open(CACHE);
  await c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' })));
  await self.skipWaiting();
})()));
// A page that was opened from the previous version moves to this one by itself. A newer page answers 'moving' and reloads
// when it suits the person; a page from before this change doesn't answer, so it is reloaded from here.
const move = async client => {
  const answered = await new Promise(done => { const ch = new MessageChannel; ch.port1.onmessage = () => done(true); client.postMessage('new-version', [ch.port2]); setTimeout(done, 2500, false); });
  if (!answered) await client.navigate(client.url).catch(() => {});
};
self.addEventListener('activate', e => e.waitUntil((async () => {
  const old = (await caches.keys()).filter(k => k.startsWith('trips-map-shell-') && k !== CACHE);
  for (const k of old) await caches.delete(k);
  await self.clients.claim();
  // Not awaited: a reload waits for this worker to finish activating.
  if (old.length) for (const c of await self.clients.matchAll({ type: 'window' })) move(c);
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
