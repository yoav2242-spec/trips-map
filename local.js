// Places, tasks and photos live in this phone's own storage (IndexedDB). This file also syncs them
// between the two phones (end-to-end encrypted), downloads the map for offline use, and makes backups.
(() => {
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const req = r => new Promise((y, n) => { r.onsuccess = () => y(r.result); r.onerror = () => n(r.error); });
const opened = new Promise((y, n) => {
  const r = indexedDB.open('trips-map', 1);
  r.onupgradeneeded = () => { r.result.createObjectStore('docs'); r.result.createObjectStore('photos'); r.result.createObjectStore('meta'); };
  r.onsuccess = () => y(r.result); r.onerror = () => n(r.error);
});
const commit = async (stores, fn) => {
  const t = (await opened).transaction(stores, 'readwrite');
  const done = new Promise((y, n) => { t.oncomplete = y; t.onerror = t.onabort = () => n(t.error); });
  fn(...stores.map(s => t.objectStore(s)));
  return done;
};
const all = async s => { const o = (await opened).transaction(s).objectStore(s), [k, v] = await Promise.all([req(o.getAllKeys()), req(o.getAll())]); return new Map(k.map((x, i) => [x, v[i]])); };

// A record is {d: data, at: time of the last change, sent: the `at` the other phone was already given,
// base: what the app shipped, del: deleted}. Records with at 0 are exactly as shipped and are never sent.
let docs = new Map, photos = new Map;
const urls = new Map, subs = new Set;
const parent = p => p.slice(0, p.lastIndexOf('/'));
const snap = c => ({ docs: [...docs].filter(([p, r]) => parent(p) === c && !r.del).map(([p, r]) => ({ id: p.slice(c.length + 1), data: () => structuredClone(r.d) })) });
const fire = cs => { for (const s of subs) if (cs.has(s.c)) s.f(snap(s.c)); };
const save = async recs => {
  await commit(['docs'], o => recs.forEach(([p, r]) => o.put(r, p)));
  recs.forEach(([p, r]) => docs.set(p, r));
  fire(new Set(recs.map(([p]) => parent(p))));
};
const later = r => Math.max(Date.now(), (r?.at || 0) + 1);
const addUrl = (id, r) => { if (r.blob && !urls.has(id)) urls.set(id, URL.createObjectURL(r.blob)); };

// New places and corrections that ship with the app reach the phone without undoing edits made on it.
const merge = seed => {
  const out = [], now = Date.now(), seen = new Set;
  for (const [p, d] of seed) {
    seen.add(p);
    const r = docs.get(p);
    if (!r) { out.push([p, { d, base: d, at: 0 }]); continue; }
    if (eq(r.base, d)) continue;
    if (r.del) { out.push([p, { ...r, base: d }]); continue; }
    const n = { ...r.d }, b = r.base || {};
    for (const k of new Set([...Object.keys(d), ...Object.keys(b)])) if (eq(r.d[k], b[k])) { if (k in d) n[k] = d[k]; else delete n[k]; }
    out.push([p, { ...r, d: n, base: d }]);
  }
  for (const [p, r] of docs) if (r.base && !r.del && !seen.has(p) && eq(r.d, r.base)) out.push([p, { ...r, del: true, at: now }]);
  return out;
};
const ready = (async () => {
  docs = await all('docs'); photos = await all('photos'); photos.forEach((r, id) => addUrl(id, r));
  try { const n = merge(await (await fetch('seed.json')).json()); if (n.length) await save(n); } catch (e) { if (!docs.size) throw e; console.warn(e); }
})();

const doc = p => ({
  set: async d => { await ready; await save([[p, { ...docs.get(p), d: JSON.parse(JSON.stringify(d)), at: later(docs.get(p)), del: false }]]); kick(); },
  delete: async () => { await ready; const r = docs.get(p); if (r) { await save([[p, { ...r, del: true, at: later(r) }]]); kick(); } }
});
const db = {
  doc,
  collection: c => ({ onSnapshot: (f, err) => { const s = { c, f }; ready.then(() => { subs.add(s); if (!s.off) f(snap(c)); }, err); return () => { s.off = true; subs.delete(s); }; } })
};
const assets = {
  upload: async blob => { const id = 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8), r = { blob, at: Date.now() }; await commit(['photos'], o => o.put(r, id)); photos.set(id, r); addUrl(id, r); kick(); return { id }; },
  delete: async id => { const r = { del: true, at: Date.now() }; await commit(['photos'], o => o.put(r, id)); photos.set(id, r); URL.revokeObjectURL(urls.get(id)); urls.delete(id); kick(); }
};

// ---------- backup, and moving changes from one phone to the other
const b64 = blob => new Promise((y, n) => { const r = new FileReader; r.onload = () => y(r.result); r.onerror = () => n(r.error); r.readAsDataURL(blob); });
const backup = async () => {
  await ready;
  const o = { app: 'trips-map', v: 1, docs: [], photos: [] };
  for (const [p, r] of docs) if (r.at) o.docs.push([p, { d: r.d, at: r.at, del: !!r.del }]);
  for (const [id, r] of photos) o.photos.push([id, r.del ? { del: true, at: r.at } : { at: r.at, data: await b64(r.blob) }]);
  return new File([JSON.stringify(o)], `trips-map-${new Date().toISOString().slice(0, 10)}.txt`, { type: 'text/plain' });
};
const okPath = p => typeof p === 'string' && /^trips\/[\w-]+(\/(items|tasks)\/[\w-]+)?$/.test(p);
const restore = async file => {
  await ready;
  const o = JSON.parse(await file.text());
  if (o?.app !== 'trips-map' || !Array.isArray(o.docs) || !Array.isArray(o.photos)) throw Error('not a backup');
  const ph = [];
  for (const [id, r] of o.photos) {
    if (!/^[\w-]+$/.test(id) || !Number.isFinite(r?.at) || (photos.get(id)?.at ?? -1) >= r.at) continue;
    if (r.del) ph.push([id, { del: true, at: r.at }]);
    else if (/^data:image\/(jpeg|png|webp);base64,/.test(r.data)) { const s = atob(r.data.slice(r.data.indexOf(',') + 1)); ph.push([id, { at: r.at, blob: new Blob([Uint8Array.from(s, c => c.charCodeAt(0))], { type: 'image/jpeg' }) }]); }
  }
  const n = await take(o.docs, ph);
  kick();
  return { docs: n, photos: ph.filter(x => !x[1].del).length };
};
// The trip's private photos ship encrypted with the app. A phone that was given the key downloads and opens them by
// itself. They are marked 'got', so phones don't send them to each other: each one fetches them from here.
let loadingPics = null;
const pics = (code, progress) => loadingPics ??= (async () => {
  await ready;
  const raw = Uint8Array.from(atob(code.replace(/-/g, '+').replace(/_/g, '/') + '='), c => c.charCodeAt(0));
  const key = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['decrypt']);
  const open = async (name, opt) => { const r = await fetch('ph/' + name, opt); if (!r.ok) throw Error('net'); const u = new Uint8Array(await r.arrayBuffer()); try { return await crypto.subtle.decrypt({ name: 'AES-GCM', iv: u.subarray(0, 12) }, key, u.subarray(12)); } catch { throw Error('key'); } };
  const ix = JSON.parse(new TextDecoder().decode(await open('index.bin', { cache: 'no-cache' })));
  // a photo someone deleted has a record too, so it doesn't come back
  const todo = Object.entries(ix.photos).filter(([id]) => !photos.has(id));
  todo.forEach(([id]) => { if (S?.want[id]) delete S.want[id]; });
  let n = 0;
  const attach = () => {
    const out = [];
    for (const [p, ids] of Object.entries(ix.places)) {
      const r = docs.get(p);
      if (!r || r.del) continue;
      const have = r.d.photos || [], add = ids.filter(id => photos.get(id)?.blob && !have.includes('asset:' + id)).map(id => 'asset:' + id);
      if (add.length) out.push([p, { ...r, d: { ...r.d, photos: [...have, ...add] } }]);
    }
    return out.length ? save(out) : null;
  };
  await attach(); // photos that arrived on an earlier try
  for (let i = 0; i < todo.length; i += 6) {
    const got = await Promise.all(todo.slice(i, i + 6).map(async ([id, name]) => [id, { at: 1, got: true, app: true, blob: new Blob([await open(name)], { type: 'image/jpeg' }) }]));
    await commit(['photos'], o => got.forEach(([id, r]) => o.put(r, id)));
    got.forEach(([id, r]) => { photos.set(id, r); addUrl(id, r); });
    n += got.length;
    await attach();
    progress?.(n, todo.length);
  }
  return n;
})().finally(() => loadingPics = null);

