// Small shared UI helpers.
import { artURL, FAMILY } from './data.js';
import { play, onAudio, state as audioState } from './audio.js';
import { icon } from './icons.js';

export { icon };

export const esc = (s = '') => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function h(html) {
  const t = document.createElement('template');
  t.innerHTML = html.trim();
  return t.content.firstElementChild;
}

/**
 * <img> for a cover. size: 'sm' (128px), 'md' (320px) or 'lg' (640px). Falls back
 * to the original upload if the smaller copy hasn't been made yet.
 */
export function coverImg(rec, { size = 'md', cls = '', lazy = true, alt } = {}) {
  const src = artURL(size === 'sm' ? rec.small : size === 'lg' ? rec.cover : rec.thumb) || artURL(rec.art);
  const px = size === 'sm' ? 128 : size === 'lg' ? 640 : 320;
  return `<img class="${cls}" src="${esc(src)}" data-full="${esc(artURL(rec.art))}" width="${px}" height="${px}" alt="${alt ?? `${esc(rec.album)} cover`}" ${lazy ? 'loading="lazy"' : ''} decoding="async" onerror="if(this.src!==this.dataset.full){this.src=this.dataset.full}">`;
}

export const familyDot = (id) => `<span class="fam-dot" style="--c:${FAMILY[id]?.color}" title="${esc(FAMILY[id]?.name)}"></span>`;

export function playButton(rec, track, { label = false, cls = '' } = {}) {
  if (!(track || rec.soundbite)?.p) return '';
  const t = track || rec.soundbite;
  return `<button class="play-btn ${cls}" data-play="${esc(rec.id)}" data-track="${t.d || 1}:${t.n}" aria-label="Play preview of ${esc(t.t)}">
    <span class="pi">${icon('play', 16, 'i-play')}${icon('pause', 16, 'i-pause')}</span>${label ? `<span class="pl">${esc(typeof label === 'string' ? label : 'Soundbite')}</span>` : ''}</button>`;
}

/**
 * Wire up every [data-play] button inside root (delegated). Buttons only change
 * when a preview starts, stops or switches, never on playback progress.
 */
export function wirePlayButtons(root, model) {
  root.addEventListener('click', (e) => {
    const b = e.target.closest('[data-play]');
    if (!b || !root.contains(b)) return;
    e.preventDefault(); e.stopPropagation();
    const rec = model.byId.get(b.dataset.play);
    const [d, n] = b.dataset.track.split(':').map(Number);
    const track = rec.tracks.find((t) => (t.d || 1) === d && t.n === n) || rec.soundbite;
    play(rec, track);
  });
  const sync = (s) => {
    root.querySelectorAll('.play-btn.on').forEach((b) => setPlaying(b, false));
    if (!s.rec || !s.playing) return;
    const key = `${s.track.d || 1}:${s.track.n}`;
    root.querySelectorAll(`[data-play="${CSS.escape(s.rec.id)}"]`).forEach((b) => { if (b.dataset.track === key) setPlaying(b, true); });
  };
  sync(audioState());
  return onAudio(sync);
}
function setPlaying(b, on) {
  b.classList.toggle('on', on);
  b.setAttribute('aria-pressed', on ? 'true' : 'false');
  b.closest('li')?.classList.toggle('playing', on);
}

export function recordCard(rec) {
  return `<a class="card" href="#/record/${esc(rec.id)}" data-id="${esc(rec.id)}">
    <div class="card-art">${coverImg(rec)}${playButton(rec, null, { cls: 'on-art' })}</div>
    <div class="card-title">${esc(rec.album)}</div>
    <div class="card-sub">${esc(rec.artist)}${rec.year ? ` · ${rec.year}` : ''}</div>
  </a>`;
}

/** A short message. action: { label, run } adds a button (Undo, say). */
export function toast(msg, ms = 3500, action = null) {
  document.querySelectorAll('.toast').forEach((t) => t.remove()); // one at a time, never stacked
  const el = h(`<div class="toast" role="status"><span>${esc(msg)}</span>${action ? `<button type="button">${esc(action.label)}</button>` : ''}</div>`);
  if (action) el.querySelector('button').onclick = () => { el.remove(); action.run(); };
  document.body.appendChild(el);
  requestAnimationFrame(() => el.classList.add('show'));
  setTimeout(() => { el.classList.remove('show'); setTimeout(() => el.remove(), 400); }, ms);
}

