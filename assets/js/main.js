import { loadCollection, buildModel, fold2, locationLabel, artURL, parseCSV, toCSV } from './data.js';
import { mountPlayerBar } from './audio.js';
import { esc, h, coverImg, toast, wirePlayButtons } from './ui.js';
import { pendingOps, onOpsChange, saveOps, hasToken, undoOp } from './github.js';

const app = {
  model: null,
  go: (hash) => { if (location.hash !== hash) location.hash = hash; else route(); },
  reload: async () => { app.model = await loadCollection(); app.version++; route(true); },
  version: 0,
};
window.__app = app; // handy for debugging in the console

const views = {
  records: () => import('./views/records.js'),
  artists: () => import('./views/artists.js'),
  artist: () => import('./views/artists.js'),
  genres: () => import('./views/genres.js'),
  genre: () => import('./views/genres.js'),
  connections: () => import('./views/connections.js'),
  stats: () => import('./views/stats.js'),
  edit: () => import('./views/edit.js'),
};

const shelfEl = document.getElementById('view-shelf');
const pageEl = document.getElementById('view-page');
let shelf = null;          // the 3D view stays alive once created
let pageCleanup = null;
let lastBase = null;       // the route behind the record drawer
let pageKey = '';

function parseHash() {
  const raw = location.hash.replace(/^#\/?/, '');
  const [path, qs] = raw.split('?');
  const parts = path.split('/').filter(Boolean).map(decodeURIComponent);
  return { name: parts[0] || 'shelf', parts, params: new URLSearchParams(qs || '') };
}

async function route(force = false) {
  const r = parseHash();
  if (r.name === 'random') {
    // Pick any record and pull it out of its cubby (the wall disc opens its page).
    const pool = app.model.records;
    const rec = pool[Math.floor(Math.random() * pool.length)];
    location.replace(/^[1-8]$/.test(rec.location) ? `#/shelf/${rec.location}/${rec.id}` : `#/record/${rec.id}`);
    return;
  }
  if (r.name === 'record') {
    if (!lastBase) await showBase({ name: 'records', parts: ['records'], params: new URLSearchParams() }, force);
    else if (force) await showBase(lastBase, true);
    return openDrawer(r.parts[1]);
  }
  closeDrawer(false);
  lastBase = r;
  await showBase(r, force);
}

async function showBase(r, force) {
  document.querySelectorAll('[data-nav]').forEach((a) => a.classList.toggle('active',
    a.dataset.nav === r.name || (r.name === 'artist' && a.dataset.nav === 'artists') || (r.name === 'genre' && a.dataset.nav === 'genres')));
  document.body.dataset.view = r.name;
  if (r.name === 'shelf') {
    pageEl.hidden = true;
    if (pageCleanup) { pageCleanup(); pageCleanup = null; pageKey = ''; }
    shelfEl.hidden = false;
    if (!shelf) {
      const mod = await import('./views/shelf.js');
      shelf = await mod.createShelf(shelfEl, app);
    } else if (force) shelf.setModel(app.model);
    shelf.show(r.parts.slice(1), r.params);
    document.title = "Shelf · Kevin's Collection";
    return;
  }
  shelf?.hide();
  shelfEl.hidden = true;
  pageEl.hidden = false;
  const key = `${r.name}/${r.parts.slice(1).join('/')}?${r.params}#${app.version}`;
  if (key === pageKey && !force) return;
  const loader = views[r.name];
  if (!loader) { app.go('#/'); return; }
  const mod = await loader();
  // Same page, new query (e.g. typing in a filter): let the view update in place.
  if (pageCleanup?.update && pageKey.split('?')[0] === key.split('?')[0] && !force) {
    pageKey = key;
    pageCleanup.update(r);
    return;
  }
  if (pageCleanup) pageCleanup();
  pageEl.innerHTML = '';
  pageKey = key;
  pageCleanup = (await mod.mount(pageEl, app, r)) || null;
  if (!r.params.toString()) window.scrollTo(0, 0);
}

// ------------------------------------------------------------------ record drawer
const drawer = document.getElementById('drawer');
const panel = drawer.querySelector('.drawer-panel');
let drawerCleanup = null;
let lastFocus = null;

async function openDrawer(id) {
  const rec = app.model.byId.get(id);
  if (!rec) { toast('That record is not in the collection any more.'); return closeDrawer(); }
  const { renderRecord } = await import('./views/record.js');
  if (drawerCleanup) drawerCleanup();
  if (!drawer.classList.contains('open')) lastFocus = document.activeElement;
  drawerCleanup = renderRecord(panel, app, rec);
  drawer.classList.add('open');
  drawer.setAttribute('aria-hidden', 'false');
  document.body.classList.add('drawer-open');
  panel.scrollTop = 0;
  panel.focus({ preventScroll: true });
  document.title = `${rec.album} · ${rec.artist}`;
}

function closeDrawer(navigate = true) {
  if (!drawer.classList.contains('open')) return;
  drawer.classList.remove('open');
  drawer.setAttribute('aria-hidden', 'true');
  document.body.classList.remove('drawer-open');
  if (drawerCleanup) { drawerCleanup(); drawerCleanup = null; }
  if (navigate && lastBase) {
    const qs = lastBase.params.toString();
    history.pushState(null, '', `#/${lastBase.parts.map(encodeURIComponent).join('/')}${qs ? '?' + qs : ''}`);
    document.title = "Kevin's Collection";
  }
  lastFocus?.focus?.({ preventScroll: true });
}
app.closeDrawer = closeDrawer;
drawer.addEventListener('click', (e) => { if (e.target.closest('[data-close]')) closeDrawer(); });

// ------------------------------------------------------------------ search
const searchEl = document.getElementById('search');
const input = document.getElementById('searchInput');
const results = document.getElementById('searchResults');
let sel = 0;
let items = [];

function openSearch(q = '') {
  searchEl.hidden = false;
  input.value = q;
  runSearch();
  input.focus();
}
function closeSearch() { searchEl.hidden = true; }

function runSearch() {
  const m = app.model;
  const q = fold2(input.value.trim());
  const words = q.split(/\s+/).filter(Boolean);
  items = [];
  if (!words.length) {
    results.innerHTML = '<div class="sr-empty">Type an album, artist, genre, label or year.</div>';
    return;
  }
  const recs = m.records.filter((r) => words.every((w) => r.search.includes(w)))
    .map((r) => ({ r, s: (fold2(r.album).startsWith(q) ? 3 : 0) + (fold2(r.artist).startsWith(q) ? 2 : 0) + (fold2(`${r.artist} ${r.album}`).includes(q) ? 1 : 0) }))
    .sort((a, b) => b.s - a.s).slice(0, 8).map((x) => x.r);
  const arts = m.artists.filter((a) => words.every((w) => fold2(a.name).includes(w))).slice(0, 4);
  const gens = m.genres.filter((g) => words.every((w) => g.name.includes(w))).slice(0, 4);
  items = [
    ...recs.map((r) => ({ type: 'record', r, href: `#/record/${r.id}`, html: `${coverImg(r, { lazy: false })}<div><b>${esc(r.album)}</b><span>${esc(r.artist)}${r.year ? ' · ' + r.year : ''} · ${locationLabel(r.location)}</span></div>` })),
    ...arts.map((a) => ({ type: 'artist', href: `#/artist/${a.id}`, html: `<span class="sr-icon">${a.picture ? `<img src="${esc(a.picture)}" alt="">` : '♪'}</span><div><b>${esc(a.name)}</b><span>Artist · ${a.records.length} record${a.records.length > 1 ? 's' : ''}</span></div>` })),
    ...gens.map((g) => ({ type: 'genre', href: `#/genre/${g.id}`, html: `<span class="sr-icon">#</span><div><b>${esc(g.name)}</b><span>Genre · ${g.records.length} records</span></div>` })),
  ];
  sel = 0;
  results.innerHTML = items.length
    ? items.map((it, i) => `<a class="sr-item${i === 0 ? ' sel' : ''}" role="option" href="${it.href}" data-i="${i}">${it.html}${it.type === 'record' && it.r.location && it.r.location !== 'Wall' ? `<button class="sr-shelf" data-shelf="${it.r.id}" title="Find it on the shelf">Find on shelf</button>` : ''}</a>`).join('')
    : `<div class="sr-empty">Nothing matches “${esc(input.value)}”.</div>`;
}

function pick(i, onShelf = false) {
  const it = items[i];
  if (!it) return;
  closeSearch();
  if (onShelf && it.type === 'record') app.go(`#/shelf/${it.r.location}/${it.r.id}`);
  else app.go(it.href);
}

input.addEventListener('input', runSearch);
input.addEventListener('keydown', (e) => {
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    sel = (sel + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % Math.max(1, items.length);
    results.querySelectorAll('.sr-item').forEach((el, i) => el.classList.toggle('sel', i === sel));
    results.querySelector('.sel')?.scrollIntoView({ block: 'nearest' });
  } else if (e.key === 'Enter') { e.preventDefault(); pick(sel, e.shiftKey); }
  else if (e.key === 'Escape') closeSearch();
});
results.addEventListener('click', (e) => {
  const s = e.target.closest('[data-shelf]');
  const a = e.target.closest('.sr-item');
  if (!a) return;
  e.preventDefault();
  pick(+a.dataset.i, !!s);
});
searchEl.addEventListener('click', (e) => { if (e.target === searchEl) closeSearch(); });
document.getElementById('searchTrigger').onclick = () => openSearch();
app.openSearch = openSearch;

document.addEventListener('keydown', (e) => {
  const typing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName) || document.activeElement?.isContentEditable;
  if ((e.key === '/' && !typing) || (e.key === 'k' && (e.metaKey || e.ctrlKey))) { e.preventDefault(); openSearch(); }
  else if (e.key === 'Escape' && !searchEl.hidden) closeSearch();
  else if (e.key === 'Escape' && drawer.classList.contains('open')) closeDrawer();
});

