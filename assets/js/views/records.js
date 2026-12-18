// Every record, with search, filters, sorting, and grid or list layout.
import { FAMILIES, FAMILY, fold2, fmtDuration, locationLabel, CUBBIES } from '../data.js';
import { esc, recordCard, wirePlayButtons, coverImg, playButton, familyDot, debounce } from '../ui.js';

const SORTS = {
  shelf: ['Shelf order', (a, b) => a.idx - b.idx],
  artist: ['Artist', (a, b) => sortName(a.artist).localeCompare(sortName(b.artist)) || (a.year || 0) - (b.year || 0)],
  album: ['Album', (a, b) => sortName(a.album).localeCompare(sortName(b.album))],
  newest: ['Newest release', (a, b) => (b.year || 0) - (a.year || 0)],
  oldest: ['Oldest release', (a, b) => (a.year || 9999) - (b.year || 9999)],
  added: ['Recently added', (a, b) => (b.added || '').localeCompare(a.added || '') || b.idx - a.idx],
  longest: ['Longest', (a, b) => (b.durationSec || 0) - (a.durationSec || 0)],
  popular: ['Most popular', (a, b) => (b.fans || 0) - (a.fans || 0)],
  obscure: ['Most obscure', (a, b) => (a.fans ?? 1e12) - (b.fans ?? 1e12)],
  color: ['Cover colour', (a, b) => colorSort(a) - colorSort(b)],
};
const sortName = (s) => fold2(s).replace(/^the /, '');
function colorSort(r) {
  const c = r.colors;
  if (!c) return 999;
  if (c.saturation < 0.12) return 400 + c.lightness * 100; // greys at the end, dark to light
  return c.hue + (1 - c.lightness) * 0.5;
}

export function filterRecords(model, p) {
  const q = fold2(p.get('q') || '').trim().split(/\s+/).filter(Boolean);
  const cubby = p.get('cubby'), fam = p.get('family'), dec = p.get('decade');
  let out = model.records.filter((r) =>
    q.every((w) => r.search.includes(w)) &&
    (!cubby || r.location === cubby) &&
    (!fam || r.family === fam) &&
    (!dec || (r.year && Math.floor(r.year / 10) * 10 === +dec)));
  const sort = SORTS[p.get('sort')] || SORTS.shelf;
  return out.slice().sort(sort[1]);
}

