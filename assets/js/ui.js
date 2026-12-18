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
  return `<a class="card" href="#/record/${esc(rec.id)}" data-id="${esc(rec.id)}" style="--glow:${glowOf(rec)}">
    <div class="card-art">${coverImg(rec)}${playButton(rec, null, { cls: 'on-art' })}</div>
    <div class="card-title">${esc(rec.album)}</div>
    <div class="card-sub">${esc(rec.artist)}${rec.year ? ` · ${rec.year}` : ''}</div>
  </a>`;
}

export function toast(msg, ms = 3500) {
  const el = h(`<div class="toast" role="status">${esc(msg)}</div>`);
  document.body.appendChild(el);
  requestAnimationFrame(() => el.classList.add('show'));
  setTimeout(() => { el.classList.remove('show'); setTimeout(() => el.remove(), 400); }, ms);
}

export function debounce(fn, ms) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

export function plural(n, one, many = one + 's') { return `${n} ${n === 1 ? one : many}`; }

// ------------------------------------------------------------------ colour from the cover
function hexToHsl(hex) {
  const n = parseInt(hex.slice(1), 16);
  let r = ((n >> 16) & 255) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const hh = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [hh * 60, s, l];
}
const hsl = (h, s, l) => `hsl(${Math.round(h)} ${Math.round(s * 100)}% ${Math.round(l * 100)}%)`;

/** Soft colour for glows behind a cover: the cover's own colour, kept dark enough to sit on black. */
export function glowOf(rec) {
  const c = rec.colors;
  if (!c?.accent) return 'hsl(0 0% 40%)';
  const [h, s, l] = hexToHsl(c.accent);
  return hsl(h, Math.min(0.9, s * 1.1), Math.min(0.55, Math.max(0.3, l)));
}

/**
 * Colours for a record, taken from its cover: `vivid` for buttons and
 * highlights (always readable on the dark page), and three deep tones for the
 * glow behind it.
 */
const DEFAULT_TINT = { vivid: '#8fc6e6', deep: ['#22465c', '#35576b', '#16303f'] };
const tintCache = new WeakMap();
export function tintOf(rec) {
  if (!rec) return DEFAULT_TINT;
  let t = tintCache.get(rec);
  if (t) return t;
  const c = rec.colors;
  const pal = (c?.palette || []).map(([hex]) => hex);
  const base = c?.accent || pal[0];
  if (!base) t = DEFAULT_TINT;
  else {
    const [h, s] = hexToHsl(base);
    const grey = s < 0.14;
    const vivid = grey ? hsl(h, Math.min(s, 0.12), 0.8) : hsl(h, Math.max(0.5, Math.min(0.85, s * 1.15)), 0.72);
    const deep = (pal.length ? pal : [base]).concat(base, base).slice(0, 3).map((hex) => {
      const [h2, s2, l2] = hexToHsl(hex);
      // dark and only moderately saturated, so white text stays readable on top
      return hsl(h2, Math.min(0.62, s2 * 1.05), Math.max(0.1, Math.min(0.28, l2 * 0.55)));
    });
    t = { vivid, deep };
  }
  tintCache.set(rec, t);
  return t;
}

/** CSS custom properties for a record's tint, for a style="" attribute. */
export function tintStyle(rec) {
  const t = tintOf(rec);
  return `--vivid:${t.vivid};--deep1:${t.deep[0]};--deep2:${t.deep[1]};--deep3:${t.deep[2]};--glow:${glowOf(rec)}`;
}

/**
 * The afterglow: tint the whole page from a record's cover. The colour stays
 * after the record is closed, until another one takes its place. Two layers
 * cross-fade, so only opacity animates.
 */
let ambientRec;
export function setAmbient(rec) {
  if (rec === ambientRec) return;
  ambientRec = rec;
  const t = tintOf(rec);
  const root = document.documentElement;
  root.style.setProperty('--vivid', t.vivid);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', mix(t.deep[0]));
  const layers = document.querySelectorAll('.ambient i');
  if (layers.length < 2) return;
  const [on, off] = layers[0].classList.contains('on') ? layers : [layers[1], layers[0]];
  off.style.cssText = `--a1:${t.deep[0]};--a2:${t.deep[1]};--a3:${t.deep[2]}`;
  off.classList.add('on');
  on.classList.remove('on');
}
export const ambientRecord = () => ambientRec;
// theme-color for the browser chrome: the page colour, nudged toward the tint
function mix(c) { return /^hsl/.test(c) ? c.replace(/(\d+)%\)$/, (_, l) => `${Math.round(Math.min(+l, 12))}%)`) : '#081016'; }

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

/** Runs a DOM update as a view transition where the browser supports it. */
export function transition(update, { types } = {}) {
  if (!document.startViewTransition || reducedMotion() || document.hidden) { const r = update(); return { finished: Promise.resolve(r), updateCallbackDone: Promise.resolve(r) }; }
  try {
    return types ? document.startViewTransition({ update, types }) : document.startViewTransition(update);
  } catch {
    return document.startViewTransition(update);
  }
}
