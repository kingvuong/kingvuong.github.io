// What gets played: a year at a time, or everything. Built from the diary.
import { FAMILY, fmtDuration } from '../data.js';
import { esc, coverImg, icon, plural, toast, recordCard, wirePlayButtons, familyDot } from '../ui.js';
import {
  plays, playCounts, logPlay, removePlay, canLog, stylus, setStylus, syncOn, setSync, syncStatus, syncNow, onDiary, exportDiary, importDiary, favCount,
} from '../diary.js';
import { spinning } from '../spinning.js';

const DAY = 864e5;
const dayKey = (t) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const fmtDay = (t) => new Date(t).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
const hours = (sec) => (sec >= 36000 ? Math.round(sec / 3600) : Math.round(sec / 360) / 10);
const top = (map, n) => [...map].sort((a, b) => b[1] - a[1]).slice(0, n);

/** Everything the page shows for a list of plays. Exported for the tests. */
export function summarise(list, model) {
  const byKey = new Map();
  for (const r of model.records) if (!byKey.has(r.key)) byKey.set(r.key, r);
  const artists = new Map(), families = new Map(), days = new Map();
  let sec = 0, known = 0;
  for (const p of list) {
    const d = dayKey(p.at);
    days.set(d, (days.get(d) || 0) + 1);
    const rec = byKey.get(p.k);
    if (!rec) continue;
    known++;
    sec += rec.durationSec || 0;
    artists.set(rec.artist, (artists.get(rec.artist) || 0) + 1);
    families.set(rec.family, (families.get(rec.family) || 0) + 1);
  }
  const counts = playCounts(list);
  const records = [...counts].map(([k, x]) => ({ rec: byKey.get(k), ...x })).filter((x) => x.rec).sort((a, b) => b.n - a.n || b.last - a.last);
  // Longest run of days in a row with something on.
  let streak = 0, run = 0, prev = 0;
  for (const d of [...days.keys()].sort()) {
    const t = Date.parse(`${d}T00:00Z`);
    run = t - prev === DAY ? run + 1 : 1;
    prev = t;
    streak = Math.max(streak, run);
  }
  return { plays: list.length, known, sec, records, artists: top(artists, 8), families: top(families, 9), days, streak };
}

/** Hours on the stylus: what it started with, plus every play since it was fitted. */
export function stylusHours(st, list, model) {
  const len = new Map(model.records.map((r) => [r.key, r.durationSec || 0]));
  return (st.before || 0) + list.filter((p) => p.at >= st.since).reduce((s, p) => s + (len.get(p.k) || 2400), 0) / 3600;
}

