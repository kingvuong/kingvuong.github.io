// "Put it on": the record you're playing for real. Shows which side is up,
// roughly which track the needle is on, and when it's time to flip.
import { sidesOf, trackAt, trackStart } from '../sides.js';
import { fmtDuration, locationLabel, shelfPosition } from '../data.js';
import { esc, coverImg, icon, tintStyle, setAmbient, toast } from '../ui.js';
import { spinning, setSpinning, elapsed, pauseSpin, resumeSpin, cueSpin } from '../spinning.js';
import { canLog, logPlay, plays, removePlay } from '../diary.js';
import { stop } from '../audio.js';
import { hasDiscogs, getRelease } from '../discogs.js';

const clock = (sec) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;
const RECENT = 30 * 60e3;

export function mount(el, app, r) {
  const m = app.model;
  let s = spinning();
  const rec = m.byId.get(r.parts[1] || s?.id);
  if (!rec) {
    el.innerHTML = `<div class="page"><div class="page-head"><h1>Nothing on</h1><p class="lede">Open a record and choose “Put it on” to start a side timer and log the play.</p></div>
      <a class="btn primary" href="#/discover">Help me pick one</a></div>`;
    return () => {};
  }
  setAmbient(rec);
  stop(); // the real thing is about to play
  if (!s || s.id !== rec.id) {
    s = { id: rec.id, key: rec.key, side: 0, start: Date.now(), paused: 0, playId: null };
    if (canLog()) {
      // Coming back to a record a moment later is the same play, not a new one.
      const recent = plays().find((p) => p.k === rec.key && Date.now() - p.at < RECENT);
      try { s.playId = recent?.id || logPlay(rec.key); } catch (e) { toast(e.message, 6000); }
    }
    setSpinning(s);
  }
  let plan = sidesOf(rec);
  const side = () => plan.sides[Math.min(s.side, plan.sides.length - 1)];
  const pos = /^[1-8]$/.test(rec.location) ? shelfPosition(m, rec) : null;

  el.innerHTML = `<div class="spin-page" style="${tintStyle(rec)}">
    <div class="spin-deck">
      <div class="spin-platter" data-platter><div class="spin-disc">${coverImg(rec, { size: 'md', lazy: false, alt: '' })}</div></div>
      <a class="spin-sleeve" href="#/record/${esc(rec.id)}" aria-label="Open ${esc(rec.album)}">${coverImg(rec, { size: 'lg', lazy: false })}</a>
    </div>
    <div class="spin-info">
      <h1>${esc(rec.album)}</h1>
      <p class="spin-by">${esc(rec.artist)}${rec.year ? ` · ${rec.year}` : ''}</p>
      <div class="seg spin-sides" role="group" aria-label="Side" data-sides></div>
      <div class="spin-time"><b data-elapsed></b><span data-left></span></div>
      <div class="spin-bar"><span data-bar></span></div>
      <p class="spin-flip" data-flip role="status" hidden></p>
      <div class="spin-actions">
        <button class="btn primary" data-next></button>
        <button class="btn" data-pause></button>
        <button class="btn" data-done>${icon('check', 17)}Done</button>
      </div>
      <ol class="spin-tracks" data-tracks></ol>
      <p class="note" data-how></p>
      <p class="note">${pos ? `Goes back in ${esc(locationLabel(rec.location).toLowerCase())}, ${pos.n} of ${pos.of}.` : ''}${s.playId ? ' <button class="linkish" data-unlog>Don\'t count this play</button>' : ''}</p>
    </div>
  </div>`;
  const $ = (q) => el.querySelector(q);
  let flipped = false; // told them this side is over

  function drawSide() {
    const S = side();
    $('[data-sides]').innerHTML = plan.sides.map((x, i) => `<button type="button" data-side="${i}" class="${i === s.side ? 'on' : ''}" aria-pressed="${i === s.side}" aria-label="Side ${x.name}">${x.name}</button>`).join('');
    $('[data-tracks]').innerHTML = S.tracks.map((t, i) => `<li><button type="button" data-cue="${i}" title="The needle is here"><span>${i + 1}</span><b>${esc(t.t)}</b><em>${t.sec ? clock(t.sec) : ''}</em></button></li>`).join('');
    const last = s.side >= plan.sides.length - 1;
    $('[data-next]').innerHTML = last ? `${icon('undo-2', 17)}Play again` : `${icon('disc-3', 17)}Flip to side ${plan.sides[s.side + 1].name}`;
    $('[data-how]').textContent = plan.exact ? 'Sides are from your Discogs pressing. Tap a track if the needle is somewhere else.'
      : S.tracks.length ? "Sides are a guess from the track lengths, so they may not match your pressing. Tap a track to set where the needle is." : 'No track lengths for this one, so the timer just counts.';
    flipped = false;
    tick();
  }

  function tick() {
    const S = side();
    const t = elapsed(s);
    const over = S.sec > 0 && t >= S.sec;
    $('[data-elapsed]').textContent = clock(S.sec ? Math.min(t, S.sec) : t);
    $('[data-left]').textContent = !S.sec ? '' : over ? `Side ${S.name} is over` : `${fmtDuration(Math.max(60, S.sec - t))} left on side ${S.name}`;
    $('[data-bar]').style.transform = `scaleX(${S.sec ? Math.min(1, t / S.sec) : 0})`;
    $('[data-pause]').innerHTML = s.paused ? `${icon('play', 15)}Resume` : `${icon('pause', 15)}Pause`;
    $('[data-platter]').classList.toggle('on', !s.paused && !over);
    const now = over ? -1 : trackAt(S, t);
    el.querySelectorAll('[data-cue]').forEach((b, i) => { b.classList.toggle('on', i === now); b.classList.toggle('past', over || i < now); });
    const flip = $('[data-flip]');
    flip.hidden = !over;
    if (over && !flipped) {
      flipped = true;
      const last = s.side >= plan.sides.length - 1;
      flip.textContent = last ? "That's the whole record." : 'Time to flip it.';
      if (t - S.sec < 5) navigator.vibrate?.([120, 80, 120]); // only when it just happened
    }
  }
  const set = (n) => { s = n; setSpinning(s); };

  el.firstElementChild.addEventListener('click', (e) => {
    const t = e.target;
    const sideBtn = t.closest('[data-side]'), cue = t.closest('[data-cue]');
    if (sideBtn) { set(cueSpin(s, +sideBtn.dataset.side)); drawSide(); }
    else if (cue) { set(cueSpin(s, s.side, trackStart(side(), +cue.dataset.cue))); flipped = false; tick(); }
    else if (t.closest('[data-next]')) { set(cueSpin(s, s.side >= plan.sides.length - 1 ? 0 : s.side + 1)); drawSide(); }
    else if (t.closest('[data-pause]')) { set(s.paused ? resumeSpin(s) : pauseSpin(s)); tick(); }
    else if (t.closest('[data-done]')) { done = true; setSpinning(null); app.go(canLog() ? '#/listening' : `#/record/${rec.id}`); }
    else if (t.closest('[data-unlog]')) {
      try { removePlay(s.playId); } catch (err) { return toast(err.message, 6000); }
      set({ ...s, playId: null });
      t.closest('[data-unlog]').remove();
      toast('Not counted.');
    }
  });

  // Real sides, when the exact pressing is known.
  let done = false;
  if (hasDiscogs() && /^\d+$/.test(rec.row.Discogs || '')) {
    getRelease(rec.row.Discogs).then((rel) => {
      if (done || !el.isConnected) return;
      const real = sidesOf(rec, rel.tracklist);
      if (real.exact) { plan = real; if (s.side >= plan.sides.length) set(cueSpin(s, 0)); drawSide(); }
    }).catch(() => { /* the guess stays */ });
  }

  // Keep the screen on while this page is open, where the browser allows it.
  let lock = null;
  const stayAwake = async () => { try { if (!document.hidden && !done) lock = await navigator.wakeLock?.request('screen'); } catch { /* low battery, or not allowed */ } };
  document.addEventListener('visibilitychange', stayAwake);
  stayAwake();
  drawSide();
  const timer = setInterval(tick, 500);
  document.title = `${rec.album} · Now playing`;
  return () => { done = true; clearInterval(timer); document.removeEventListener('visibilitychange', stayAwake); lock?.release?.().catch(() => {}); };
}
