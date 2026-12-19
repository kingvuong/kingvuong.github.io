// One shared audio player for 30-second previews. Preview links come from the
// album info file; if one has gone stale, a fresh one is fetched from Apple.
import { artURL } from './data.js';
import { icon } from './icons.js';

const audio = new Audio();
audio.preload = 'none';
audio.volume = 0.8;
let current = null; // { rec, track }
let loading = false;

// Two kinds of listener: state (start, stop, switch track) and progress (4x a
// second while playing). Buttons only need the first.
const listeners = new Set();
const progressListeners = new Set();
export const onAudio = (fn) => (listeners.add(fn), () => listeners.delete(fn));
export const onProgress = (fn) => (progressListeners.add(fn), () => progressListeners.delete(fn));
let lastKey = '';
function emit(force = false) {
  const s = state();
  const key = `${s.rec?.id}|${s.track?.n}|${s.track?.d}|${s.playing}|${s.loading}`;
  if (!force && key === lastKey) return;
  lastKey = key;
  listeners.forEach((fn) => fn(s));
}

export const state = () => ({
  rec: current?.rec || null,
  track: current?.track || null,
  playing: !!current && !audio.paused,
  loading: !!current && loading,
  progress: audio.duration ? audio.currentTime / audio.duration : 0,
});

audio.addEventListener('playing', () => { loading = false; emit(); });
audio.addEventListener('waiting', () => { loading = true; emit(); });
['play', 'pause'].forEach((ev) => audio.addEventListener(ev, () => emit()));
audio.addEventListener('ended', () => { current = null; loading = false; emit(); });
audio.addEventListener('timeupdate', () => {
  const d = audio.duration || 0, t = audio.currentTime;
  const p = d ? t / d : 0;
  progressListeners.forEach((fn) => fn(p, t, d));
});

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
  loading = true;
  emit();
  let src = track.p;
  if (src.startsWith('deezer:') || src.startsWith('deezertrack:')) {
    const [kind, id, i] = src.split(':');
    src = await (kind === 'deezer' ? deezerPreview(id, +i) : jsonp(`https://api.deezer.com/track/${id}?output=jsonp`).then((t) => t?.preview || null)).catch(() => null);
    if (!src) { current = null; loading = false; emit(); return false; }
    if (current?.track !== track) return true;
  }
  audio.src = src;
  try {
    await audio.play();
  } catch (e) {
    if (e.name === 'NotAllowedError') { loading = false; emit(); return false; }
    const url = await freshPreview(rec, track).catch(() => null);
    if (url && current?.track === track) { track.p = url; audio.src = url; await audio.play().catch(() => {}); }
    else if (current?.track === track) { current = null; }
    loading = false;
  }
  emit();
  return true;
}

export function stop() { audio.pause(); current = null; loading = false; emit(); }
export const isPlaying = (rec, track) => !!current && current.rec === rec && (!track || current.track === track) && !audio.paused;

/** "Now playing" bar fixed at the bottom of the page. */
export function mountPlayerBar(el, go) {
  el.innerHTML = `
    <button class="pb-cover" aria-label="Open record"><img alt="" width="128" height="128"></button>
    <div class="pb-text"><div class="pb-title"></div><div class="pb-sub"></div></div>
    <span class="eq" aria-hidden="true"><i></i><i></i><i></i><i></i></span>
    <button class="pb-toggle icon-btn" aria-label="Pause">${icon('play', 18, 'i-play')}${icon('pause', 18, 'i-pause')}</button>
    <button class="pb-close icon-btn" aria-label="Stop">${icon('x', 18)}</button>
    <div class="pb-progress"><span></span></div>`;
  const $ = (s) => el.querySelector(s);
  const img = $('.pb-cover img');
  const bar = $('.pb-progress span');
  $('.pb-toggle').onclick = () => (audio.paused ? audio.play() : audio.pause());
  $('.pb-close').onclick = stop;
  // Previews of records that aren't on the shelf (Discover) open where they came from.
  $('.pb-cover').onclick = () => current && (current.rec.external ? window.open(current.rec.external, '_blank', 'noopener') : go(`#/record/${current.rec.id}`));
  let shownRec = null, shownTrack = null;
  onAudio((s) => {
    el.classList.toggle('show', !!s.rec);
    document.body.classList.toggle('has-player', !!s.rec);
    if (!s.rec) { shownRec = shownTrack = null; return; }
    if (s.rec !== shownRec) {
      shownRec = s.rec;
      img.onerror = () => { img.onerror = null; img.src = artURL(s.rec.art); };
      img.src = artURL(s.rec.small || s.rec.thumb || s.rec.art);
      el.style.setProperty('--pb-glow', s.rec.colors?.accent || 'transparent');
    }
    if (s.track !== shownTrack) {
      shownTrack = s.track;
      $('.pb-title').textContent = s.track.t;
      $('.pb-sub').textContent = `${s.rec.artist} · ${s.rec.album}`;
      bar.style.transform = 'scaleX(0)';
    }
    $('.pb-toggle').setAttribute('aria-label', s.playing ? 'Pause' : 'Play');
    el.classList.toggle('playing', s.playing);
    el.classList.toggle('loading', s.loading);
  });
  onProgress((p) => { bar.style.transform = `scaleX(${p})`; });
}

export const ICON = { play: icon('play', 18), pause: icon('pause', 18) };