// Brings in records from the other phone or from a backup. The later change wins, per place.
const take = async (inDocs, ph, seen) => {
  if (ph.length) await commit(['photos'], s => ph.forEach(([id, r]) => s.put(r, id)));
  ph.forEach(([id, r]) => { photos.set(id, r); if (r.del) urls.delete(id); else addUrl(id, r); });
  const out = [];
  for (const [p, r] of inDocs) {
    if (!okPath(p) || !r?.d || typeof r.d !== 'object' || !Number.isFinite(r.at)) continue;
    const m = docs.get(p), newer = !m || r.at > m.at, w = newer ? r : m, x = newer ? m : r, n = { ...w.d };
    // Both people may have added photos to the same place: keep both, except photos someone deleted.
    if (!w.del && x && !x.del && x.at) { const own = (x.d.photos || []).filter(q => String(q).startsWith('asset:')), a = [...new Set([...own, ...(n.photos || [])])].filter(q => !photos.get(String(q).slice(6))?.del); if (a.length) n.photos = a; else delete n.photos; }
    // Hearts and "we were there" are merged one by one (the later tap wins), so one phone's tap never erases the other's.
    if (!w.del && x && !x.del) for (const k of ['love1', 'love2', 'been']) if (Math.abs(x.d[k] || 0) > Math.abs(n[k] || 0)) n[k] = x.d[k];
    if (newer || !eq(n, m.d)) out.push([p, { base: m?.base, d: n, at: !seen && !newer ? later(m) : w.at, del: !!w.del, sent: seen && newer ? w.at : m?.sent }]); // a backup that adds to a newer record must still reach the other phone
  }
  if (out.length) await save(out); else if (ph.length) fire(new Set([...subs].map(s => s.c)));
  return out.length;
};

