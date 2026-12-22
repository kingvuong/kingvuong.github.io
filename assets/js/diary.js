// The listening diary: records put on the turntable, favourites, the wishlist
// and the stylus. It lives in this browser. With "Share across my devices" on
// (Listening page, off by default because the repository is public) it is also
// kept in data/diary.json, merged with whatever other devices saved there.
//
// Every entry carries `u`, the time it last changed. Merging keeps the newest
// version of each entry, and a removed entry stays behind as { gone: true } so
// another device can't bring it back.
import { api, hasToken, REPO } from './github.js';

const LS = 'rc.diary';
const LS_SYNC = 'rc.diarySync';
const PATH = 'data/diary.json';
const PARTS = ['plays', 'favs', 'wants', 'stylus'];

export const emptyDiary = () => ({ v: 1, plays: {}, favs: {}, wants: {}, stylus: {} });

/** Anything readable becomes a complete diary; junk becomes an empty one. */
export function normalise(d) {
  const out = emptyDiary();
  for (const p of PARTS) {
    if (!d?.[p] || typeof d[p] !== 'object') continue;
    for (const [id, x] of Object.entries(d[p])) if (x && typeof x === 'object') out[p][id] = x;
  }
  return out;
}

/** Newest version of every entry from both. The order of a and b doesn't matter. */
export function merge(a, b) {
  const out = emptyDiary();
  for (const p of PARTS) {
    for (const src of [a[p] || {}, b[p] || {}]) {
      for (const [id, x] of Object.entries(src)) {
        const have = out[p][id];
        if (!have || (x.u || 0) > (have.u || 0) || ((x.u || 0) === (have.u || 0) && JSON.stringify(x) > JSON.stringify(have))) out[p][id] = x;
      }
    }
  }
  return out;
}

/** The same diary always gives the same text, so "did anything change?" is a string compare. */
export function serialise(d) {
  const sorted = { v: 1 };
  for (const p of PARTS) sorted[p] = Object.fromEntries(Object.entries(d[p] || {}).sort(([a], [b]) => (a < b ? -1 : 1)));
  return JSON.stringify(sorted, null, 1) + '\n';
}

// ------------------------------------------------------------------ this browser's copy
let diary = null;
const listeners = new Set();
export const onDiary = (fn) => (listeners.add(fn), () => listeners.delete(fn));
const emit = () => listeners.forEach((fn) => fn());

function load() {
  if (diary) return diary;
  try { diary = normalise(JSON.parse(localStorage.getItem(LS) || '{}')); } catch { diary = emptyDiary(); }
  return diary;
}
function save() {
  try { localStorage.setItem(LS, JSON.stringify(diary)); }
  catch { throw new Error("This browser is out of storage, so that couldn't be saved."); }
}
function change(part, id, value) {
  const d = load();
  const before = d[part][id];
  d[part][id] = { ...value, u: Date.now() };
  try { save(); } catch (e) { before ? (d[part][id] = before) : delete d[part][id]; throw e; }
  emit();
  scheduleSync();
}

/** Only the owner's browsers (connected to GitHub) keep a diary; visitors just read the shared one. */
export const canLog = () => hasToken();
/** For visitors: the shared diary, if Kevin shares one. */
export async function loadShared() {
  if (canLog()) return;
  try {
    const r = await fetch(`/${PATH}`, { cache: 'no-cache' });
    if (r.ok) { diary = normalise(await r.json()); emit(); }
  } catch { /* nothing shared, or offline */ }
}

const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

// ------------------------------------------------------------------ plays
/** Every play, newest first: { id, k (artist — album), at } */
export function plays() {
  return Object.entries(load().plays).filter(([, x]) => !x.gone && x.k && x.at).map(([id, x]) => ({ id, k: x.k, at: x.at })).sort((a, b) => b.at - a.at);
}
export function logPlay(key, at = Date.now()) { const id = uid(); change('plays', id, { k: key, at }); return id; }
export const removePlay = (id) => change('plays', id, { gone: true });
/** Map of record key -> { n, last } */
export function playCounts(list = plays()) {
  const m = new Map();
  for (const p of list) {
    const x = m.get(p.k) || { n: 0, last: 0 };
    x.n++; x.last = Math.max(x.last, p.at);
    m.set(p.k, x);
  }
  return m;
}

// ------------------------------------------------------------------ favourites
export const isFav = (key) => { const x = load().favs[key]; return !!x && !x.gone; };
export const setFav = (key, on) => change('favs', key, on ? {} : { gone: true });
export const favCount = () => Object.values(load().favs).filter((x) => !x.gone).length;