// ------------------------------------------------------------------ unsaved edits bar
const pendingBar = document.getElementById('pendingBar');
function renderPending() {
  const ops = pendingOps();
  pendingBar.hidden = !ops.length;
  if (!ops.length) return;
  pendingBar.innerHTML = `<span><b>${ops.length}</b> unsaved change${ops.length > 1 ? 's' : ''}</span>
    <button class="btn ghost small" data-undo>Undo last</button>
    <a class="btn ghost small" href="#/edit">Review</a>
    <button class="btn small primary" data-save>${hasToken() ? 'Save to GitHub' : 'Connect GitHub to save'}</button>`;
}
pendingBar.addEventListener('click', async (e) => {
  if (e.target.closest('[data-undo]')) { undoOp(); return; }
  if (!e.target.closest('[data-save]')) return;
  if (!hasToken()) return app.go('#/edit');
  const btn = e.target.closest('[data-save]');
  btn.disabled = true;
  try {
    const res = await saveOps(parseCSV, toCSV, (s) => (btn.textContent = s + '…'));
    toast('Saved. The live site updates in about a minute, and album info for new records fills in a few minutes after that.', 7000);
    if (res) { const p = parseCSV(res.csv); const enriched = await fetch('/data/enriched.json').then((r) => r.json()).catch(() => ({})); app.model = buildModel(p.rows, enriched, p.head); app.version++; route(true); }
  } catch (err) {
    toast(`Couldn't save: ${err.message}`, 8000);
    btn.disabled = false;
    renderPending();
  }
});
onOpsChange(async () => { renderPending(); await app.reload(); });

// ------------------------------------------------------------------ start
mountPlayerBar(document.getElementById('playerBar'), app.go);
window.addEventListener('hashchange', () => route());
(async () => {
  try {
    app.model = await loadCollection();
  } catch (e) {
    pageEl.hidden = false;
    pageEl.innerHTML = `<div class="page"><h1>Couldn't load the collection</h1><p>${esc(e.message)}</p></div>`;
    throw e;
  }
  renderPending();
  route();
})();