// ---------- offline: every map part and photo is stored under its content hash, so updates fetch only what changed
const off = { total: 0, done: 0, state: 'idle', bytes: 0 };
const say = () => dispatchEvent(new Event('offline-progress'));
const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true || /TripsApp/.test(navigator.userAgent);
let running = null;
const prepare = start => running ??= (async () => {
  try {
    if (!('serviceWorker' in navigator)) { off.state = 'none'; return; }
    await navigator.serviceWorker.ready;
    let list; try { list = await (await fetch('files.json')).json(); } catch { off.state = 'error'; return; }
    const c = await caches.open('trips-map-files'), want = new Map(list.map(([p, h, n]) => [new URL(p + '?' + h, location).href, n])), have = new Set((await c.keys()).map(r => r.url));
    off.total = want.size; off.bytes = list.reduce((a, x) => a + x[2], 0);
    const todo = [...want.keys()].filter(u => !have.has(u)); off.done = off.total - todo.length;
    if (todo.length && !start) { off.state = 'idle'; return; }
    off.state = todo.length ? 'run' : 'ok'; say();
    const one = async () => { for (let u; u = todo.shift();) { for (let n = 0; ; n++) try { const r = await fetch(u, { cache: 'no-cache' }); if (!r.ok) throw Error(r.status); await c.put(u, r); break; } catch (e) { if (n > 1) throw e; await new Promise(y => setTimeout(y, 1500)); } off.done++; say(); } };
    await Promise.all([one(), one(), one(), one()]);
    for (const u of have) if (!want.has(u)) await c.delete(u);
    off.state = 'ok'; navigator.storage?.persist?.().catch(() => {});
  } catch (e) { console.warn(e); off.state = e?.name === 'QuotaExceededError' ? 'full' : 'error'; }
  finally { running = null; say(); }
})();
let prompt = null;
addEventListener('beforeinstallprompt', e => { e.preventDefault(); prompt = e; say(); });
addEventListener('appinstalled', () => { prompt = null; say(); });
// A new version takes over by reloading the page, but never in the middle of filling in a form.
const busyTyping = () => document.querySelector('dialog[open]') || ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName);
let moving = false;
const moveOn = () => { if (moving) return; moving = true; const go = () => { if (busyTyping() && !document.hidden) return void setTimeout(go, 2000); location.reload(); }; go(); };
if ('serviceWorker' in navigator) {
  const sw = navigator.serviceWorker;
  sw.addEventListener('message', e => { if (e.data !== 'new-version') return; e.ports[0]?.postMessage('moving'); moveOn(); });
  sw.startMessages?.();
  sw.register('sw.js', { updateViaCache: 'none' }).then(reg => {
    // An installed app is often only brought back to the front, not opened anew, so look for a new version then too.
    addEventListener('visibilitychange', () => { if (!document.hidden) reg.update().catch(() => {}); });
    return prepare(standalone());
  }).catch(e => { console.warn(e); off.state = 'none'; say(); });
}
addEventListener('online', () => { if (off.state === 'error') prepare(true); });

