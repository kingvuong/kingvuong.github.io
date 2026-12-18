// One shared audio player for 30-second previews. Preview links come from the
// album info file; if one has gone stale, a fresh one is fetched from Apple.
import { artURL } from './data.js';

const audio = new Audio();
audio.preload = 'none';
audio.volume = 0.8;
let current = null; // { rec, track }
const listeners = new Set();
export const onAudio = (fn) => (listeners.add(fn), () => listeners.delete(fn));
const emit = () => listeners.forEach((fn) => fn(state()));

export const state = () => ({
  rec: current?.rec || null,
  track: current?.track || null,
  playing: !!current && !audio.paused,
  progress: audio.duration ? audio.currentTime / audio.duration : 0,
});

['play', 'pause', 'ended', 'timeupdate'].forEach((ev) => audio.addEventListener(ev, emit));
audio.addEventListener('ended', () => { current = null; emit(); });

function jsonp(url) {
  return new Promise((resolve, reject) => {
    const cb = `__jsonp${Math.random().toString(36).slice(2)}`;
    const s = document.createElement('script');
    const done = () => { delete window[cb]; s.remove(); };
    window[cb] = (data) => { done(); resolve(data); };
    s.onerror = () => { done(); reject(new Error('lookup failed')); };
    s.src = `${url}${url.includes('?') ? '&' : '?'}callback=${cb}`;
    document.head.appendChild(s);
    setTimeout(() => { if (window[cb]) { done(); reject(new Error('timeout')); } }, 8000);
  });
}
export { jsonp };

async function deezerPreview(albumId, i) {
  const r = await jsonp(`https://api.deezer.com/album/${albumId}/tracks?limit=200&output=jsonp`);
  return r?.data?.[i]?.preview || null;
}

async function freshPreview(rec, track) {
  if (!rec.itunesId) return null;
  const r = await jsonp(`https://itunes.apple.com/lookup?id=${rec.itunesId}&entity=song&country=US`);
  const t = (r.results || []).find((x) => x.wrapperType === 'track' && x.trackNumber === track.n && (x.discNumber || 1) === (track.d || 1));
  return t?.previewUrl || null;
}

export async function play(rec, track = rec.soundbite) {
  if (!track?.p) return false;
  if (current?.rec === rec && current?.track === track) {
    audio.paused ? audio.play() : audio.pause();
    return true;
  }
  current = { rec, track };
  emit();
  let src = track.p;
  if (src.startsWith('deezer:')) {
    const [, id, i] = src.split(':');
    src = await deezerPreview(id, +i).catch(() => null);
    if (!src) { current = null; emit(); return false; }
    if (current?.track !== track) return true;
  }
  audio.src = src;
  try {
    await audio.play();
  } catch (e) {
    if (e.name === 'NotAllowedError') { emit(); return false; }
    const url = await freshPreview(rec, track).catch(() => null);
    if (url && current?.track === track) { track.p = url; audio.src = url; await audio.play().catch(() => {}); }
  }
  emit();
  return true;
}

export function stop() { audio.pause(); current = null; emit(); }
export const isPlaying = (rec, track) => !!current && current.rec === rec && (!track || current.track === track) && !audio.paused;

/** Small "now playing" bar fixed at the bottom of the page. */
export function mountPlayerBar(el, go) {
  el.innerHTML = `
    <button class="pb-cover" aria-label="Open record"><img alt=""></button>
    <div class="pb-text"><div class="pb-title"></div><div class="pb-sub"></div>
      <div class="pb-progress"><span></span></div></div>
    <button class="pb-toggle icon-btn" aria-label="Pause"></button>
    <button class="pb-close icon-btn" aria-label="Stop">✕</button>`;
  const $ = (s) => el.querySelector(s);
  $('.pb-toggle').onclick = () => (audio.paused ? audio.play() : audio.pause());
  $('.pb-close').onclick = stop;
  $('.pb-cover').onclick = () => current && go(`#/record/${current.rec.id}`);
  onAudio((s) => {
    el.classList.toggle('show', !!s.rec);
    if (!s.rec) return;
    $('.pb-cover img').src = artURL(s.rec.thumb);
    $('.pb-cover img').onerror = (e) => { e.target.onerror = null; e.target.src = artURL(s.rec.art); };
    $('.pb-title').textContent = s.track.t;
    $('.pb-sub').textContent = `${s.rec.artist} · ${s.rec.album} · 30-second preview`;
    $('.pb-toggle').innerHTML = s.playing ? ICON.pause : ICON.play;
    $('.pb-toggle').setAttribute('aria-label', s.playing ? 'Pause' : 'Play');
    $('.pb-progress span').style.width = `${s.progress * 100}%`;
    el.classList.toggle('playing', s.playing);
  });
}

export const ICON = {
  play: '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="currentColor" d="M8 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z"/></svg>',
  pause: '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><rect x="6.5" y="5" width="4" height="14" rx="1" fill="currentColor"/><rect x="13.5" y="5" width="4" height="14" rx="1" fill="currentColor"/></svg>',
};
