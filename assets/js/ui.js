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

// ------------------------------------------------------------------ colour from the cover
// The page is painted in a flat, deep version of the open record's main colour
// ("paper"), with a second colour from the same cover for buttons and marks
// ("vivid"). Worked out in OKLCH, so every cover lands at the same lightness and
// white text always reads on it.
function hexToLch(hex) {
  const n = parseInt(hex.slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, Math.hypot(A, B), (Math.atan2(B, A) * 180) / Math.PI];
}
/** To hex, easing the colourfulness down until the screen can show it. */
export function lchToHex(L, C, H) {
  for (let c = C; ; c = Math.max(0, c - 0.005)) {
    const a = c * Math.cos((H * Math.PI) / 180), b = c * Math.sin((H * Math.PI) / 180);
    const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3, m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3, s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
    const rgb = [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
    if (c > 0 && rgb.some((v) => v < -0.002 || v > 1.002)) continue;
    return '#' + rgb.map((v) => { v = Math.min(1, Math.max(0, v)); return Math.round(255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055)).toString(16).padStart(2, '0'); }).join('');
  }
}
const hueGap = (a, b) => { const d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; };

const tintCache = new WeakMap();
/** { paper, strip, raise, vivid }: the page, its darker strips, its lighter blocks, and the accent. */
export function tintOf(rec) {
  if (rec && tintCache.has(rec)) return tintCache.get(rec);
  const c = rec?.colors;
  const pal = [c?.accent, ...(c?.palette || []).map(([hex]) => hex)].filter((x) => /^#[0-9a-f]{6}$/i.test(x || '')).map(hexToLch);
  const lively = pal.filter(([, C]) => C > 0.035);
  // Orange and yellow turn to brown when they are dark enough to read white text on. Those
  // covers paint the page in their next colour instead and keep the warm one as the accent;
  // with no other colour to use, the page is near black, as it is for black-and-white covers.
  // Dull reds go brown too, so reds are kept strong and nudged away from orange.
  const brown = (h) => h > 50 && h < 112;
  const page = lively.find(([, , h]) => !brown(h)) || [0, 0, lively[0]?.[2] ?? 250];
  const C = page[1], H = page[2] > 18 && page[2] <= 50 ? 18 : page[2] >= 112 && page[2] < 128 ? 135 : page[2];
  const red = C && (H < 40 || H > 345);
  const colour = Math.min(0.125, Math.max(C * 1.05, red ? 0.1 : C ? 0.05 : 0));
  const [L1, L2, L3] = C ? [0.36, 0.28, 0.43] : [0.235, 0.18, 0.31];
  // The accent is the cover's colour furthest from the main one; failing that, the same hue, light.
  const other = C ? lively.filter((x) => hueGap(x[2], H) > 40).sort((x, y) => hueGap(y[2], H) - hueGap(x[2], H))[0] : lively[0];
  const t = {
    lively: C > 0.08,
    paper: lchToHex(L1, colour, H), strip: lchToHex(L2, colour * 0.85, H), raise: lchToHex(L3, colour, H),
    vivid: other ? lchToHex(0.86, Math.max(0.1, Math.min(0.17, other[1] * 1.2)), other[2]) : lchToHex(0.9, Math.min(0.12, C), H),
  };
  if (rec) tintCache.set(rec, t);
  return t;
}
const tintVars = (t) => `--bg:${t.paper};--pop:${t.strip};--raise:${t.raise};--vivid:${t.vivid}`;
/** CSS custom properties for a record's colours, for a style="" attribute. */
export const tintStyle = (rec) => tintVars(tintOf(rec));

/**
 * Paint the whole page from a record's cover. The colour stays after the record
 * is closed, and is remembered for the next visit (index.html applies it before
 * anything is drawn), until another record takes its place.
 */
let ambientRec;
export function setAmbient(rec) {
  if (rec === ambientRec) return;
  ambientRec = rec;
  const t = tintOf(rec), vars = tintVars(t);
  document.documentElement.style.cssText = vars;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', t.strip);
  if (rec?.tracks && !rec.external) { try { localStorage.setItem('rc.tint', JSON.stringify({ id: rec.id, vars })); } catch { /* only a nicety */ } }
}
export const ambientRecord = () => ambientRec;
/** At the start: the colour from last time, or that of the newest record with a colourful cover. */
export function firstAmbient(model) {
  let id = null;
  try { id = JSON.parse(localStorage.getItem('rc.tint') || 'null')?.id; } catch { /* start fresh */ }
  if (!ambientRec) setAmbient(model.byId.get(id) || model.records.filter((r) => r.added && tintOf(r).lively).sort((a, b) => b.added.localeCompare(a.added))[0] || null);
}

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