export function mount(el, app, r) {
  const m = app.model;
  const decades = [...new Set(m.records.map((x) => x.year && Math.floor(x.year / 10) * 10).filter(Boolean))].sort();
  const locations = [...CUBBIES.filter((c) => m.records.some((x) => x.location === c)), ...new Set(m.records.map((x) => x.location).filter((l) => !/^\d$/.test(l)))];

  el.innerHTML = `<div class="page wide">
    <div class="page-head">
      <h1>Records</h1>
      <p class="lede" data-count></p>
    </div>
    <div class="toolbar">
      <label class="field grow"><span class="sr-only">Search</span>
        <input type="search" data-q placeholder="Filter by album, artist, genre, label, year…" autocomplete="off"></label>
      <label class="field"><span>Where</span><select data-p="cubby"><option value="">Anywhere</option>${locations.map((l) => `<option value="${esc(l)}">${esc(locationLabel(l))}</option>`).join('')}</select></label>
      <label class="field"><span>Genre family</span><select data-p="family"><option value="">All</option>${FAMILIES.filter((f) => m.records.some((x) => x.family === f.id)).map((f) => `<option value="${f.id}">${esc(f.name)}</option>`).join('')}</select></label>
      <label class="field"><span>Decade</span><select data-p="decade"><option value="">Any</option>${decades.map((d) => `<option value="${d}">${d}s</option>`).join('')}</select></label>
      <label class="field"><span>Sort</span><select data-p="sort">${Object.entries(SORTS).map(([k, [n]]) => `<option value="${k}">${n}</option>`).join('')}</select></label>
      <div class="seg" role="group" aria-label="Layout">
        <button data-layout="grid" aria-label="Grid">▦</button><button data-layout="list" aria-label="List">☰</button>
      </div>
    </div>
    <div data-results></div>
  </div>`;

  const $ = (s) => el.querySelector(s);
  const results = $('[data-results]');
  const qIn = $('[data-q]');
  let params = new URLSearchParams(r.params);

  const setParam = (k, v) => {
    v ? params.set(k, v) : params.delete(k);
    const qs = params.toString();
    history.replaceState(null, '', `#/records${qs ? '?' + qs : ''}`);
    render();
  };
  qIn.addEventListener('input', debounce(() => setParam('q', qIn.value.trim()), 120));
  el.querySelectorAll('[data-p]').forEach((s) => s.addEventListener('change', () => setParam(s.dataset.p, s.value)));
  el.querySelectorAll('[data-layout]').forEach((b) => b.addEventListener('click', () => {
    localStorage.setItem('rc.layout', b.dataset.layout);
    render();
  }));

  function render() {
    qIn.value !== (params.get('q') || '') && document.activeElement !== qIn && (qIn.value = params.get('q') || '');
    el.querySelectorAll('[data-p]').forEach((s) => (s.value = params.get(s.dataset.p) || (s.dataset.p === 'sort' ? 'shelf' : '')));
    const layout = localStorage.getItem('rc.layout') || 'grid';
    el.querySelectorAll('[data-layout]').forEach((b) => b.classList.toggle('on', b.dataset.layout === layout));
    const list = filterRecords(m, params);
    app.browseList = list.map((x) => x.id);
    const total = list.reduce((s, x) => s + (x.durationSec || 0), 0);
    $('[data-count]').textContent = list.length === m.records.length
      ? `All ${m.records.length} records${total ? `, about ${fmtDuration(total)} of music` : ""}.`
      : `${list.length} of ${m.records.length} records${total ? `, ${fmtDuration(total)}` : ''}.`;
    if (!list.length) { results.innerHTML = `<p class="empty">No records match. <a href="#/records">Clear filters</a></p>`; return; }

    const groupByCubby = (params.get('sort') || 'shelf') === 'shelf' && !params.get('q');
    const groups = groupByCubby ? group(list, (x) => x.location) : [[null, list]];
    results.innerHTML = groups.map(([loc, recs]) => `
      ${loc != null ? `<h2 class="group-h">${esc(locationLabel(loc))} <span>${recs.length}</span>${/^\d$/.test(loc) ? ` <a href="#/shelf/${loc}" class="more">Flip through it in 3D</a>` : ''}</h2>` : ''}
      ${layout === 'grid'
        ? `<div class="grid">${recs.map(recordCard).join('')}</div>`
        : `<div class="table-wrap"><table class="rtable"><thead><tr><th></th><th>Album</th><th>Artist</th><th>Year</th><th>Genre</th><th>Length</th><th>Where</th><th></th></tr></thead><tbody>
          ${recs.map((x) => `<tr data-href="#/record/${x.id}">
            <td class="t-art">${coverImg(x)}</td>
            <td><a href="#/record/${x.id}"><b>${esc(x.album)}</b></a></td>
            <td>${esc(x.artist)}</td><td>${x.year || ''}</td>
            <td>${familyDot(x.family)} ${esc(x.tags[0] || FAMILY[x.family].name)}</td>
            <td>${fmtDuration(x.durationSec)}</td><td>${esc(locationLabel(x.location))}</td>
            <td>${playButton(x, null, { cls: 'mini' })}</td></tr>`).join('')}
          </tbody></table></div>`}`).join('');
  }
  results.addEventListener('click', (e) => {
    const tr = e.target.closest('tr[data-href]');
    if (tr && !e.target.closest('a,button')) app.go(tr.dataset.href);
  });
  const off = wirePlayButtons(results, m);
  render();
  const cleanup = () => off();
  cleanup.update = (nr) => { params = new URLSearchParams(nr.params); render(); };
  return cleanup;
}

function group(list, fn) {
  const m = new Map();
  for (const x of list) { const k = fn(x); if (!m.has(k)) m.set(k, []); m.get(k).push(x); }
  return [...m];
}
