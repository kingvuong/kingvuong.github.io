import { loadCollection, loadAlbumInfo, buildModel, fold2, locationLabel, parseCSV, toCSV, artURL } from './data.js';
import { mountPlayerBar, onProgress, state as audioState } from './audio.js';
import { esc, coverImg, toast, icon, transition, loadD3, trapTab, initTheme, reducedMotion } from './ui.js';
import { loadShared, onDiary, syncNow, wants, plays, addWant, canLog } from './diary.js';
import { markSeen } from './seen.js';
import { pendingOps, onOpsChange, saveOps, hasToken, undoOp, autoSaveOn, applyOps as applyOpsLocal } from './github.js';

const app = {
  model: null,
  go: (hash) => { if (location.hash !== hash) location.hash = hash; else route(); },
  /** Go somewhere without adding a step to the back button (next record, previous record). */
  swap: (hash) => { swapping = true; location.replace(hash); },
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
  spin: () => import('./views/spin.js'),
  listening: () => import('./views/listening.js'),
  wishlist: () => import('./views/wishlist.js'),
  tidy: () => import('./views/tidy.js'),
};
const needsD3 = new Set(['stats', 'connections']);

const shelfEl = document.getElementById('view-shelf');
const pageEl = document.getElementById('view-page');
let shelf = null;          // the 3D view stays alive once created
let shelfModule = null;
let pageCleanup = null;
let lastBase = null;       // the route behind the record drawer
let pageKey = '';

// ------------------------------------------------------------------ history
// Every history entry gets a number (n), so going back can restore the scroll
// position, and a depth (d): how many record pages are stacked on the page
// behind them. Closing a record steps back over exactly those. x marks a record
// opened straight from a link, with no page of ours underneath to go back to.
history.scrollRestoration = 'manual';
const scrolls = new Map();
let entry = { n: 0, d: 0, x: true, base: '' };
let entryCount = Date.now();
let swapping = false;
addEventListener('scroll', () => { if (!pageEl.hidden) scrolls.set(entry.n, scrollY); }, { passive: true });

/** Note where we are. Returns the scroll position to restore, or null for a new entry. */
function noteEntry(r) {
  const st = history.state;
  if (st?.n && 'd' in st) {
    entry = st;
    return scrolls.get(st.n) ?? 0;
  }
  const isRecord = r.name === 'record';
  const next = {
    n: ++entryCount,
    d: !isRecord ? 0 : swapping ? entry.d : entry.d + 1,
    x: isRecord && (!lastBase || (entry.d > 0 && entry.x) || (swapping && entry.x)),
    base: isRecord ? (lastBase ? baseHash(lastBase) : '') : '',
  };
  swapping = false;
  if (isRecord) scrolls.set(next.n, scrollY);
  entry = next;
  history.replaceState(next, '');
  return null;
}
const baseHash = (r) => { const qs = r.params.toString(); return `#/${r.parts.map(encodeURIComponent).join('/')}${qs ? '?' + qs : ''}`; };
const safeDecode = (s) => { try { return decodeURIComponent(s); } catch { return s; } };

function parseHash(hash = location.hash) {
  const raw = hash.replace(/^#\/?/, '');
  const [path, qs] = raw.split('?');
  const parts = path.split('/').filter(Boolean).map(safeDecode);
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
    // Wait for that step to finish: dialogs close when the page changes.
    const moved = new Promise((r) => addEventListener('hashchange', r, { once: true }));
    location.replace('#/edit');
    await moved;
    const { openAdd } = await import('./views/edit.js');
    openAdd(app, { scan: r.params.has('scan') });
    return;
  }
  const back = force === true ? scrollY : noteEntry(r);
  if (r.name === 'record') {
    // Coming back to a record whose page underneath has since changed: put that page back too.
    const under = entry.base && (!lastBase || entry.base !== baseHash(lastBase)) ? parseHash(entry.base) : null;
    if (!lastBase || under) { lastBase = under || { name: 'records', parts: ['records'], params: new URLSearchParams() }; await showBase(lastBase, force, back); }
    else if (force) await showBase(lastBase, true, back);
    return openDrawer(r.parts[1]);
  }
  closeDrawer(false);
  lastBase = r;
  await showBase(r, force, back);
}

