// The Discogs page: your Discogs account next to the collection here. Link
// records to their Discogs releases, add what's missing on either side, keep a
// wantlist, and see what the collection is worth (live, never stored).
import { esc, icon, toast, coverImg, plural } from '../ui.js';
import { pushOps, hasToken } from '../github.js';
import { toCSV } from '../data.js';
import {
  hasDiscogs, me, collection, matchCollection, addToCollection, wantlist, addWant, removeWant,
  collectionValue, getRelease, releaseToHit, ATTRIBUTION,
} from '../discogs.js';
import { pickPressing } from '../pressing.js';
import { openAdd } from './edit.js';

// Your collection and wantlist, kept for a few minutes so the page can redraw
// after each change without asking Discogs again. (No prices in here.)
const cache = { items: null, wants: null, at: 0 };
const fresh = () => Date.now() - cache.at < 5 * 60e3;
const forget = (what) => { cache[what] = null; };

const FILL = ['Label', 'Catalog#', 'Format', 'Country', 'Pressed'];
/** The edit that links a record to a release: the id always, other details only where the record has none. */
function linkOp(rec, hit) {
  const row = { Discogs: String(hit.id) };
  for (const k of FILL) if (hit.details[k] && !rec.row[k]) row[k] = hit.details[k];
  if (hit.details.Barcode && !rec.row.Barcode) row.Barcode = hit.details.Barcode;
  return { t: 'edit', key: rec.key, copy: rec.copy, row };
}
const hasId = (rec) => /^\d+$/.test(rec.row.Discogs || '');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function mount(el, app) {
  if (!hasDiscogs()) {
    el.innerHTML = `<div class="page"><div class="page-head"><div class="kicker">Discogs</div><h1>Connect Discogs first</h1>
      <p class="lede">Add your Discogs token on the Edit page to sync your collection, keep a wantlist and pick exact pressings.</p>
      <a class="btn primary" href="#/edit">Go to the Edit page</a></div></div>`;
    return () => {};
  }
  let alive = true;
  el.innerHTML = `<div class="page dg-page">
    <div class="page-head"><div class="kicker">${icon('disc-album', 14)}Your Discogs account</div><h1>Discogs</h1>
      <p class="lede">Your records here, next to your Discogs collection. Link each record to the pressing you own, add what's missing on either side, and keep a wantlist.</p></div>
    <section class="panel dg-account" data-account><span class="spin" aria-hidden="true"></span> Connecting…</section>
    <section class="panel" data-sync><h2>Your collection on Discogs</h2><div data-sync-out><p class="sub"><span class="spin" aria-hidden="true"></span> Comparing with your Discogs collection…</p></div></section>
    <section class="panel" data-wants><div class="dg-sec-head"><h2>Wantlist</h2><button class="btn small" data-want-add>${icon('heart', 15)}Add to wantlist</button></div><div data-want-out><p class="sub"><span class="spin" aria-hidden="true"></span> Loading…</p></div></section>
    <section class="panel"><h2>Spreadsheet for Discogs</h2>
      <p class="sub">Discogs can also import a spreadsheet (Collection → Import). This one has every record, with its release, catalog number and format where they're known.</p>
      <button class="btn" data-export>${icon('download', 16)}Download for Discogs import</button></section>
    <p class="note dg-attr">${ATTRIBUTION}</p>
  </div>`;
  const $ = (s) => el.querySelector(s);
  const editable = hasToken();

  // ---- account
  (async () => {
    try {
      const u = await me();
      if (!alive) return;
      $('[data-account]').innerHTML = `
        ${u.avatar ? `<img class="dg-avatar" src="${esc(u.avatar)}" alt="">` : ''}
        <div class="dg-who"><b>${esc(u.username)}</b><a class="more" href="https://www.discogs.com/user/${encodeURIComponent(u.username)}/collection" target="_blank" rel="noopener">Open on Discogs${icon('arrow-up-right', 14)}</a></div>
        <div class="dg-value" data-value><button class="btn small" data-show-value>What's it worth?</button></div>`;
    } catch (e) { if (alive) $('[data-account]').innerHTML = `<p class="warn">${esc(e.message)}</p>`; }
  })();

  // ---- compare
  async function compare() {
    const out = $('[data-sync-out]');
    let items;
    try {
      if (!cache.items || !fresh()) { cache.items = await collection(); cache.at = Date.now(); }
      items = cache.items;
    } catch (e) { if (alive) out.innerHTML = `<p class="warn">${esc(e.message)}</p>`; return; }
    if (!alive) return;
    const recs = app.model.records;
    const { pairs, unmatchedRecords, onlyOnDiscogs } = matchCollection(recs, items);
    const toLink = pairs.filter((p) => p.rec.row.Discogs !== String(p.item.id));
    const missingWithId = unmatchedRecords.filter(hasId);
    const missingNoId = unmatchedRecords.filter((r) => !hasId(r));
    const recRow = (r, extra = '') => `<div class="dg-row-item">${coverImg(r, { size: 'sm' })}<div><b>${esc(r.album)}</b><span>${esc(r.artist)}</span></div>${extra}</div>`;
    out.innerHTML = `
      <div class="dg-stats">
        <div><b>${pairs.length}</b><span>of your ${recs.length} records are in your Discogs collection</span></div>
        <div><b>${unmatchedRecords.length}</b><span>aren't on Discogs yet</span></div>
        <div><b>${onlyOnDiscogs.length}</b><span>on Discogs aren't here</span></div>
      </div>

      ${toLink.length ? `<div class="dg-block">
        <h3>Link ${plural(toLink.length, 'match', 'matches')}</h3>
        <p class="sub">These records are in your Discogs collection. Save the Discogs release with each, which also fills in its label, catalog number and format where they're blank.</p>
        <div class="dg-list">${toLink.map((p, i) => `<label class="dg-row-item check"><input type="checkbox" checked data-link="${i}">${coverImg(p.rec, { size: 'sm' })}<div><b>${esc(p.rec.album)}</b><span>${esc(p.rec.artist)}</span><span class="det">${esc([p.item.details.Label, p.item.details['Catalog#'], p.item.format, p.item.year].filter(Boolean).join(' · '))}</span></div></label>`).join('')}</div>
        <button class="btn primary" data-link-go ${editable ? '' : 'disabled'}>${icon('link', 16)}Link these records</button>
      </div>` : ''}

      ${unmatchedRecords.length ? `<div class="dg-block">
        <h3>Not in your Discogs collection yet</h3>
        ${missingWithId.length ? `<p class="sub">${plural(missingWithId.length, 'record has', 'records have')} a Discogs release saved: add ${missingWithId.length === 1 ? 'it' : 'them'} to your Discogs collection in one go.</p>
          <div class="dg-list">${missingWithId.map((r) => recRow(r, `<button class="btn small" data-add-dg="${esc(r.id)}">${icon('plus', 14)}Add</button>`)).join('')}</div>
          <button class="btn primary" data-add-all>${icon('upload', 16)}Add ${plural(missingWithId.length, 'record')} to Discogs</button>` : ''}
        ${missingNoId.length ? `<p class="sub" style="margin-top:18px">${plural(missingNoId.length, 'record needs', 'records need')} its pressing picked first. Go through them one by one: pick the pressing that matches your copy, or skip.</p>
          <button class="btn" data-walk ${editable ? '' : 'disabled'}>${icon('library-big', 16)}Pick pressings (${missingNoId.length})</button>
          <details class="dg-more"><summary>Show them</summary><div class="dg-list">${missingNoId.map((r) => recRow(r, `<button class="btn small" data-pick="${esc(r.id)}" ${editable ? '' : 'disabled'}>Pick</button>`)).join('')}</div></details>` : ''}
      </div>` : ''}

      ${onlyOnDiscogs.length ? `<div class="dg-block">
        <h3>On Discogs, not here</h3>
        <p class="sub">In your Discogs collection but not on the site.</p>
        <div class="dg-grid2">${onlyOnDiscogs.map((x, i) => `<div class="dg-card">${x.thumb ? `<img src="${esc(x.thumb)}" alt="" loading="lazy">` : ''}<b>${esc(x.album)}</b><span>${esc(x.artist)}${x.year ? ` · ${esc(x.year)}` : ''}</span>
          <button class="btn small" data-add-site="${i}" ${editable ? '' : 'disabled'}>${icon('plus', 14)}Add to the site</button></div>`).join('')}</div>
      </div>` : ''}
      ${!editable ? '<p class="note">Connect GitHub on the Edit page to save links and add records.</p>' : ''}`;

    out.onclick = async (e) => {
      const t = e.target;
      if (t.closest('[data-link-go]')) {
        const ops = [...out.querySelectorAll('[data-link]:checked')].map((c) => { const p = toLink[+c.dataset.link]; return linkOp(p.rec, p.item); });
        if (!ops.length) return;
        try { pushOps(ops); toast(`Linked ${plural(ops.length, 'record')} to Discogs.`); } catch (err) { toast(err.message, 6000); }
      } else if (t.closest('[data-add-dg]')) {
        const b = t.closest('[data-add-dg]');
        const rec = app.model.byId.get(b.dataset.addDg);
        b.disabled = true;
        try { await addToCollection(rec.row.Discogs); b.outerHTML = `<span class="ok">${icon('check', 14)} Added</span>`; forget('items'); }
        catch (err) { b.disabled = false; toast(err.message, 6000); }
      } else if (t.closest('[data-add-all]')) {
        const b = t.closest('[data-add-all]');
        b.disabled = true;
        let n = 0;
        for (const rec of missingWithId) {
          if (!alive) return;
          b.textContent = `Adding ${n + 1} of ${missingWithId.length}…`;
          try { await addToCollection(rec.row.Discogs); n++; } catch (err) { toast(`${rec.album}: ${err.message}`, 6000); }
          await sleep(1100); // Discogs allows 60 requests a minute
        }
        forget('items');
        toast(`Added ${plural(n, 'record')} to your Discogs collection.`);
        compare();
      } else if (t.closest('[data-walk]')) {
        const ops = [];
        for (const [i, rec] of missingNoId.entries()) {
          const x = await pickPressing({ query: `${rec.artist} ${rec.album}`, title: `${i + 1} of ${missingNoId.length}: ${rec.album}`, mark: { catno: rec.row['Catalog#'] } });
          if (!x) break;
          ops.push(linkOp(rec, x));
        }
        if (ops.length) { pushOps(ops); toast(`Saved the pressing for ${plural(ops.length, 'record')}. Add them to Discogs from this page.`, 6000); }
      } else if (t.closest('[data-pick]')) {
        const rec = app.model.byId.get(t.closest('[data-pick]').dataset.pick);
        const x = await pickPressing({ query: `${rec.artist} ${rec.album}`, mark: { catno: rec.row['Catalog#'] } });
        if (x) { pushOps([linkOp(rec, x)]); toast(`Saved the pressing for ${rec.album}.`); }
      } else if (t.closest('[data-add-site]')) {
        const x = onlyOnDiscogs[+t.closest('[data-add-site]').dataset.addSite];
        let hit = x;
        try { hit = releaseToHit(await getRelease(x.id)); } catch { /* the basic details will do */ }
        openAdd(app, { hit });
      }
    };
  }

  // ---- wantlist
  async function showWants() {
    const out = $('[data-want-out]');
    try {
      if (!cache.wants) cache.wants = await wantlist();
    } catch (e) { if (alive) out.innerHTML = `<p class="warn">${esc(e.message)}</p>`; return; }
    if (!alive) return;
    const wants = cache.wants;
    out.innerHTML = wants.length ? `<div class="dg-grid2">${wants.map((x, i) => `<div class="dg-card">
        ${x.thumb ? `<img src="${esc(x.thumb)}" alt="" loading="lazy">` : ''}
        <b>${esc(x.album)}</b><span>${esc(x.artist)}${x.year ? ` · ${esc(x.year)}` : ''}</span><span class="det">${esc(x.format || '')}</span>
        <div class="dg-card-actions">
          <button class="btn small primary" data-got="${i}" ${editable ? '' : 'disabled'} title="Add it to the site and take it off the wantlist">${icon('check', 14)}Got it</button>
          <a class="btn small ghost" href="${esc(x.url)}" target="_blank" rel="noopener" aria-label="Open on Discogs">${icon('arrow-up-right', 14)}</a>
          <button class="btn small ghost" data-unwant="${i}" aria-label="Remove from wantlist">${icon('x', 14)}</button>
        </div></div>`).join('')}</div>`
      : '<p class="sub">Your wantlist is empty. Add records you\'re hunting for, and tick them off here when you find them.</p>';
  }
  $('[data-wants]').addEventListener('click', async (e) => {
    const t = e.target;
    if (t.closest('[data-want-add]')) {
      const x = await pickPressing({ title: 'Add to your wantlist' });
      if (!x) return;
      try { await addWant(x.id); forget('wants'); toast(`Added ${x.album} to your wantlist.`); showWants(); } catch (err) { toast(err.message, 6000); }
    } else if (t.closest('[data-unwant]')) {
      const x = cache.wants[+t.closest('[data-unwant]').dataset.unwant];
      try { await removeWant(x.id); forget('wants'); showWants(); toast(`Took ${x.album} off your wantlist.`); } catch (err) { toast(err.message, 6000); }
    } else if (t.closest('[data-got]')) {
      const x = cache.wants[+t.closest('[data-got]').dataset.got];
      let hit = x;
      try { hit = releaseToHit(await getRelease(x.id)); } catch { /* basic details will do */ }
      openAdd(app, {
        hit,
        onAdded: async () => {
          try { await removeWant(x.id); await addToCollection(x.id); forget('wants'); forget('items'); toast(`Moved ${x.album} from your wantlist to your Discogs collection.`, 5000); }
          catch (err) { toast(err.message, 6000); }
        },
      });
    }
  });

  // ---- value (live, shown only while the page is open)
  el.addEventListener('click', async (e) => {
    if (e.target.closest('[data-show-value]')) {
      const box = $('[data-value]');
      box.innerHTML = '<span class="spin" aria-hidden="true"></span>';
      try {
        const v = await collectionValue();
        if (!alive) return;
        box.innerHTML = `<div class="dg-worth"><span>Low <b>${esc(v.minimum)}</b></span><span>Median <b>${esc(v.median)}</b></span><span>High <b>${esc(v.maximum)}</b></span></div><small>Live from Discogs sales of the releases in your Discogs collection.</small>`;
      } catch (err) { box.innerHTML = `<span class="warn">${esc(err.message)}</span>`; }
    } else if (e.target.closest('[data-export]')) exportCSV(app);
  });

  compare();
  showWants();
  return () => { alive = false; };
}

/** Discogs' collection import format (release_id is what it matches on; catalog number + artist + title otherwise). */
function exportCSV(app) {
  const head = ['release_id', 'Catalog#', 'Artist', 'Title', 'Label', 'Format', 'Released', 'Barcode', 'CollectionFolder', 'Collection Notes'];
  const rows = app.model.records.map((r) => ({
    release_id: hasId(r) ? r.row.Discogs : '',
    'Catalog#': r.row['Catalog#'] || '',
    Artist: r.artist,
    Title: r.album,
    Label: r.row.Label || r.label || '',
    Format: r.row.Format || (r.location === '3' ? '7" Vinyl' : 'Vinyl'),
    Released: r.row.Pressed || r.year || '',
    Barcode: r.row.Barcode || '',
    CollectionFolder: 'Uncategorized',
    'Collection Notes': r.location ? `Shelf: ${/^[1-8]$/.test(r.location) ? `cubby ${r.location}` : r.location}` : '',
  }));
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([toCSV(head, rows)], { type: 'text/csv' }));
  a.download = 'collection-for-discogs.csv';
  a.click();
  toast('Downloaded. On Discogs, open Collection, then Import, and upload it.', 6000);
}
