// Small shared UI helpers.
import { artURL, FAMILY } from './data.js';
import { play, isPlaying, onAudio, ICON } from './audio.js';

export const esc = (s = '') => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function h(html) {
  const t = document.createElement('template');
  t.innerHTML = html.trim();
  return t.content.firstElementChild;
}

/** <img> for a cover that falls back to the full-size image when no thumbnail exists yet. */
export function coverImg(rec, { full = false, cls = '', lazy = true } = {}) {
  const src = artURL(full ? rec.art : rec.thumb || rec.art);
  return `<img class="${cls}" src="${src}" data-full="${artURL(rec.art)}" alt="${esc(rec.album)} cover" ${lazy ? 'loading="lazy"' : ''} decoding="async" onerror="if(this.src!==this.dataset.full){this.src=this.dataset.full}">`;
}

export const familyDot = (id) => `<span class="fam-dot" style="--c:${FAMILY[id]?.color}" title="${esc(FAMILY[id]?.name)}"></span>`;

export function playButton(rec, track, { label = false, cls = '' } = {}) {
  if (!(track || rec.soundbite)?.p) return '';
  const t = track || rec.soundbite;
  return `<button class="play-btn ${cls}" data-play="${esc(rec.id)}" data-track="${t.d || 1}:${t.n}" aria-label="Play preview of ${esc(t.t)}">
    <span class="pi">${ICON.play}</span>${label ? `<span class="pl">${esc(typeof label === 'string' ? label : 'Soundbite')}</span>` : ''}</button>`;
}

/** Wire up every [data-play] button inside root (delegated) and keep their icons in sync. */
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
  const sync = () => root.querySelectorAll('[data-play]').forEach((b) => {
    const rec = model.byId.get(b.dataset.play);
    const [d, n] = b.dataset.track.split(':').map(Number);
    const track = rec?.tracks.find((t) => (t.d || 1) === d && t.n === n);
    const on = rec && isPlaying(rec, track);
    b.classList.toggle('on', on);
    b.querySelector('.pi').innerHTML = on ? ICON.pause : ICON.play;
  });
  return onAudio(sync);
}

export function recordCard(rec) {
  return `<a class="card" href="#/record/${esc(rec.id)}" data-id="${esc(rec.id)}">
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