/** Keep Tab inside an open dialog. Call from its keydown handler. */
export function trapTab(e, box) {
  if (e.key !== 'Tab') return;
  const f = [...box.querySelectorAll('a[href],button,input,select,textarea,summary,iframe,[tabindex="0"]')].filter((x) => !x.disabled && x.getClientRects().length);
  if (!f.length) return;
  const at = document.activeElement, first = f[0], last = f[f.length - 1];
  if (!box.contains(at) || (e.shiftKey ? at === first || at === box : at === last)) { e.preventDefault(); (e.shiftKey ? last : first).focus(); }
}

/** Share a link with the phone's share sheet, or copy it. */
export async function share({ title, url }) {
  if (navigator.share && matchMedia('(pointer: coarse)').matches) {
    try { await navigator.share({ title, url }); } catch { /* closed the sheet */ }
    return;
  }
  try { await navigator.clipboard.writeText(url); toast('Link copied.'); }
  catch { toast(url, 8000); }
}

export function debounce(fn, ms) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

export function plural(n, one, many = one + 's') { return `${n} ${n === 1 ? one : many}`; }

// ------------------------------------------------------------------ light and dark
// The theme is <html data-theme>, set by a line in index.html before the first
// paint. Until someone picks one, phones are dark and bigger screens light.
// (The tests load this file without a browser.)
const root = globalThis.document?.documentElement;
/** For what CSS can't reach (canvases and 3D). Fires 'change', like a media query. */
export const darkTheme = new EventTarget();
Object.defineProperty(darkTheme, 'matches', { get: () => root?.dataset.theme === 'dark' });
const savedTheme = () => { try { const t = localStorage.getItem('rc.theme'); return t === 'light' || t === 'dark' ? t : null; } catch { return null; } };

function applyTheme() {
  const t = savedTheme() || (globalThis.phoneScreen?.matches ? 'dark' : 'light');
  const changed = root.dataset.theme !== t;
  root.dataset.theme = t;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', cssVar('--bg'));
  document.querySelectorAll('[data-theme-toggle]').forEach((b) => {
    const label = t === 'dark' ? 'Switch to light mode' : 'Switch to dark mode';
    b.title = label;
    b.setAttribute('aria-label', label);
  });
  if (changed) darkTheme.dispatchEvent(new Event('change'));
}
/** Wire up the light and dark button. The choice is kept in this browser. */
export function initTheme() {
  applyTheme();
  document.querySelectorAll('[data-theme-toggle]').forEach((b) => b.addEventListener('click', () => {
    const to = darkTheme.matches ? 'light' : 'dark';
    try { localStorage.setItem('rc.theme', to); applyTheme(); }
    catch { toast("This browser is blocking storage, so the theme can't be changed."); }
  }));
  globalThis.phoneScreen?.addEventListener('change', applyTheme); // a phone turned sideways, a window made narrow
  addEventListener('storage', (e) => { if (e.key === 'rc.theme') applyTheme(); }); // changed in another tab
}
/** The value of one of app.css's colours, e.g. cssVar('--text'). */
export const cssVar = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

// ------------------------------------------------------------------ d3, only for the pages that chart things
let d3Promise = null;
export function loadD3() {
  if (window.d3) return Promise.resolve(window.d3);
  d3Promise ||= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = '/assets/vendor/d3.min.js';
    s.onload = () => resolve(window.d3);
    s.onerror = () => { d3Promise = null; reject(new Error("Couldn't load the chart library")); };
    document.head.appendChild(s);
  });
  return d3Promise;
}

// ------------------------------------------------------------------ view transitions
export const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

// The browser skips the animation if, say, the phone is turned mid-way. The update still happens.
const quiet = (t) => { t.ready.catch(() => {}); return { updateCallbackDone: t.updateCallbackDone, finished: t.finished.catch(() => {}) }; };

/** Runs a DOM update as a view transition where the browser supports it. */
export function transition(update, { types } = {}) {
  if (!document.startViewTransition || reducedMotion() || document.hidden) { const r = update(); return { finished: Promise.resolve(r), updateCallbackDone: Promise.resolve(r) }; }
  try {
    return quiet(types ? document.startViewTransition({ update, types }) : document.startViewTransition(update));
  } catch {
    return quiet(document.startViewTransition(update));
  }
}
