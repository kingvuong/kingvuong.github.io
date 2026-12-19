// What's been opened or played on the site, in this browser: the Discover page
// uses it to suggest records you haven't been into lately. Nothing leaves the
// browser.
const LS = 'rc.seen';
let cache = null;

export function seenMap() {
  if (!cache) { try { cache = JSON.parse(localStorage.getItem(LS) || '{}'); } catch { cache = {}; } }
  return cache;
}

/** Note that a record was opened or played just now. */
export function markSeen(id) {
  if (!id || id.startsWith('dz-')) return;
  const m = seenMap();
  m[id] = Date.now();
  try { localStorage.setItem(LS, JSON.stringify(m)); } catch { /* storage full: not worth bothering anyone */ }
}

/** Records by most recently seen, newest first: [[id, time], ...] */
export const recentlySeen = () => Object.entries(seenMap()).sort((a, b) => b[1] - a[1]);