export function mount(el, app, r) {
  const m = app.model;
  const mine = canLog();
  let year = r.params.get('year') || 'all';
  let logSize = 12;
  let editStylus = false;

  function render() {
    const all = plays();
    if (!all.length && !mine) {
      el.innerHTML = `<div class="page"><div class="page-head"><h1>Listening</h1><p class="lede">Nothing shared here yet.</p></div></div>`;
      return;
    }
    const years = [...new Set(all.map((p) => new Date(p.at).getFullYear()))].sort((a, b) => b - a);
    if (year !== 'all' && !years.includes(+year)) year = 'all';
    const list = year === 'all' ? all : all.filter((p) => new Date(p.at).getFullYear() === +year);
    const S = summarise(list, m);
    const everPlayed = new Set(all.map((p) => p.k));
    const keys = [...new Set(m.records.map((x) => x.key))];
    const unplayed = m.records.filter((x, i, a) => !everPlayed.has(x.key) && a.findIndex((y) => y.key === x.key) === i);
    const on = spinning();
    const onRec = on && m.byId.get(on.id);
    const biggest = [...S.days].sort((a, b) => b[1] - a[1])[0];
    const byKey = new Map(m.records.map((x) => [x.key, x]));

    el.innerHTML = `<div class="page wide">
      <div class="page-head"><h1>${year === 'all' ? 'Listening' : `${year} in records`}</h1>
        <p class="lede">${all.length ? headline(S) : 'Open a record and choose “Put it on”. Each play is logged here, and this page fills in with what you actually listen to.'}</p></div>
      ${onRec ? `<a class="on-now" href="#/spin/${esc(onRec.id)}">${coverImg(onRec, { size: 'sm', alt: '' })}<div><span>On the turntable</span><b>${esc(onRec.album)}</b></div>${icon('chevron-right', 18)}</a>` : ''}
      ${years.length ? `<div class="toolbar"><div class="seg" role="group" aria-label="Year"><button data-year="all" class="${year === 'all' ? 'on' : ''}">All time</button>${years.map((y) => `<button data-year="${y}" class="${String(y) === year ? 'on' : ''}">${y}</button>`).join('')}</div>
        ${mine && favCount() ? `<a class="btn ghost" href="#/records?fav=1">${icon('heart', 16)}${plural(favCount(), 'favourite')}</a>` : ''}</div>` : ''}
      ${all.length ? `<div class="tiles">
        ${tile('Plays', S.plays, plural(S.records.length, 'different record'))}
        ${tile('Time at the turntable', `${hours(S.sec)}<small>hrs</small>`, S.plays ? `about ${fmtDuration(S.sec / Math.max(1, S.known))} a play` : '')}
        ${tile('Longest run', plural(S.streak, 'day'), 'in a row with a record on')}
        ${tile('Biggest day', biggest ? plural(biggest[1], 'play') : '–', biggest ? fmtDay(Date.parse(`${biggest[0]}T12:00`)) : '')}
        ${tile('Of the shelf', `${Math.round((keys.filter((k) => everPlayed.has(k)).length / keys.length) * 100)}<small>%</small>`, `${unplayed.length} not played yet`)}
      </div>
      <section class="panel heat-panel"><h2>${year === 'all' ? 'The last year' : year}</h2><p class="sub">Each square is a day. Stronger colour means more records.</p>${heatmap(year === 'all' ? null : +year, year === 'all' ? summarise(all, m).days : S.days)}</section>
      <div class="panels">
        <section class="panel"><h2>Most played</h2><ol class="rank">${S.records.slice(0, 8).map((x) => `<li><a href="#/record/${esc(x.rec.id)}">${coverImg(x.rec, { size: 'sm', alt: '' })}<div><b>${esc(x.rec.album)}</b><span>${esc(x.rec.artist)}</span></div><em>${x.n}</em></a></li>`).join('') || '<li class="note">None in this year.</li>'}</ol></section>
        <section class="panel"><h2>Artists and genres</h2>${bars(S.artists.map(([n, v]) => ({ href: `#/artist/${m.artistByName.get(n).id}`, label: esc(n), v })))}
          <div class="bars-gap"></div>${bars(S.families.map(([f, v]) => ({ href: `#/records?family=${f}`, label: `${familyDot(f)}${esc(FAMILY[f].name)}`, v })))}</section>
      </div>
      <section class="panel"><h2>The log</h2><ul class="log">${list.slice(0, logSize).map((p) => { const x = byKey.get(p.k); return `<li>${x ? `<a href="#/record/${esc(x.id)}">${coverImg(x, { size: 'sm', alt: '' })}<div><b>${esc(x.album)}</b><span>${esc(x.artist)}</span></div></a>` : `<div class="gone"><b>${esc(p.k)}</b><span>No longer in the collection</span></div>`}
          <time datetime="${new Date(p.at).toISOString()}">${fmtDay(p.at)}</time>${mine ? `<button class="icon-btn ghost" data-unplay="${esc(p.id)}" aria-label="Remove this play">${icon('x', 15)}</button>` : ''}</li>`; }).join('')}</ul>
        ${list.length > logSize ? `<button class="btn" data-more-log>Show more</button>` : ''}</section>` : ''}
      ${unplayed.length && all.length ? `<h2 class="group-h">Not played yet <span>${unplayed.length}</span></h2><div class="grid">${shuffled(unplayed).slice(0, 6).map(recordCard).join('')}</div>` : ''}
      ${mine ? `<div class="panels own-panels">
        <section class="panel" data-stylus>${stylusHTML(all)}</section>
        <section class="panel"><h2>Where this is kept</h2>
          <label class="switch"><input type="checkbox" data-sync ${syncOn() ? 'checked' : ''}> Share across my devices</label>
          <p class="note">${syncOn() ? "Plays, favourites and your wishlist are saved in the site's GitHub repository. It's public, so visitors can see them." : "Plays, favourites and your wishlist stay in this browser only. Sharing saves them in the site's GitHub repository, which is public: visitors could see them, and turning it off later doesn't erase what was already saved."}</p>
          <p class="note" data-sync-state></p>
          <div class="modal-actions start"><button class="btn small" data-export>${icon('download', 15)}Back up</button>
            <label class="btn small">${icon('upload', 15)}Restore<input type="file" accept="application/json,.json" hidden data-import></label></div></section>
      </div>` : ''}
    </div>`;
    off?.();
    off = wirePlayButtons(el.firstElementChild, m);
    drawSync();
  }

  let order = null; // a stable shuffle, so the picks don't jump on every redraw
  const shuffled = (recs) => { order ||= new Map(m.records.map((x) => [x.id, Math.random()])); return recs.slice().sort((a, b) => order.get(a.id) - order.get(b.id)); };

  function headline(S) {
    if (!S.records.length) return `${plural(S.plays, 'play')} so far.`;
    const [a] = S.artists;
    const first = S.records[0];
    return `${plural(S.plays, 'play')} of ${plural(S.records.length, 'record')}.${first.n > 1 ? ` <b>${esc(first.rec.album)}</b> went on most, ${first.n} times.` : ''}${a[1] > 1 ? ` The most-played artist is <b>${esc(a[0])}</b>.` : ''}`;
  }

  function stylusHTML(all) {
    const st = stylus();
    if (editStylus || !st) {
      return `<h2>Stylus</h2><p class="sub">Track how many hours are on your needle, so you know when to replace it.</p>
        <form data-stylus-form><div class="row2">
          <label class="field"><span>Name</span><input name="name" value="${esc(st?.name || '')}" placeholder="e.g. Ortofon 2M Blue"></label>
          <label class="field"><span>Fitted on</span><input type="date" name="since" required value="${dayKey(st?.since || Date.now())}" max="${dayKey(Date.now())}"></label>
          <label class="field"><span>Hours already on it</span><input type="number" name="before" min="0" step="1" value="${st?.before || 0}"></label>
          <label class="field"><span>Replace after (hours)</span><input type="number" name="life" min="1" step="1" value="${st?.life || 800}"></label></div>
          <p class="note">Check the maker's rating. Many are rated somewhere from 300 to 1,000 hours.</p>
          <div class="modal-actions start"><button class="btn primary small">Save</button>${st ? '<button type="button" class="btn small" data-stylus-cancel>Cancel</button>' : ''}</div></form>`;
    }
    const h = stylusHours(st, all, m), pct = Math.min(1, h / st.life);
    return `<h2>Stylus</h2><p class="sub">${esc(st.name || 'Your stylus')}, fitted ${fmtDay(st.since)}</p>
      <div class="stylus-n"><b>${Math.round(h)}</b> of ${st.life} hours</div><div class="spin-bar"><span style="transform:scaleX(${pct})"></span></div>
      <p class="note">${pct >= 1 ? 'Past its rated life. Time for a new one.' : pct > 0.85 ? 'Getting close. Worth ordering the next one.' : `About ${Math.round(st.life - h)} hours to go.`}</p>
      <div class="modal-actions start"><button class="btn small" data-stylus-edit>Change</button><button class="btn small" data-stylus-new>I fitted a new one</button></div>`;
  }

  function drawSync() {
    const n = el.querySelector('[data-sync-state]');
    if (!n) return;
    const s = syncStatus();
    n.className = s.state === 'error' ? 'warn' : 'note';
    n.textContent = !syncOn() ? '' : s.state === 'saving' ? 'Syncing…' : s.state === 'error' ? `Couldn't sync: ${s.error}` : s.state === 'saved' ? 'Up to date.' : '';
  }

  const onClick = (e) => {
    const t = e.target;
    const q = (s) => t.closest(s);
    try {
      if (q('[data-year]')) { year = q('[data-year]').dataset.year; logSize = 12; history.replaceState(history.state, '', `#/listening${year === 'all' ? '' : `?year=${year}`}`); render(); }
      else if (q('[data-more-log]')) { logSize += 40; render(); }
      else if (q('[data-unplay]')) {
        const p = plays().find((x) => x.id === q('[data-unplay]').dataset.unplay);
        if (!p) return;
        removePlay(p.id);
        toast('Play removed.', 5000, { label: 'Undo', run: () => logPlay(p.k, p.at) });
      }
      else if (q('[data-stylus-edit]')) { editStylus = true; render(); }
      else if (q('[data-stylus-cancel]')) { editStylus = false; render(); }
      else if (q('[data-stylus-new]')) { const st = stylus(); setStylus({ name: st.name, life: st.life, since: Date.now(), before: 0 }); toast('Counting from zero.'); }
      else if (q('[data-export]')) {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([exportDiary()], { type: 'application/json' }));
        a.download = `listening-${dayKey(Date.now())}.json`;
        a.click();
      }
    } catch (err) { toast(err.message, 6000); }
  };
  const onChange = async (e) => {
    if (e.target.matches('[data-sync]')) { setSync(e.target.checked); render(); }
    else if (e.target.matches('[data-import]')) {
      const f = e.target.files[0];
      if (!f) return;
      try { importDiary(await f.text()); toast('Restored.'); } catch (err) { toast(err instanceof SyntaxError ? "That file isn't a listening backup." : err.message, 6000); }
    }
  };
  const onSubmit = (e) => {
    if (!e.target.matches('[data-stylus-form]')) return;
    e.preventDefault();
    const f = new FormData(e.target);
    editStylus = false;
    try { setStylus({ name: f.get('name').trim(), since: Date.parse(`${f.get('since')}T00:00`), before: +f.get('before') || 0, life: +f.get('life') || 800 }); } catch (err) { toast(err.message, 6000); }
  };
  el.addEventListener('click', onClick);
  el.addEventListener('change', onChange);
  el.addEventListener('submit', onSubmit);
  let off = null;
  let shown = '';
  // Redraw when plays change, but not for every "Syncing…" (it would interrupt typing).
  const offDiary = onDiary(() => { const now = exportDiary(); if (now === shown) return drawSync(); shown = now; render(); });
  shown = exportDiary();
  render();
  syncNow();
  document.title = "Listening · Kevin's Collection";
  return () => { offDiary(); off?.(); el.removeEventListener('click', onClick); el.removeEventListener('change', onChange); el.removeEventListener('submit', onSubmit); };
}

