// Every record, with search, filters, sorting, and grid or list layout.
// Cards are made once and re-used: filtering and sorting only re-orders them,
// so covers never reload while you type.
import { FAMILIES, FAMILY, fold2, fmtDuration, locationLabel, CUBBIES } from '../data.js';
import { esc, recordCard, wirePlayButtons, coverImg, playButton, familyDot, debounce, h, icon } from '../ui.js';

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
  const out = model.records.filter((r) =>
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
  const totalAll = m.records.reduce((s, x) => s + (x.durationSec || 0), 0);

  el.innerHTML = `<div class="page wide">
    <div class="page-head">
      <div class="kicker">The collection</div>
      <h1>Records</h1>
      <p class="lede" data-count></p>
    </div>
    <div class="toolbar">
      <label class="search-field-inline"><span class="sr-only">Filter records</span>${icon('search', 16)}
        <input type="search" data-q placeholder="Album, artist, genre, label, year…" autocomplete="off"></label>
      <label class="select-pill"><span>Where</span><select data-p="cubby" aria-label="Where"><option value="">Anywhere</option>${locations.map((l) => `<option value="${esc(l)}">${esc(locationLabel(l))}</option>`).join('')}</select></label>
      <label class="select-pill"><span>Genre</span><select data-p="family" aria-label="Genre family"><option value="">All genres</option>${FAMILIES.filter((f) => m.records.some((x) => x.family === f.id)).map((f) => `<option value="${f.id}">${esc(f.name)}</option>`).join('')}</select></label>
      <label class="select-pill"><span>Decade</span><select data-p="decade" aria-label="Decade"><option value="">Any decade</option>${decades.map((d) => `<option value="${d}">${d}s</option>`).join('')}</select></label>
      <label class="select-pill"><span>Sort</span><select data-p="sort" aria-label="Sort">${Object.entries(SORTS).map(([k, [n]]) => `<option value="${k}">${n}</option>`).join('')}</select></label>
      <div class="seg" role="group" aria-label="Layout">
        <button data-layout="grid" aria-label="Grid" title="Grid">${icon('layout-grid', 16)}</button><button data-layout="list" aria-label="List" title="List">${icon('list', 16)}</button>
      </div>
    </div>
    <div class="quick" role="group" aria-label="Genre family">
      <button data-fam="">All</button>
      ${FAMILIES.map((f) => ({ f, n: m.records.filter((x) => x.family === f.id).length })).filter((x) => x.n).sort((a, b) => b.n - a.n).slice(0, 7)
        .map(({ f }) => `<button data-fam="${f.id}">${familyDot(f.id)}${esc(f.name)}</button>`).join('')}
    </div>
    <div data-results></div>
  </div>`;

  const $ = (s) => el.querySelector(s);
  const results = $('[data-results]');
  const qIn = $('[data-q]');
  let params = new URLSearchParams(r.params);

  // Made on first use, then moved around rather than rebuilt.
  const cards = new Map();
  const rows = new Map();
  const cardOf = (x) => { let c = cards.get(x.id); if (!c) { c = h(recordCard(x)); cards.set(x.id, c); } return c; };
  const rowOf = (x) => {
    let row = rows.get(x.id);
    if (!row) {
      const t = document.createElement('tbody');
      t.innerHTML = `<tr data-href="#/record/${x.id}">
        <td class="t-art">${coverImg(x, { size: 'sm', alt: '' })}</td>
        <td><a href="#/record/${x.id}"><b>${esc(x.album)}</b></a></td>
        <td>${esc(x.artist)}</td><td class="num">${x.year || ''}</td>
        <td>${familyDot(x.family)} ${esc(x.tags[0] || FAMILY[x.family].name)}</td>
        <td class="num">${fmtDuration(x.durationSec)}</td><td>${esc(locationLabel(x.location))}</td>
        <td>${playButton(x, null, { cls: 'mini' })}</td></tr>`;
      row = t.firstElementChild;
      rows.set(x.id, row);
    }
    return row;
  };

  const setParam = (k, v) => {
    v ? params.set(k, v) : params.delete(k);
    const qs = params.toString();
    history.replaceState(null, '', `#/records${qs ? '?' + qs : ''}`);
    render();
  };
  qIn.addEventListener('input', debounce(() => setParam('q', qIn.value.trim()), 90));
  el.querySelectorAll('[data-p]').forEach((s) => s.addEventListener('change', () => setParam(s.dataset.p, s.value)));
  el.querySelectorAll('[data-fam]').forEach((b) => b.addEventListener('click', () => setParam('family', b.dataset.fam === params.get('family') ? '' : b.dataset.fam)));
  el.querySelectorAll('[data-layout]').forEach((b) => b.addEventListener('click', () => {
    localStorage.setItem('rc.layout', b.dataset.layout);
    render();
  }));

  function render() {
    if (qIn.value !== (params.get('q') || '') && document.activeElement !== qIn) qIn.value = params.get('q') || '';
    el.querySelectorAll('[data-p]').forEach((s) => (s.value = params.get(s.dataset.p) || (s.dataset.p === 'sort' ? 'shelf' : '')));
    el.querySelectorAll('[data-fam]').forEach((b) => { const on = b.dataset.fam === (params.get('family') || ''); b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
    const layout = localStorage.getItem('rc.layout') || 'grid';
    el.querySelectorAll('[data-layout]').forEach((b) => b.classList.toggle('on', b.dataset.layout === layout));
    const list = filterRecords(m, params);
    app.browseList = list.map((x) => x.id);
    const total = list.reduce((s, x) => s + (x.durationSec || 0), 0);
    $('[data-count]').innerHTML = list.length === m.records.length
      ? `<b>${m.records.length} records</b> by ${m.artists.length} artists${totalAll ? `, about ${fmtDuration(totalAll)} of music` : ''}.`
      : `<b>${list.length} of ${m.records.length}</b> records${total ? `, ${fmtDuration(total)}` : ''}.`;
    if (!list.length) { results.innerHTML = `<p class="empty">No records match. <a href="#/records">Clear filters</a></p>`; return; }

    const groupByCubby = (params.get('sort') || 'shelf') === 'shelf' && !params.get('q');
    const groups = groupByCubby ? group(list, (x) => x.location) : [[null, list]];
    const frag = document.createDocumentFragment();
    for (const [loc, recs] of groups) {
      if (loc != null) {
        frag.appendChild(h(`<h2 class="group-h">${esc(locationLabel(loc))} <span>${recs.length}</span>${/^\d$/.test(loc) ? ` <a href="#/shelf/${loc}" class="more">${icon('rotate-3d', 14)}Flip through in 3D</a>` : ''}</h2>`));
      }
      if (layout === 'grid') {
        const g = document.createElement('div');
        g.className = 'grid';
        for (const x of recs) g.appendChild(cardOf(x));
        frag.appendChild(g);
      } else {
        const wrap = h(`<div class="table-wrap"><table class="rtable"><thead><tr><th></th><th>Album</th><th>Artist</th><th>Year</th><th>Genre</th><th>Length</th><th>Where</th><th></th></tr></thead><tbody></tbody></table></div>`);
        const tb = wrap.querySelector('tbody');
        for (const x of recs) tb.appendChild(rowOf(x));
        frag.appendChild(wrap);
      }
    }
    results.replaceChildren(frag);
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
