// Which tracks are on which side. Discogs lists real side positions (A1, B2…)
// for a linked pressing; without it, the tracks are split evenly by length.

const letter = (i) => String.fromCharCode(65 + i);
const parseTime = (s = '') => { const p = String(s).split(':').map(Number); return p.length > 1 && p.every((n) => n >= 0) ? p.reduce((a, b) => a * 60 + b, 0) : 0; };
const total = (tracks) => tracks.reduce((s, t) => s + t.sec, 0);
const fold = (s = '') => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

/** From a Discogs tracklist. Null when it has no side letters (a CD, say). */
export function sidesFromDiscogs(tracklist = [], tracks = []) {
  const flat = tracklist.flatMap((t) => (t.sub_tracks?.length && !t.position ? t.sub_tracks : [t])).filter((t) => t.position && (t.type_ || 'track') !== 'heading');
  const sides = [];
  for (const t of flat) {
    const m = /^([A-Z]{1,2})\s*-?\s*\d*[a-z]?$/.exec(t.position.trim());
    if (!m) return null;
    let s = sides[sides.length - 1];
    if (!s || s.name !== m[1]) sides.push((s = { name: m[1], tracks: [] }));
    const known = tracks.find((x) => fold(x.t) === fold(t.title));
    s.tracks.push({ t: t.title, sec: parseTime(t.duration) || (known?.ms ? known.ms / 1000 : 0) });
  }
  if (sides.length < 2) return null;
  return { exact: true, sides: sides.map((s) => ({ ...s, sec: total(s.tracks) })) };
}

/** How many sides a record probably has. */
export function guessSides(tracks, { format = '', seven = false } = {}) {
  const sec = tracks.reduce((s, t) => s + (t.ms || 0) / 1000, 0);
  if (seven || /7"/.test(format)) return 2;
  const discs = [...format.matchAll(/(\d+)\s*[×x]\s*(?:\d+"\s*)?(?:vinyl|lp|12"|10")/gi)].reduce((s, m) => s + +m[1], 0);
  if (discs) return discs * 2;
  return 2 * Math.max(1, Math.ceil(sec / (48 * 60))); // about 24 minutes a side at most
}

/** Split tracks, in order, into n sides as even in length as possible. */
export function splitSides(tracks, n) {
  const list = tracks.map((t) => ({ t: t.t, sec: (t.ms || 0) / 1000 }));
  n = Math.max(1, Math.min(n, list.length));
  const sum = [0];
  for (const t of list) sum.push(sum[sum.length - 1] + (t.sec || 1));
  // best[k][i]: lowest sum of squared side lengths for the first i tracks on k sides
  const best = Array.from({ length: n + 1 }, () => Array(list.length + 1).fill(Infinity));
  const cut = Array.from({ length: n + 1 }, () => Array(list.length + 1).fill(0));
  best[0][0] = 0;
  for (let k = 1; k <= n; k++) for (let i = k; i <= list.length; i++) for (let j = k - 1; j < i; j++) {
    const c = best[k - 1][j] + (sum[i] - sum[j]) ** 2;
    if (c < best[k][i]) { best[k][i] = c; cut[k][i] = j; }
  }
  const sides = [];
  for (let k = n, i = list.length; k > 0; i = cut[k][i], k--) sides.unshift(list.slice(cut[k][i], i));
  return { exact: false, sides: sides.map((s, i) => ({ name: letter(i), tracks: s, sec: total(s) })) };
}

export function sidesOf(rec, tracklist = null) {
  const real = tracklist && sidesFromDiscogs(tracklist, rec.tracks);
  if (real) return real;
  if (!rec.tracks.length) return { exact: false, sides: ['A', 'B'].map((name) => ({ name, tracks: [], sec: rec.durationSec ? rec.durationSec / 2 : 0 })) };
  return splitSides(rec.tracks, guessSides(rec.tracks, { format: rec.row?.Format || '', seven: rec.location === '3' }));
}

/** Index of the track playing `sec` seconds into a side (-1 when lengths aren't known). */
export function trackAt(side, sec) {
  if (!side.tracks.length || !side.sec) return -1;
  let at = 0;
  for (const [i, t] of side.tracks.entries()) { at += t.sec; if (sec < at) return i; }
  return side.tracks.length - 1;
}
export const trackStart = (side, i) => total(side.tracks.slice(0, i));