const tile = (k, v, s) => `<div class="tile"><div class="k">${k}</div><div class="v">${v}</div><div class="s">${s}</div></div>`;

function bars(rows) {
  const max = Math.max(1, ...rows.map((x) => x.v));
  return `<ul class="bars">${rows.map((x) => `<li><a href="${x.href}"><span>${x.label}</span><i style="--w:${(x.v / max) * 100}%"></i><em>${x.v}</em></a></li>`).join('')}</ul>`;
}

/** A square per day: a calendar year, or the 53 weeks up to today. */
function heatmap(year, days) {
  const today = new Date(); today.setHours(12, 0, 0, 0);
  const end = year ? new Date(year, 11, 31, 12) : today;
  const start = year ? new Date(year, 0, 1, 12) : new Date(today.getFullYear(), today.getMonth(), today.getDate() - 364, 12);
  const first = new Date(start.getFullYear(), start.getMonth(), start.getDate() - start.getDay(), 12);
  const cells = [], months = [];
  let col = 0;
  for (const d = new Date(first); d <= end; d.setDate(d.getDate() + 1)) {
    col = Math.floor(cells.length / 7);
    if (d < start) { cells.push('<i class="off"></i>'); continue; }
    if (d.getDate() === 1) months.push([col, d.toLocaleDateString(undefined, { month: 'short' })]);
    const n = d > today ? 0 : days.get(dayKey(d)) || 0;
    cells.push(`<i data-n="${Math.min(4, n)}"${n ? ` title="${fmtDay(d)}: ${plural(n, 'play')}"` : ''}></i>`);
  }
  return `<div class="heat-scroll"><div class="heat" style="--cols:${col + 1}" role="img" aria-label="Plays per day. The log below lists each one."><div class="heat-months">${months.map(([c, n]) => `<span style="grid-column:${c + 1}">${n}</span>`).join('')}</div><div class="heat-cells">${cells.join('')}</div></div></div>
    <div class="heat-key"><span>None</span>${[0, 1, 2, 3, 4].map((n) => `<i data-n="${n}"></i>`).join('')}<span>4 or more</span></div>`;
}
