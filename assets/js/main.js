import { loadCollection, loadAlbumInfo, buildModel, fold2, locationLabel, parseCSV, toCSV, artURL } from './data.js';
import { mountPlayerBar, onAudio, onProgress, state as audioState } from './audio.js';
import { esc, coverImg, toast, icon, transition, loadD3, setAmbient } from './ui.js';
import { markSeen } from './seen.js';
import { pendingOps, onOpsChange, saveOps, hasToken, undoOp, autoSaveOn, applyOps as applyOpsLocal } from './github.js';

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
  discover: () => import('./views/discover.js'),
  discogs: () => import('./views/discogs.js'),
};
const needsD3 = new Set(['stats', 'connections']);

const shelfEl = document.getElementById('view-shelf');
const pageEl = document.getElementById('view-page');
let shelf = null;          // the 3D view stays alive once created
let shelfModule = null;
let pageCleanup = null;
let lastBase = null;       // the route behind the record drawer
let pageKey = '';

function parseHash() {
  const raw = location.hash.replace(/^#\/?/, '');
  const [path, qs] = raw.split('?');
  const parts = path.split('/').filter(Boolean).map(decodeURIComponent);
  return { name: parts[0] || 'shelf', parts, params: new URLSearchParams(qs || '') };
}

// The landing page is the shelf: start fetching three.js while the collection loads.
if (parseHash().name === 'shelf') shelfModule = import('./views/shelf.js');

async function route(force = false) {
  const r = parseHash();
  if (!searchEl.hidden) closeSearch();
  if (r.name === 'random') {
    // Pick any record and pull it out of its cubby (the wall disc opens its page).
    const pool = app.model.records;
    const rec = pool[Math.floor(Math.random() * pool.length)];
    location.replace(/^[1-8]$/.test(rec.location) ? `#/shelf/${rec.location}/${rec.id}` : `#/record/${rec.id}`);
    return;
  }
  if (r.name === 'add') {
    // Home-screen shortcut and the + button: the Edit page with Add open.
    location.replace('#/edit');
    const { openAdd } = await import('./views/edit.js');
    openAdd(app, { scan: r.params.has('scan') });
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

function setNav(name) {
  const section = name === 'artist' ? 'artists' : name === 'genre' ? 'genres' : name;
  document.querySelectorAll('[data-nav]').forEach((a) => {
    const on = a.dataset.nav === section;
    a.classList.toggle('active', on);
    if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
  document.body.dataset.view = name;
  moreSheet.hidden = true;
}

async function showBase(r, force) {
  if (r.name === 'shelf') {
    if (!shelf) {
      setNav('shelf');
      pageEl.hidden = true;
      if (pageCleanup) { pageCleanup(); pageCleanup = null; pageKey = ''; }
      shelfEl.hidden = false;
      const mod = await (shelfModule ||= import('./views/shelf.js'));
      shelf = await mod.createShelf(shelfEl, app);
    } else {
      if (force) shelf.setModel(app.model);
      if (!pageEl.hidden) {
        await transition(() => {
          setNav('shelf');
          pageEl.hidden = true;
          if (pageCleanup) { pageCleanup(); pageCleanup = null; pageKey = ''; }
          shelfEl.hidden = false;
          shelf.show(r.parts.slice(1), r.params);
        }).updateCallbackDone;
        document.title = "Shelf · Kevin's Collection";
        return;
      }
      setNav('shelf');
    }
    shelf.show(r.parts.slice(1), r.params);
    document.title = "Shelf · Kevin's Collection";
    return;
  }
  const key = `${r.name}/${r.parts.slice(1).join('/')}?${r.params}#${app.version}`;
  if (key === pageKey && !force && !pageEl.hidden) return;
  const loader = views[r.name];
  if (!loader) { app.go('#/'); return; }
  const [mod] = await Promise.all([loader(), needsD3.has(r.name) ? loadD3() : null]);
  // Same page, new query (e.g. typing in a filter): let the view update in place.
  if (pageCleanup?.update && pageKey.split('?')[0] === key.split('?')[0] && !force && !pageEl.hidden) {
    pageKey = key;
    pageCleanup.update(r);
    return;
  }
  const fromShelf = pageEl.hidden;
  await transition(async () => {
    setNav(r.name);
    shelf?.hide();
    shelfEl.hidden = true;
    pageEl.hidden = false;
    if (pageCleanup) pageCleanup();
    pageEl.innerHTML = '';
    pageKey = key;
    pageCleanup = (await mod.mount(pageEl, app, r)) || null;
    if (!r.params.toString() || fromShelf) window.scrollTo(0, 0);
  }).updateCallbackDone;
}

// ------------------------------------------------------------------ record drawer
const drawer = document.getElementById('drawer');
const panel = drawer.querySelector('.drawer-panel');
let drawerCleanup = null;
let lastFocus = null;
let lastCover = null; // the cover that was clicked, so it can grow into the drawer

document.addEventListener('pointerdown', (e) => {
  const a = e.target.closest('a[href^="#/record/"]');
  lastCover = a?.querySelector('img') || null;
}, { capture: true });

async function openDrawer(id) {
  const rec = app.model.byId.get(id);
  if (!rec) { toast('That record is not in the collection any more.'); return closeDrawer(); }
  const { renderRecord } = await import('./views/record.js');
  const wasOpen = drawer.classList.contains('open');
  if (!wasOpen) lastFocus = document.activeElement;
  const from = lastCover && lastCover.isConnected && !panel.contains(lastCover) && lastCover.getBoundingClientRect().width > 0 ? lastCover : null;
  lastCover = null;
  const render = () => {
    setAmbient(rec);
    if (drawerCleanup) drawerCleanup();
    if (from) from.style.viewTransitionName = '';
    drawerCleanup = renderRecord(panel, app, rec);
    drawer.classList.add('open');
    drawer.setAttribute('aria-hidden', 'false');
    document.body.classList.add('drawer-open');
    panel.scrollTop = 0;
    const hero = panel.querySelector('.rd-cover');
    if (from && hero) hero.style.viewTransitionName = 'rec-cover';
  };
  if (from && !wasOpen && document.startViewTransition) {
    from.style.viewTransitionName = 'rec-cover';
    drawer.classList.add('vt');
    const t = transition(render, { types: ['open-record'] });
    t.finished.finally(() => {
      drawer.classList.remove('vt');
      panel.querySelector('.rd-cover')?.style.removeProperty('view-transition-name');
      from.style.viewTransitionName = '';
    });
    await t.updateCallbackDone;
  } else render();
  panel.focus({ preventScroll: true });
  document.title = `${rec.album} · ${rec.artist}`;
  markSeen(rec.id);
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
  document.body.classList.add('search-open');
  input.value = q;
  runSearch();
  input.focus();
}
function closeSearch() { searchEl.hidden = true; document.body.classList.remove('search-open'); }

function runSearch() {
  const m = app.model;
  const q = fold2(input.value.trim());
  const words = q.split(/\s+/).filter(Boolean);
  items = [];
  if (!words.length) {
    const recent = m.records.filter((r) => r.added).sort((a, b) => b.added.localeCompare(a.added) || b.idx - a.idx).slice(0, 5);
    items = recent.map((r) => recordItem(r));
    results.innerHTML = `<div class="sr-group">Recently added</div>` + items.map(itemHTML).join('');
    sel = 0;
    return;
  }
  const recs = m.records.filter((r) => words.every((w) => r.search.includes(w)))
    .map((r) => ({ r, s: (fold2(r.album).startsWith(q) ? 3 : 0) + (fold2(r.artist).startsWith(q) ? 2 : 0) + (fold2(`${r.artist} ${r.album}`).includes(q) ? 1 : 0) }))
    .sort((a, b) => b.s - a.s).slice(0, 8).map((x) => x.r);
  const arts = m.artists.filter((a) => words.every((w) => fold2(a.name).includes(w))).slice(0, 4);
  const gens = m.genres.filter((g) => words.every((w) => g.name.includes(w))).slice(0, 4);
  items = [
    ...recs.map(recordItem),
    ...arts.map((a) => ({ type: 'artist', href: `#/artist/${a.id}`, html: `<span class="sr-icon round">${a.picture ? `<img src="${esc(a.picture)}" alt="" loading="lazy" data-alt="${esc(artURL(a.records[0].small || a.records[0].thumb))}" onerror="this.onerror=null;this.src=this.dataset.alt">` : icon('mic-vocal', 18)}</span><div><b>${esc(a.name)}</b><span>Artist · ${a.records.length} record${a.records.length > 1 ? 's' : ''}</span></div>` })),
    ...gens.map((g) => ({ type: 'genre', href: `#/genre/${g.id}`, html: `<span class="sr-icon">${icon('tags', 18)}</span><div><b>${esc(g.name)}</b><span>Genre · ${g.records.length} records</span></div>` })),
  ];
  sel = 0;
  results.innerHTML = items.length ? items.map(itemHTML).join('') : `<div class="sr-empty">Nothing matches “${esc(input.value)}”.</div>`;
}
const recordItem = (r) => ({ type: 'record', r, href: `#/record/${r.id}`, html: `${coverImg(r, { size: 'sm', lazy: false, alt: '' })}<div><b>${esc(r.album)}</b><span>${esc(r.artist)}${r.year ? ' · ' + r.year : ''} · ${locationLabel(r.location)}</span></div>` });
const itemHTML = (it, i) => `<a class="sr-item${i === 0 ? ' sel' : ''}" role="option" href="${it.href}" data-i="${i}">${it.html}${it.type === 'record' && /^[1-8]$/.test(it.r.location) ? `<button class="sr-shelf" data-shelf="${it.r.id}" title="Find it on the shelf">${icon('map-pin', 14)}<span>Shelf</span></button>` : ''}</a>`;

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
document.querySelectorAll('[data-search]').forEach((b) => (b.onclick = () => openSearch()));
app.openSearch = openSearch;

// "More" sheet on phones (sections that don't fit in the tab bar)
const moreSheet = document.getElementById('moreSheet');
document.querySelector('[data-more]')?.addEventListener('click', (e) => { e.stopPropagation(); moreSheet.hidden = !moreSheet.hidden; });
document.addEventListener('click', (e) => { if (!moreSheet.hidden && !moreSheet.contains(e.target)) moreSheet.hidden = true; });

document.addEventListener('keydown', (e) => {
  const typing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName) || document.activeElement?.isContentEditable;
  if ((e.key === '/' && !typing) || (e.key === 'k' && (e.metaKey || e.ctrlKey))) { e.preventDefault(); openSearch(); }
  else if (e.key === 'Escape' && !searchEl.hidden) closeSearch();
  else if (e.key === 'Escape' && drawer.classList.contains('open')) closeDrawer();
});

// ------------------------------------------------------------------ saving edits
// With a token connected and auto-save on (the default), every add, move or
// edit is committed a moment after it's made; the deploy workflow then puts it
// on the live site. Without one, changes wait here until saved by hand.
const pendingBar = document.getElementById('pendingBar');
let saving = false;
let saveTimer = 0;
let saveError = '';
const autoSaving = () => hasToken() && autoSaveOn();

function renderPending() {
  const ops = pendingOps();
  const show = ops.length || saving;
  pendingBar.hidden = !show;
  document.body.classList.toggle('has-pending', !!show);
  document.body.classList.toggle('editor', hasToken());
  document.body.classList.toggle('discogs', !!localStorage.getItem('rc.discogsToken'));
  pendingBar.classList.toggle('auto', autoSaving() && !saveError);
  if (!show) return;
  if (autoSaving() && !saveError) {
    pendingBar.innerHTML = `<span class="pb-count"><span class="spin" aria-hidden="true"></span>Saving ${ops.length > 1 ? `${ops.length} changes` : 'your change'}…</span>
      ${saving ? '' : `<button class="btn ghost small" data-undo>${icon('undo-2', 15)}Undo</button>`}`;
    return;
  }
  pendingBar.innerHTML = `<span class="pb-count">${saveError ? `<span class="warn">${esc(saveError)}</span>` : `<b>${ops.length}</b> unsaved change${ops.length > 1 ? 's' : ''}`}</span>
    <button class="btn ghost small" data-undo>${icon('undo-2', 15)}Undo</button>
    <a class="btn ghost small" href="#/edit">Review</a>
    <button class="btn small primary" data-save>${hasToken() ? (saveError ? 'Try again' : 'Save to GitHub') : 'Connect GitHub to save'}</button>`;
}

async function saveNow() {
  if (saving || !hasToken() || !pendingOps().length) return;
  clearTimeout(saveTimer);
  saving = true;
  saveError = '';
  renderPending();
  try {
    const res = await saveOps(parseCSV, toCSV, () => {});
    saving = false;
    if (res) {
      toast(`Saved. It'll be live on the site in about a minute.`, 5000);
      watchLive(res.csv);
      const p = parseCSV(res.csv);
      const enriched = await loadAlbumInfo();
      app.model = buildModel(applyPending(p.rows), enriched, p.head);
      app.version++;
      route(true);
    }
  } catch (err) {
    saving = false;
    saveError = navigator.onLine === false ? "You're offline. Changes will save when you're back." : `Couldn't save: ${err.message}`;
  }
  renderPending();
  if (pendingOps().length && autoSaving() && !saveError) scheduleSave();
}
const applyPending = (rows) => applyOpsLocal(rows, pendingOps());
function scheduleSave(ms = 1500) {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, ms);
}
window.addEventListener('online', () => { if (saveError && autoSaving()) { saveError = ''; saveNow(); } });

// Tell the person when the deployed site has caught up with what they saved.
let liveWatch = 0;
function watchLive(csv) {
  const want = csv.replace(/^\uFEFF/, '').trim();
  const started = Date.now();
  const id = ++liveWatch;
  const check = async () => {
    if (id !== liveWatch || Date.now() - started > 6 * 60e3) return;
    try {
      const live = await fetch(`/_data/collection.csv?live=${Date.now()}`, { cache: 'no-store' }).then((r) => r.text());
      if (live.replace(/^\uFEFF/, '').trim() === want) { toast('Your change is live on the site.', 4000); return; }
    } catch { /* keep trying */ }
    setTimeout(check, 15000);
  };
  setTimeout(check, 30000);
}

pendingBar.addEventListener('click', async (e) => {
  if (e.target.closest('[data-undo]')) { clearTimeout(saveTimer); undoOp(); return; }
  if (!e.target.closest('[data-save]')) return;
  if (!hasToken()) return app.go('#/edit');
  saveError = '';
  saveNow();
});
onOpsChange(async (ops) => {
  if (ops.length && autoSaving() && !saving) scheduleSave();
  renderPending();
  if (!saving) await app.reload();
});
app.saveNow = saveNow;

// ------------------------------------------------------------------ start
mountPlayerBar(document.getElementById('playerBar'), app.go);
// Whatever is playing tints the page, unless a record is open in front of it.
// A soundbite listened to for a while counts as interest (flipping past one doesn't).
let lastHeard = null;
onProgress((p, t) => { const s = audioState(); if (t > 12 && s.rec && s.rec.id !== lastHeard) { lastHeard = s.rec.id; markSeen(s.rec.id); } });
onAudio((s) => {
  if (s.rec && s.playing && !drawer.classList.contains('open')) setAmbient(s.rec);
});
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
  await route();
  document.body.classList.add('ready');
})();