function setNav(name) {
  const section = name === 'artist' ? 'artists' : name === 'genre' ? 'genres' : name === 'spin' ? 'listening' : name === 'tidy' ? 'edit' : name;
  document.querySelectorAll('[data-nav]').forEach((a) => {
    const on = a.dataset.nav === section;
    a.classList.toggle('active', on);
    if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    // where the row of sections doesn't fit, keep the current one in view
    if (on && a.parentElement.matches('.nav')) a.parentElement.scrollLeft = a.offsetLeft - a.parentElement.offsetLeft - 60;
  });
  document.body.dataset.view = name;
  moreSheet.hidden = true;
}

async function showBase(r, force, scroll = null) {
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
  await transition(async () => {
    setNav(r.name);
    shelf?.hide();
    shelfEl.hidden = true;
    pageEl.hidden = false;
    if (pageCleanup) pageCleanup();
    pageEl.innerHTML = '';
    pageKey = key;
    pageCleanup = (await mod.mount(pageEl, app, r)) || null;
    window.scrollTo(0, scroll || 0);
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

/** The page behind an open record can't be clicked, tabbed to or read out. The tab bar can: it stays in view on phones. */
function setBehind(on) {
  document.querySelectorAll('.topbar, #main').forEach((x) => (x.inert = on));
  shelf?.cover(on);
}

async function openDrawer(id) {
  const rec = app.model.byId.get(id);
  if (!rec) { toast('That record is not in the collection any more.'); return closeDrawer(); }
  const { renderRecord } = await import('./views/record.js');
  moreSheet.hidden = true;
  const wasOpen = drawer.classList.contains('open');
  if (!wasOpen) lastFocus = document.activeElement;
  const from = lastCover && lastCover.isConnected && !panel.contains(lastCover) && lastCover.getBoundingClientRect().width > 0 ? lastCover : null;
  lastCover = null;
  const render = () => {
    if (drawerCleanup) drawerCleanup();
    if (from) from.style.viewTransitionName = '';
    drawerCleanup = renderRecord(panel, app, rec);
    drawer.classList.add('open');
    drawer.setAttribute('aria-hidden', 'false');
    setBehind(true);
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
  setBehind(false);
  document.body.classList.remove('drawer-open');
  if (drawerCleanup) { drawerCleanup(); drawerCleanup = null; }
  if (navigate && lastBase) {
    document.title = "Kevin's Collection";
    if (entry.d > 0 && !entry.x) history.go(-entry.d); // back to the page it was opened from
    else {
      entry = { n: ++entryCount, d: 0, x: false, base: '' };
      history.replaceState(entry, '', baseHash(lastBase));
    }
  }
  lastFocus?.focus?.({ preventScroll: true });
}
app.closeDrawer = closeDrawer;
drawer.addEventListener('click', (e) => { if (e.target.closest('[data-close]')) closeDrawer(); });
drawer.addEventListener('keydown', (e) => trapTab(e, panel));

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
searchEl.addEventListener('keydown', (e) => trapTab(e, searchEl));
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
  // The wishlist is searched too, so "do I have this, or do I want it?" is one look.
  const wanted = wants().filter((x) => words.every((w) => fold2(`${x.artist} ${x.album}`).includes(w))).slice(0, 3);
  items.push(...wanted.map((x) => ({ type: 'want', href: '#/wishlist', html: `<span class="sr-icon">${icon('bookmark', 18)}</span><div><b>${esc(x.album)}</b><span>${esc(x.artist)} · On your wishlist</span></div>` })));
  sel = 0;
  results.innerHTML = items.length ? items.map(itemHTML).join('') : `<div class="sr-empty"><p>Not in the collection: “${esc(input.value.trim())}”.</p>${canLog() ? `<button type="button" class="btn small" data-sr-want>${icon('bookmark', 15)}Save to the wishlist</button>` : ''}</div>`;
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
  if (e.target.closest('[data-sr-want]')) {
    // "artist - album" is split; anything else goes in as typed, to finish on the wishlist page.
    const [a, ...b] = input.value.trim().split(/\s+[-–—]\s+/);
    try { addWant(b.length ? { artist: a, album: b.join(' - ') } : { artist: '', album: a }); } catch (err) { return toast(err.message, 6000); }
    app.go('#/wishlist');
    return closeSearch();
  }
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
// A tap anywhere else closes it. The scrim takes that tap, so it can't also land on what's underneath.
document.addEventListener('click', (e) => { if (!moreSheet.hidden && !moreSheet.contains(e.target)) moreSheet.hidden = true; });
document.querySelector('[data-more-close]').onclick = () => { moreSheet.hidden = true; };
// Tapping the tab you're already on goes back to the top of the page.
document.querySelector('.tabbar').addEventListener('click', (e) => {
  const a = e.target.closest('a');
  if (a && a.hash === location.hash) scrollTo({ top: 0, behavior: reducedMotion() ? 'auto' : 'smooth' });
});

document.addEventListener('keydown', (e) => {
  if (document.querySelector('.modal, .scanner')) return; // a dialog on top handles its own keys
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
  showDiaryLinks();
  document.body.classList.toggle('discogs', !!localStorage.getItem('rc.discogsToken'));
  pendingBar.classList.toggle('auto', autoSaving() && !saveError);
  if (!show) return;
  if (autoSaving() && !saveError) {
    pendingBar.innerHTML = `<span class="pb-count"><span class="spin" aria-hidden="true"></span>Saving ${ops.length > 1 ? `${ops.length} changes` : 'your change'}…</span>
      ${saving ? '' : `<button class="btn ghost small" data-undo>${icon('undo-2', 15)}Undo</button>`}`;
    return;
  }
  pendingBar.innerHTML = `<span class="pb-count">${saveError ? `<span class="warn">${esc(saveError)}</span>` : `<b>${ops.length}</b> unsaved<span class="wide"> change${ops.length > 1 ? 's' : ''}</span>`}</span>
    <button class="btn ghost small" data-undo>${icon('undo-2', 15)}Undo</button>
    <a class="btn ghost small" href="#/edit">Review</a>
    <button class="btn small primary" data-save>${hasToken() ? (saveError ? 'Try again' : 'Save<span class="wide"> to GitHub</span>') : 'Connect GitHub<span class="wide"> to save</span>'}</button>`;
}

/** Visitors see Listening and Wishlist only when there's something shared in them. */
function showDiaryLinks() {
  document.body.classList.toggle('has-listening', hasToken() || plays().length > 0);
  document.body.classList.toggle('has-wishlist', hasToken() || wants().length > 0);
}
onDiary(showDiaryLinks);

/** Resolves to an error message, or nothing when it worked. */
async function saveNow() {
  if (saving) return 'Already saving.';
  if (!hasToken() || !pendingOps().length) return;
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
  return saveError;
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
initTheme();
mountPlayerBar(document.getElementById('playerBar'), app.go);
// A soundbite listened to for a while counts as interest (flipping past one doesn't).
let lastHeard = null;
onProgress((p, t) => { const s = audioState(); if (t > 12 && s.rec && s.rec.id !== lastHeard) { lastHeard = s.rec.id; markSeen(s.rec.id); } });
window.addEventListener('hashchange', () => { if (app.model) route(); }); // until then the first route() below will do
(async () => {
  try {
    [app.model] = await Promise.all([loadCollection(), loadShared()]);
  } catch (e) {
    pageEl.hidden = false;
    pageEl.innerHTML = `<div class="page"><h1>Couldn't load the collection</h1><p>${esc(e.message)}</p></div>`;
    throw e;
  }
  renderPending();
  await route();
  document.body.classList.add('ready');
  syncNow();
  // Offline copy, on the published site only (its files carry a version; local ones don't).
  if ('serviceWorker' in navigator && new URL(import.meta.url).searchParams.has('v')) {
    navigator.serviceWorker.register('/sw.js').catch(() => { /* works online either way */ });
  }
})();