// ---------- sync between the phones
// The server only stores encrypted text. One secret, shared by link, gives every address and key.
// Each phone writes only to rooms of its own number and reads the others', so two phones that save
// at the same moment can never overwrite each other. Photos go to separate rooms ("albums").
const SERVER = window.TRIPS_SYNC_URL || 'https://half-half-sync.yoav2242.workers.dev', te = new TextEncoder, ALBUM = 3e6, PIECE = 85000;
const sync = { secret: '', state: 'off', at: 0, err: '' };
let S = null, busy = null, again = false, timer = 0;
const keep = () => commit(['meta'], o => o.put(S, 'sync'));
const hex = b => Array.from(new Uint8Array(b), x => x.toString(16).padStart(2, '0')).join('');
const to64 = u => { let s = ''; for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode(...u.subarray(i, i + 32768)); return btoa(s); };
const from64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const LETTERS = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const tidy = s => String(s).toUpperCase().replace(/O/g, '0').replace(/[IL]/g, '1').replace(/[^0-9A-Z]/g, '');
const newSecret = () => Array.from(crypto.getRandomValues(new Uint8Array(32)), b => LETTERS[b & 31]).join('');
const rooms = new Map;
const room = name => { const id = S.secret + '/' + name; if (!rooms.has(id)) rooms.set(id, (async () => {
  const k = await crypto.subtle.importKey('raw', te.encode(S.secret), 'HKDF', false, ['deriveBits', 'deriveKey']), info = x => ({ name: 'HKDF', hash: 'SHA-256', salt: te.encode('trips-map/v1'), info: te.encode(name + ':' + x) });
  return { key: await crypto.subtle.deriveKey(info('enc'), k, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']), id: hex(await crypto.subtle.deriveBits(info('room'), k, 256)), token: hex(await crypto.subtle.deriveBits(info('token'), k, 256)) };
})()); return rooms.get(id); };
const seal = async (key, u) => { const iv = crypto.getRandomValues(new Uint8Array(12)), c = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, u)), o = new Uint8Array(12 + c.length); o.set(iv); o.set(c, 12); return to64(o); };
const unseal = async (key, s) => { const u = from64(s); return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: u.slice(0, 12) }, key, u.slice(12))); };
const post = async (r, path, body) => {
  const c = new AbortController, t = setTimeout(() => c.abort(), 60000);
  try { const a = await fetch(`${SERVER}/r/${r.id}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-token': r.token }, body: JSON.stringify(body), signal: c.signal, cache: 'no-store' }); return { status: a.status, ...(await a.json().catch(() => ({}))) }; } finally { clearTimeout(t); }
};
const create = async r => { const a = await post(r, '', { token: r.token }); if (a.status !== 200 && a.status !== 409) throw Error('create ' + a.status); };
const call = async (r, body) => { const a = await post(r, '/sync', body); if (a.status !== 200 && a.status !== 404) throw Object.assign(Error('sync ' + a.status), { status: a.status }); return a; };
const json = o => te.encode(JSON.stringify(o));
const dirtyDocs = () => [...docs].filter(([, r]) => r.at && r.sent !== r.at), dirtyPhotos = () => [...photos].filter(([, r]) => !r.got && r.sent !== r.at);
const wire = ([p, r]) => [p, { d: r.d, at: r.at, del: !!r.del }];
const list = () => [...photos].filter(([, r]) => r.del || r.album !== undefined).map(([id, r]) => [id, r.del ? { at: r.at, del: true } : { at: r.at, by: r.by ?? S.slot, album: r.album }]);

const pushPhotos = async () => {
  for (const [id, r] of dirtyPhotos()) {
    if (r.del) continue; // a deletion travels with the places, below
    const u = new Uint8Array(await r.blob.arrayBuffer()), n = Math.ceil(u.length / PIECE), size = u.length * 1.34;
    if (!S.album || S.album.size + size > ALBUM) { const k = S.album ? S.album.n + 1 : 0; await create(await room(`p${S.slot}.${k}`)); S.album = { n: k, size: 0 }; await keep(); }
    const m = await room(`p${S.slot}.${S.album.n}`), blobs = [];
    for (let i = 0; i < n; i++) { const h = json({ id, i, n, at: r.at }), part = u.subarray(i * PIECE, (i + 1) * PIECE), o = new Uint8Array(2 + h.length + part.length); o[0] = h.length >> 8; o[1] = h.length & 255; o.set(h, 2); o.set(part, 2 + h.length); blobs.push(await seal(m.key, o)); }
    let a; for (let i = 0; i < blobs.length; i += 20) { a = await call(m, { since: 1e15, blobs: blobs.slice(i, i + 20) }); if (a.status === 404) { S.album = null; await keep(); throw Error('album gone'); } }
    S.album.size += size; const rec = { ...r, album: S.album.n, by: S.slot, sent: undefined, up: true }; photos.set(id, rec);
    await commit(['photos', 'meta'], (o, q) => { o.put(rec, id); q.put(S, 'sync'); }); await pushDocs(); say();
  }
};
const pushDocs = async () => {
  const m = await room('d' + S.slot), dd = dirtyDocs(), pp = [...photos].filter(([, r]) => !r.got && r.sent !== r.at && (r.del || r.up));
  if (!dd.length && !pp.length) return;
  const blobs = []; let part = [], size = 0;
  const flush = async ph => { if (part.length || ph) blobs.push(await seal(m.key, json({ docs: part, photos: ph || [] }))); part = []; size = 0; };
  for (const x of dd) { const w = wire(x), n = json(w).length; if (size + n > 70000) await flush(); part.push(w); size += n; }
  const mine = new Set(pp.map(x => x[0])); await flush(list().filter(([id]) => mine.has(id)));
  for (let i = 0; i < blobs.length; i += 20) { const a = await call(m, { since: 1e15, blobs: blobs.slice(i, i + 20) }); if (a.status === 404) throw Error('room gone'); S.count = a.count; S.rev = a.rev; }
  const a = dd.filter(([p, r]) => docs.get(p) === r).map(([p, r]) => [p, { ...r, sent: r.at }]), b = pp.filter(([id, r]) => photos.get(id) === r).map(([id, r]) => [id, { ...r, sent: r.at }]);
  a.forEach(([p, r]) => docs.set(p, r)); b.forEach(([id, r]) => photos.set(id, r));
  await commit(['docs', 'photos', 'meta'], (o, q, t) => { a.forEach(([p, r]) => o.put(r, p)); b.forEach(([id, r]) => q.put(r, id)); t.put(S, 'sync'); });
  if (S.count > 80) { // replace the long log with one snapshot
    const blob = await seal(m.key, json({ docs: [...docs].filter(([, r]) => r.at).map(wire), photos: list() }));
    if (blob.length < 4.5e6) { const c = await call(m, { since: 1e15, blobs: [], compact: { upTo: S.rev, blob } }); if (c.status === 200) { S.count = c.count; await keep(); } }
  }
};
// Once per launch each phone reads its own room back and re-sends anything the server lost.
let checked = false;
const verify = async m => {
  const a = await call(m, { since: 0 }), D = new Map, P = new Set;
  for (const b of a.blobs || []) { try { const o = JSON.parse(new TextDecoder().decode(await unseal(m.key, b.d))); o.docs.forEach(([p, r]) => D.set(p, Math.max(r.at, D.get(p) || 0))); o.photos.forEach(([id, r]) => P.add(id + r.at)); } catch {} }
  docs.forEach((r, p) => { if (r.at && !(D.get(p) >= r.at)) docs.set(p, { ...r, sent: undefined }); });
  photos.forEach((r, id) => { if (!r.got && r.sent && !P.has(id + r.at)) photos.set(id, { ...r, sent: undefined }); });
};
const pull = async () => {
  for (let k = 1; k <= 8; k++) {
    if (k === S.slot) continue;
    const m = await room('d' + k), a = await call(m, { since: checked ? S.seen[k] || 0 : 0 });
    if (a.status === 404) { if (k > S.slot) break; continue; }
    const D = [], P = new Map;
    for (const b of a.blobs) { let o; try { o = JSON.parse(new TextDecoder().decode(await unseal(m.key, b.d))); } catch { continue; } D.push(...o.docs); for (const [id, r] of o.photos) if (/^[\w-]+$/.test(id) && !(P.get(id)?.at > r.at)) P.set(id, r); }
    const ph = [];
    for (const [id, r] of P) { const m2 = photos.get(id); if (r.del) { if (!m2?.del) ph.push([id, { del: true, at: r.at, sent: r.at }]); } else if (!m2) S.want[id] = { by: r.by, album: r.album, at: r.at }; }
    ph.forEach(([id]) => delete S.want[id]);
    if (D.length || ph.length) await take(D, ph, true);
    if (a.rev !== S.seen[k]) { S.seen[k] = a.rev; await keep(); }
  }
};
const pullPhotos = async () => {
  for (const key of new Set(Object.values(S.want).map(w => w.by + '.' + w.album))) {
    if (!/^\d+\.\d+$/.test(key)) continue;
    const m = await room('p' + key), a = await call(m, { since: 0 }); if (a.status === 404) continue;
    const parts = new Map;
    for (const b of a.blobs) { let u; try { u = await unseal(m.key, b.d); } catch { continue; } const n = u[0] << 8 | u[1], h = JSON.parse(new TextDecoder().decode(u.subarray(2, 2 + n))); if (!S.want[h.id]) continue; const q = parts.get(h.id) || []; q[h.i] = u.subarray(2 + n); q.n = h.n; parts.set(h.id, q); }
    const got = [];
    for (const [id, q] of parts) if (q.filter(Boolean).length === q.n) { const w = S.want[id]; got.push([id, { blob: new Blob(q, { type: 'image/jpeg' }), at: w.at, got: true, by: w.by, album: w.album }]); }
    got.forEach(([id]) => delete S.want[id]);
    if (got.length) { await take([], got, true); await keep(); say(); }
  }
};
const run = () => {
  if (!S) return Promise.resolve();
  if (busy) { again = true; return busy; }
  if (navigator.onLine === false) { sync.state = 'wait'; say(); return Promise.resolve(); }
  sync.state = 'run'; say();
  return busy = (async () => {
    try {
      const m = await room('d' + S.slot);
      if (!S.made) { await create(m); S.made = true; await keep(); }
      else if ((await call(m, { since: 1e15 })).status === 404) { // the server forgot this phone's room: start it again from what is here
        await create(m); S.album = null; docs.forEach(r => { delete r.sent; }); photos.forEach(r => { if (!r.got) { delete r.sent; delete r.album; delete r.up; } });
      }
      if (!checked) await verify(m);
      await pushDocs(); await pull(); checked = true; await pushPhotos(); await pushDocs(); await pullPhotos();
      sync.state = 'ok'; sync.err = ''; sync.at = S.at = Date.now(); await keep();
    } catch (e) { console.warn(e); sync.state = 'wait'; sync.err = e?.status === 429 || /create 429/.test(e?.message) ? 'busy' : 'net'; }
    finally { busy = null; say(); if (again) { again = false; kick(); } }
  })();
};
const kick = () => { if (S) { clearTimeout(timer); timer = setTimeout(run, 1200); } };
const link = async (secret, slot) => {
  await ready; await busy;
  S = { secret, slot, seen: {}, want: {}, made: false }; sync.secret = secret;
  docs.forEach(r => { delete r.sent; }); photos.forEach((r, id) => { if (r.app && !r.del) return; /* ships with the app: every phone fetches its own */ if (!r.del) photos.set(id, { blob: r.blob, at: r.at }); else delete r.sent; });
  checked = false;
  await commit(['docs', 'photos', 'meta'], (o, q, t) => { docs.forEach((r, p) => o.put(r, p)); photos.forEach((r, id) => q.put(r, id)); t.put(S, 'sync'); });
  await run();
};
const pair = async () => { await link(newSecret(), 1); return S.secret; };
const join = async raw => {
  const secret = tidy(raw); if (secret.length !== 32) throw Error('code');
  const old = S; S = { secret }; let slot = 0, found = 0;
  try { for (let k = 1; k <= 8; k++) { if ((await call(await room('d' + k), { since: 1e15 })).status === 404) { slot ||= k; if (k > 1) break; } else found++; } } finally { S = old; }
  if (!found) throw Error('unknown'); if (!slot) throw Error('full');
  await link(secret, slot);
};
const unpair = async () => { await busy; S = null; sync.secret = ''; sync.state = 'off'; await commit(['meta'], o => o.delete('sync')); say(); };
const linked = (async () => { await ready; const s = (await all('meta')).get('sync'); if (s && !S) { S = s; sync.secret = s.secret; sync.at = s.at || 0; run(); } say(); })().catch(e => console.warn(e));
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') kick(); });
addEventListener('online', kick); setInterval(() => { if (S && document.visibilityState === 'visible') run(); }, 30000);

// A photo the other phone has announced but that has not arrived yet.
const COMING = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 30"><path fill="#8da0c0" d="M0 0h40v30H0z"/><path fill="none" stroke="#fff" stroke-width="1.6" d="M20 9v10m-4-4 4 4 4-4M14 22h12"/></svg>');
window.LOCAL = { slot: () => S?.slot || 1, url: id => urls.get(id) || (photos.get(id)?.del ? '' : COMING), pics, sync, linked, pair, join, unpair, syncNow: run, unsent: () => dirtyDocs().length + dirtyPhotos().length, coming: () => S ? Object.keys(S.want).length : 0, pretty: s => s.match(/.{1,4}/g).join('-'), backup, restore, off, prepare, standalone, ios: /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1), canInstall: () => !!prompt, install: async () => { const p = prompt; prompt = null; await p?.prompt(); say(); } };
window.claude = { use: async n => n === 'db' ? db : n === 'assets' ? assets : null };
})();