/** A record was renamed: its plays and heart follow it. */
export function renameKey(from, to) {
  if (from === to) return;
  for (const p of plays()) if (p.k === from) change('plays', p.id, { k: to, at: p.at });
  if (isFav(from)) { setFav(to, true); setFav(from, false); }
}

// ------------------------------------------------------------------ wishlist
const fold = (s = '') => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/^the /, '').replace(/[^\p{L}\p{N}]+/gu, '');
export const wantId = (artist, album) => `${fold(artist)}|${fold(album)}`;
export function wants() {
  return Object.entries(load().wants).filter(([, x]) => !x.gone && x.album).map(([id, x]) => ({ ...x, id })).sort((a, b) => b.at - a.at);
}
export const isWanted = (artist, album) => { const x = load().wants[wantId(artist, album)]; return !!x && !x.gone; };
export function addWant({ artist, album, cover = '', url = '', note = '' }) {
  change('wants', wantId(artist, album), { artist, album, cover, url, note, at: Date.now() });
}
export const removeWant = (id) => change('wants', id, { gone: true });
export function noteWant(id, note) { const x = load().wants[id]; if (x && !x.gone) change('wants', id, { ...x, note }); }

// ------------------------------------------------------------------ stylus
/** { name, since (ms), life (hours), before (hours already on it) } or null */
export const stylus = () => { const x = load().stylus.now; return x && !x.gone ? x : null; };
export const setStylus = (x) => change('stylus', 'now', x || { gone: true });

// ------------------------------------------------------------------ sharing across devices
export const syncOn = () => localStorage.getItem(LS_SYNC) === 'on';
let status = { state: 'idle', error: '' };
export const syncStatus = () => status;
const setStatus = (state, error = '') => { status = { state, error }; emit(); };
export function setSync(on) {
  localStorage.setItem(LS_SYNC, on ? 'on' : 'off');
  clearTimeout(timer);
  if (on) return syncNow();
  setStatus('idle');
}

let timer = 0;
let running = null;
function scheduleSync(ms = 4000) {
  if (!syncOn() || !hasToken()) return;
  clearTimeout(timer);
  timer = setTimeout(() => syncNow(), ms);
}
export function syncNow() {
  if (!syncOn() || !hasToken()) return Promise.resolve();
  // One at a time; a change made meanwhile gets its own run straight after.
  running = (running || Promise.resolve()).then(doSync);
  return running;
}

const toB64 = (s) => { let out = ''; for (const b of new TextEncoder().encode(s)) out += String.fromCharCode(b); return btoa(out); };
const fromB64 = (s) => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/\s/g, '')), (c) => c.charCodeAt(0)));

async function doSync() {
  setStatus('saving');
  try {
    for (let attempt = 0; ; attempt++) {
      let file = null;
      try { file = await api(`/contents/${PATH}?ref=${REPO.branch}&t=${Date.now()}`); } catch (e) { if (e.status !== 404) throw e; }
      let remote = emptyDiary();
      if (file) {
        if (file.encoding !== 'base64') throw new Error('The shared diary is too big to read.');
        remote = normalise(JSON.parse(fromB64(file.content))); // unreadable: stop here rather than overwrite it
      }
      const before = serialise(load());
      diary = merge(load(), remote);
      const text = serialise(diary);
      if (text !== before) { save(); emit(); }
      if (file && text === serialise(remote)) break;
      try {
        await api(`/contents/${PATH}`, { method: 'PUT', body: JSON.stringify({ message: 'Update listening diary\n\nSaved from the site.', content: toB64(text), branch: REPO.branch, ...(file ? { sha: file.sha } : {}) }) });
        break;
      } catch (e) {
        if ((e.status === 409 || e.status === 422) && attempt < 3) continue; // another device saved in between
        throw e;
      }
    }
    setStatus('saved');
  } catch (e) {
    setStatus('error', navigator.onLine === false ? "You're offline. It'll sync when you're back." : e.message);
  }
}
if (typeof addEventListener === 'function') {
  addEventListener('online', () => scheduleSync(500));
  // Another tab changed the diary: read it again.
  addEventListener('storage', (e) => { if (e.key === LS && canLog()) { diary = null; emit(); } });
}

// ------------------------------------------------------------------ backup
export const exportDiary = () => serialise(load());
export function importDiary(text) {
  const d = JSON.parse(text);
  if (!d || !PARTS.some((p) => d[p] && typeof d[p] === 'object')) throw new Error("That file isn't a listening backup.");
  diary = merge(load(), normalise(d));
  save(); emit(); scheduleSync();
}
