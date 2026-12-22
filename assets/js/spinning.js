// What's on the turntable right now, kept in this browser so the side timer
// survives a reload or a locked phone. Times are wall-clock, so nothing needs
// to be running for the timer to stay right.
const LS = 'rc.spin';
const listeners = new Set();
export const onSpin = (fn) => (listeners.add(fn), () => listeners.delete(fn));

/** { id, key, side, start, paused, playId } or null. Forgotten after 6 hours. */
export function spinning() {
  try {
    const s = JSON.parse(localStorage.getItem(LS) || 'null');
    if (!s?.id || Date.now() - (s.paused || s.start) > 6 * 3600e3) return null;
    return s;
  } catch { return null; }
}
export function setSpinning(s) {
  try { s ? localStorage.setItem(LS, JSON.stringify(s)) : localStorage.removeItem(LS); } catch { /* the page still works, just not after a reload */ }
  listeners.forEach((fn) => fn(s));
}
/** Seconds into the current side. */
export const elapsed = (s, now = Date.now()) => Math.max(0, ((s.paused || now) - s.start) / 1000);
export const pauseSpin = (s, now = Date.now()) => ({ ...s, paused: now });
export const resumeSpin = (s, now = Date.now()) => ({ ...s, start: s.start + (now - s.paused), paused: 0 });
/** Move the needle: `sec` into a side. */
export const cueSpin = (s, side, sec = 0, now = Date.now()) => ({ ...s, side, start: now - sec * 1000, paused: 0 });
