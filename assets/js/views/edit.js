// Editing the collection from the site: add records, move them between cubbies,
// fix details, remove them. Changes queue up in this browser and are saved to
// GitHub in one commit.
import { CUBBIES, locationLabel, parseCSV, toCSV, PRESSING, headFor } from '../data.js';
import { esc, h, toast, coverImg, debounce, icon, trapTab } from '../ui.js';
import { renameKey } from '../diary.js';
import { fold2 } from '../data.js';
import { scanBarcode, lookupBarcode, validBarcode } from '../barcode.js';
import { hasDiscogs, setDiscogsToken, connect as connectDiscogs, me as discogsMe, ATTRIBUTION } from '../discogs.js';
import { pickPressing } from '../pressing.js';
import { jsonp } from '../audio.js';
import {
  pendingOps, pushOp, pushOps, clearOps, undoOp, describeOps, getToken, setToken, hasToken, checkToken, REPO, autoSaveOn, setAutoSave,
} from '../github.js';

/** What to say after a change: with auto-save on it's already on its way. */
const savedNote = () => (hasToken() && autoSaveOn() ? '' : " Save when you're done.");

// ------------------------------------------------------------------ the Edit page
export function mount(el, app) {
  const render = () => {
    document.body.classList.toggle('discogs', hasDiscogs());
    const ops = pendingOps();
    el.innerHTML = `<div class="page">
      <div class="page-head"><h1>Edit the collection</h1>
        <p class="lede">${hasToken() && autoSaveOn()
          ? 'Add records, move them between cubbies, or fix their details. Every change saves on its own and is live on the site about a minute later. Album info, thumbnails and colours for new records fill in a few minutes after that.'
          : 'Add records, move them between cubbies, or fix their details. Changes wait here until you save them to GitHub, which updates the live site in about a minute. Album info, thumbnails and colours for new records fill in on their own a few minutes after that.'}</p></div>

      <div class="panels">
        <section class="panel">
          <h2>Add a record</h2>
          <p class="sub">Scan the barcode or the cover with your phone's camera, search, or type it in yourself.</p>
          <div class="modal-actions" style="justify-content:flex-start;margin-top:0">
            <button class="btn primary" data-scan-add>${icon('scan-barcode', 18)}Scan a barcode</button>
            <button class="btn" data-add>${icon('plus', 18)}Add by name</button>
          </div>
        </section>
        <section class="panel">
          <h2>Move or fix a record</h2>
          <p class="sub">Open any record and choose “Edit or move”, or use the cubby buttons while flipping through the 3D shelf.</p>
          <div class="modal-actions start"><button class="btn" data-find>Find a record</button>
            <a class="btn" href="#/records?select=1">${icon('list-checks', 17)}Move several</a>
            <a class="btn" href="#/tidy">${icon('wrench', 16)}Tidy up</a></div>
        </section>
      </div>

      <section class="panel" style="margin-bottom:16px">
        <h2>Unsaved changes</h2>
        ${ops.length ? `<ul class="ops">${describeOps(ops).split('\n').filter((l) => /^(- |Add |Move |Edit |Remove )/.test(l)).map((l) => `<li>${esc(l.replace(/^- /, ''))}</li>`).join('') || `<li>${esc(describeOps(ops).split('\n')[0])}</li>`}</ul>
          <div class="modal-actions" style="justify-content:flex-start">
            <button class="btn primary" data-save ${hasToken() ? '' : 'disabled'}>Save to GitHub</button>
            <button class="btn ghost" data-undo>Undo last</button>
            <button class="btn ghost" data-csv>Download spreadsheet</button>
            <button class="btn danger" data-discard>Discard all</button>
          </div>
          <p class="note" data-status></p>` : '<p class="sub">Nothing waiting to be saved.</p>'}
      </section>

      <section class="panel">
        <h2>GitHub connection</h2>
        ${hasToken() ? `<p class="ok" data-tokstate>Connected. Checking…</p>
          <label class="switch" style="margin-top:14px"><input type="checkbox" data-autosave ${autoSaveOn() ? 'checked' : ''}> Save each change automatically</label>
          <p class="note">${autoSaveOn() ? 'Adds, moves and edits go live on their own, about a minute after you make them.' : 'Changes wait in this browser until you press Save.'}</p>
          <p class="note">Tip: add this site to your home screen (Share, then Add to Home Screen) to open it like an app, with the + button always in reach.</p>
          <div class="modal-actions" style="justify-content:flex-start"><button class="btn ghost" data-forget>Disconnect this browser</button></div>`
        : `<p class="sub">Saving needs a GitHub token that can write to this site's repository. It is stored only in this browser.</p>
          <ol class="steps">
            <li>Open <a class="more" href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noopener">new fine-grained token</a> on GitHub.</li>
            <li>Under <b>Repository access</b>, choose <b>Only select repositories</b> and pick <b>${esc(REPO.owner)}/${esc(REPO.repo)}</b>.</li>
            <li>Under <b>Permissions → Repository permissions</b>, set <b>Contents</b> to <b>Read and write</b>.</li>
            <li>Generate it and paste it here.</li>
          </ol>
          <div class="row one"><label class="field"><span>Token</span><input type="password" data-token placeholder="github_pat_…" autocomplete="off"></label></div>
          <div class="modal-actions" style="justify-content:flex-start"><button class="btn primary" data-connect>Connect</button></div>
          <p class="note">Without a token you can still make changes here and download the spreadsheet.</p>`}
      </section>

      <section class="panel" style="margin-top:16px">
        <h2>Discogs</h2>
        ${hasDiscogs() ? `<p class="ok" data-dgstate>Connected.</p>
          <p class="note">Barcode scans use Discogs first, you can find records from a photo of the cover, and pick the exact pressing you own. Your Discogs collection and wantlist are on the Discogs page.</p>
          <div class="modal-actions" style="justify-content:flex-start"><a class="btn primary" href="#/discogs">${icon('disc-album', 17)}Open the Discogs page</a><button class="btn ghost" data-dg-forget>Disconnect Discogs</button></div>`
        : `<p class="sub">Discogs lists far more vinyl pressings than the free sources, new and limited ones especially. Connect it to scan barcodes and covers against it, pick your exact pressing, and sync with your Discogs collection. It needs a free account and a personal token, stored only in this browser.</p>
          <ol class="steps">
            <li>Sign in to Discogs and open <a class="more" href="https://www.discogs.com/settings/developers" target="_blank" rel="noopener">Settings → Developers</a>.</li>
            <li>Press <b>Generate new token</b> and copy it.</li>
          </ol>
          <div class="row one"><label class="field"><span>Discogs token</span><input type="password" data-dg-token autocomplete="off" placeholder="Paste the token"></label></div>
          <div class="modal-actions" style="justify-content:flex-start"><button class="btn primary" data-dg-connect>Connect Discogs</button></div>`}
        <p class="note">${ATTRIBUTION}</p>
      </section>
    </div>`;
    if (hasToken()) {
      checkToken().then((r) => { const s = el.querySelector('[data-tokstate]'); if (s) s.textContent = `Connected to ${r.full_name}. Saves go to the ${REPO.branch} branch.`; })
        .catch((e) => { const s = el.querySelector('[data-tokstate]'); if (s) { s.className = 'warn'; s.textContent = e.message; } });
    }
    if (hasDiscogs()) {
      discogsMe().then((u) => { const s = el.querySelector('[data-dgstate]'); if (s) s.textContent = `Connected to Discogs as ${u.username}.`; })
        .catch((e) => { const s = el.querySelector('[data-dgstate]'); if (s) { s.className = 'warn'; s.textContent = e.message; } });
    }
  };

  el.addEventListener('click', async (e) => {
    const t = e.target;
    if (t.closest('[data-add]')) openAdd(app);
    else if (t.closest('[data-scan-add]')) openAdd(app, { scan: true });
    else if (t.closest('[data-find]')) app.openSearch();
    else if (t.closest('[data-undo]')) undoOp();
    else if (t.closest('[data-discard]')) {
      const b = t.closest('[data-discard]');
      if (b.dataset.sure) { clearOps(); } else { b.dataset.sure = '1'; b.textContent = 'Click again to discard'; }
    } else if (t.closest('[data-csv]')) downloadCSV(app);
    else if (t.closest('[data-forget]')) { setToken(''); render(); }
    else if (t.closest('[data-dg-forget]')) { setDiscogsToken(''); render(); }
    else if (t.closest('[data-dg-connect]')) {
      const v = el.querySelector('[data-dg-token]').value.trim();
      if (!v) return;
      try {
        const id = await connectDiscogs(v);
        toast(`Connected to Discogs as ${id.username}.`);
        render();
      } catch (err) { toast(err.status === 401 ? 'Discogs did not accept that token.' : err.message, 6000); }
    }
    else if (t.closest('[data-connect]')) {
      const v = el.querySelector('[data-token]').value.trim();
      if (!v) return;
      setToken(v);
      try { await checkToken(); toast('Connected to GitHub.'); render(); app.reload(); }
      catch (err) { setToken(''); toast(err.message, 7000); }
    } else if (t.closest('[data-save]')) {
      const b = t.closest('[data-save]');
      const status = el.querySelector('[data-status]');
      b.disabled = true;
      status.textContent = 'Saving…';
      const error = await app.saveNow();
      if (error && b.isConnected) { status.textContent = error; b.disabled = false; }
    }
  });
  el.addEventListener('change', (e) => {
    if (e.target.matches('[data-autosave]')) { setAutoSave(e.target.checked); render(); if (e.target.checked) app.saveNow?.(); }
  });
  render();
  const cleanup = () => {};
  return cleanup;
}

async function downloadCSV(app) {
  let csv;
  try { csv = await fetch('/_data/collection.csv', { cache: 'no-cache' }).then((r) => r.text()); } catch { return; }
  const { head, rows } = parseCSV(csv);
  const { applyOps } = await import('../github.js');
  const all = applyOps(rows, pendingOps()).map(({ _preview, ...r }) => r);
  const out = toCSV(headFor(head, all), all);
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([out], { type: 'text/csv' }));
  a.download = 'collection.csv';
  a.click();
  toast('Downloaded. Replace _data/collection.csv with it, and add any new covers to assets/img/.', 7000);
}

// ------------------------------------------------------------------ modal helpers
function modal(html) {
  const el = h(`<div class="modal" role="dialog" aria-modal="true"><div class="modal-box">${html}</div></div>`);
  document.body.appendChild(el);
  const before = document.activeElement;
  const close = () => { el.remove(); document.removeEventListener('keydown', onKey); removeEventListener('hashchange', close); if (before?.isConnected) before.focus({ preventScroll: true }); };
  // Only the dialog on top answers (the scanner and pressing picker open over this one).
  const onKey = (e) => {
    if ([...document.querySelectorAll('.modal, .scanner')].pop() !== el) return;
    if (e.key === 'Escape') close(); else trapTab(e, el);
  };
  document.addEventListener('keydown', onKey);
  addEventListener('hashchange', close); // the back button or gesture
  el.addEventListener('click', (e) => { if (e.target === el || e.target.closest('[data-cancel]')) close(); });
  setTimeout(() => el.querySelector('input,button')?.focus(), 30);
  return { el, close };
}

function cubbyPicker(app, current) {
  const counts = Object.fromEntries(CUBBIES.map((c) => [c, app.model.records.filter((r) => r.location === c).length]));
  return `<div class="cubby-pick" data-cubbies>${['1', '2', '3', '4', '5', '6', '7', '8'].map((c) =>
    `<button type="button" data-cubby="${c}" class="${current === c ? 'on' : ''}">Cubby ${c}<small>${counts[c] ? `${counts[c]} records` : 'empty'}</small></button>`).join('')}</div>
    <label class="field wall-pick"><span>Or somewhere else (e.g. Wall)</span><input data-loc-other value="${/^[1-8]$/.test(current || '') ? '' : esc(current || '')}" placeholder="Wall"></label>`;
}
function wireCubbies(root, onChange) {
  const other = root.querySelector('[data-loc-other]');
  let value = root.querySelector('[data-cubby].on')?.dataset.cubby || other.value.trim();
  root.querySelector('[data-cubbies]').addEventListener('click', (e) => {
    const b = e.target.closest('[data-cubby]');
    if (!b) return;
    root.querySelectorAll('[data-cubby]').forEach((x) => x.classList.toggle('on', x === b));
    other.value = '';
    value = b.dataset.cubby;
    onChange?.(value);
  });
  other.addEventListener('input', () => {
    if (other.value.trim()) { root.querySelectorAll('[data-cubby]').forEach((x) => x.classList.remove('on')); value = other.value.trim(); }
    onChange?.(value);
  });
  return () => value;
}

/** Turn an image (File, Blob or URL) into a 600x600 JPEG, base64-encoded. */
async function toJpegBase64(src) {
  const url = typeof src === 'string' ? src : URL.createObjectURL(src);
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.src = url;
  await img.decode();
  const c = document.createElement('canvas');
  c.width = c.height = 600;
  const g = c.getContext('2d');
  const s = Math.min(img.naturalWidth, img.naturalHeight);
  g.drawImage(img, (img.naturalWidth - s) / 2, (img.naturalHeight - s) / 2, s, s, 0, 0, 600, 600);
  const data = c.toDataURL('image/jpeg', 0.86);
  return data.split(',')[1];
}

/** Where a barcode was found. Discogs asks for a link back to its page. */
const sourcesHTML = (hit) => hit.sources.map((s) => (s === 'Discogs' && hit.discogsUrl
  ? `<a href="${esc(hit.discogsUrl)}" target="_blank" rel="noopener">Discogs</a>` : esc(s))).join(', ');
const missHint = () => (hasDiscogs()
  ? 'It isn\'t listed on Discogs, MusicBrainz, Apple Music or Deezer yet.'
  : 'New and limited pressings are often only on Discogs: connect it on the Edit page and scan again.');

/** One line summing up a pressing: 'Columbia · 88883716861 · 2×12" Vinyl · US 2013'. */
function pressingList(d = {}) {
  return [d.Label, d['Catalog#'], d.Format, [d.Country, d.Pressed].filter(Boolean).join(' ')].filter(Boolean).join(' · ');
}
/** The details that are new or different from what the record already has. */
function changedDetails(rec, details) {
  const row = {};
  for (const { col } of PRESSING) if (details[col] && details[col] !== (rec.row[col] || '')) row[col] = details[col];
  return row;
}

const safeName = (s) => s.replace(/[\\/:*?"<>|#%]/g, '').trim();

function coverDrop(root, onImage) {
  const drop = root.querySelector('[data-drop]');
  const file = root.querySelector('[data-file]');
  const set = async (f) => {
    try { const b64 = await toJpegBase64(f); onImage(b64); }
    catch { toast("Couldn't read that image."); }
  };
  file.addEventListener('change', () => file.files[0] && set(file.files[0]));
  drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('drag'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('drag'));
  drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('drag'); const f = e.dataTransfer.files[0]; if (f) set(f); });
  root.addEventListener('paste', (e) => { const f = [...(e.clipboardData?.files || [])][0]; if (f) set(f); });
}

// ------------------------------------------------------------------ add
/** A Discogs pick in the shape the barcode lookup gives. */
const discogsHit = (x, code) => ({
  ...x,
  details: { ...Object.fromEntries(Object.entries(x.details || {}).filter(([, v]) => v)), ...(code ? { Barcode: code } : {}) },
  sources: ['Discogs'],
  discogsUrl: x.url,
});
const spotifySearch = (q) => (q ? `https://open.spotify.com/search/${encodeURIComponent(q)}` : 'https://open.spotify.com/search');

/**
 * The Add dialog. scan: open the barcode scanner straight away. hit: start
 * from a Discogs release (from the Discogs page). prefill: { artist, album,
 * cover } from the wishlist. onAdded: called after adding.
 */
export function openAdd(app, { scan = false, hit: startHit = null, prefill = null, onAdded } = {}) {
  const dg = hasDiscogs();
  const { el, close } = modal(`
    <h2>Add a record</h2>
    <p class="note">Scan the barcode or the cover, or search. Check the details, choose where it lives.</p>
    <div class="scan-row${dg ? ' three' : ''}">
      <button type="button" class="btn primary" data-scan>${icon('scan-barcode', 18)}Scan barcode</button>
      ${dg ? `<label class="btn" title="Take a photo of the cover">${icon('camera', 18)}Scan cover<input type="file" accept="image/*" capture="environment" hidden data-cover-photo></label>` : ''}
      <label class="field"><span class="sr-only">Barcode number</span><input data-barcode inputmode="numeric" autocomplete="off" placeholder="Or type the barcode number"></label>
    </div>
    <div data-found></div>
    ${dg ? `<form class="dg-row" data-dgform><label class="field"><span>Search Discogs</span><input type="search" data-dgq placeholder="Artist and album, or catalog number" autocomplete="off"></label>
        <button class="btn" type="submit">${icon('search', 17)}Browse pressings</button></form>`
      : `<label class="field"><span>Search Apple Music</span><input type="search" data-q placeholder="Artist and album" autocomplete="off"></label>
    <div class="picker" data-results></div>`}
    <div class="row"><label class="field"><span>Artist</span><input data-artist required></label>
      <label class="field"><span>Album</span><input data-album required></label></div>
    <div class="cover-drop" data-drop>
      <div class="ph" data-preview></div>
      <div><b>Cover</b><p class="note" style="margin:4px 0 8px">Picked from search, or drop, paste, or choose an image.</p>
        <input type="file" accept="image/*" data-file></div>
    </div>
    <div class="row one"><label class="field"><span>Spotify album link (optional)</span><input data-spotify placeholder="https://open.spotify.com/album/…"></label></div>
    <p class="note"><a class="more" data-spsearch target="_blank" rel="noopener" href="https://open.spotify.com/search">Find it on Spotify</a>, then use Share → Copy album link.</p>
    <div style="margin-top:12px"><span class="note">Where does it go?</span>${cubbyPicker(app, null)}</div>
    <div class="modal-actions"><button class="btn ghost" data-cancel>Cancel</button><button class="btn primary" data-ok>Add record</button></div>`);
  const $ = (s) => el.querySelector(s);
  let image = null, coverUrl = null;
  const getLoc = wireCubbies(el);
  const setPreview = (src) => { $('[data-preview]').outerHTML = `<img data-preview src="${esc(src)}" alt="Cover preview">`; };
  coverDrop(el, (b64) => { image = b64; coverUrl = null; setPreview(`data:image/jpeg;base64,${b64}`); });
  // Spotify's app reads the whole path after /search/ as the query, so nothing may follow it.
  const updateSp = () => { $('[data-spsearch]').href = spotifySearch(`${$('[data-artist]').value} ${$('[data-album]').value}`.trim()); };
  $('[data-artist]').addEventListener('input', updateSp);
  $('[data-album]').addEventListener('input', updateSp);

  /** Use the first cover that can be copied; Discogs' can't always be, so the site fetches those later. */
  async function useCovers(hit) {
    image = null; coverUrl = null;
    for (const url of hit.covers || []) {
      try { image = await toJpegBase64(url); setPreview(url); return true; } catch { /* next */ }
    }
    if (hit.source === 'Discogs' && hit.covers?.[0]) { coverUrl = hit.covers[0]; setPreview(coverUrl); return true; }
    return false;
  }

  // ---- Apple Music search (only without Discogs)
  let results = [];
  $('[data-q]')?.addEventListener('input', debounce(async (e) => {
    const q = e.target.value.trim();
    if (q.length < 2) { $('[data-results]').innerHTML = ''; return; }
    try {
      const r = await jsonp(`https://itunes.apple.com/search?term=${encodeURIComponent(q)}&entity=album&limit=12&country=US`);
      results = r.results || [];
      $('[data-results]').innerHTML = results.map((x, i) => `<button type="button" class="pick" data-i="${i}"><img src="${esc(x.artworkUrl100)}" alt=""><b>${esc(x.collectionName)}</b>${esc(x.artistName)} · ${(x.releaseDate || '').slice(0, 4)}</button>`).join('') || '<p class="note">No matches. Type the details below.</p>';
    } catch { $('[data-results]').innerHTML = '<p class="note">Search is unavailable right now. Type the details below.</p>'; }
  }, 300));
  $('[data-results]')?.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-i]');
    if (!b) return;
    const x = results[+b.dataset.i];
    el.querySelectorAll('.pick').forEach((p) => p.classList.toggle('on', p === b));
    $('[data-artist]').value = x.artistName;
    $('[data-album]').value = x.collectionName.replace(/\s+-\s+(Single|EP)$/i, '');
    updateSp();
    const art = x.artworkUrl100.replace('100x100bb', '600x600bb');
    setPreview(art);
    coverUrl = null;
    try { image = await toJpegBase64(art); }
    catch { image = null; toast("Couldn't grab that cover automatically. Drop an image in instead.", 6000); }
  });

  // ---- a found record (from a barcode, a cover photo or Discogs search)
  const found = $('[data-found]');
  let lastHit = null, lastCode = '';
  async function showHit(hit, code = '') {
    lastHit = hit;
    lastCode = code;
    $('[data-artist]').value = hit.artist;
    $('[data-album]').value = hit.album;
    updateSp();
    const same = (a, b) => fold2(a).replace(/[^a-z0-9]/g, '') === fold2(b).replace(/[^a-z0-9]/g, '');
    const owned = app.model.records.filter((r) => same(r.artist, hit.artist) && (same(r.album, hit.album) || fold2(hit.album).includes(fold2(r.album))));
    const det = pressingList(hit.details);
    const isDg = hit.source === 'Discogs';
    found.innerHTML = `<div class="found${owned.length ? ' owned' : ''}">${hit.thumb ? `<img class="found-art" src="${esc(hit.thumb)}" alt="">` : icon(owned.length ? 'disc-3' : 'check', 18)}<div>
      <b>${esc(hit.album)}</b><span>${esc(hit.artist)}${hit.year ? ` · ${esc(hit.year)}` : ''} · found on ${sourcesHTML(hit)}</span>
      ${det ? `<span class="det">${esc(det)}</span>` : ''}
      ${hit.discogsError ? `<span class="warn">Discogs didn't answer (${esc(hit.discogsError)}), so this is from ${esc(hit.sources[0])}. Check it's the right album.</span>` : ''}
      ${isDg && hit.masterId ? `<div class="own-actions"><button type="button" class="btn small" data-other>${icon('library-big', 15)}Not your pressing? Pick another</button></div>` : ''}
      ${owned.length ? `<span class="own">It's already in your collection.</span>
        <div class="own-actions">${owned.map((r) => `<button type="button" class="btn small primary" data-attach="${esc(r.id)}">${icon('check', 15)}Save these details to ${owned.length > 1 ? `copy in ${esc(locationLabel(r.location).toLowerCase())}` : 'your copy'}</button>`).join('')}
        <span class="note">Or keep going below to add a second copy.</span></div>` : ''}
    </div></div>`;
    if (owned.length) { $('[data-ok]').textContent = 'Add as a second copy'; return; }
    $('[data-ok]').textContent = 'Add record';
    const got = await useCovers(hit);
    if (!isDg && $('[data-q]')) { const i = $('[data-q]'); i.value = `${hit.artist} ${hit.album}`; i.dispatchEvent(new Event('input')); }
    if (!got) toast(isDg ? 'Discogs has no cover for this one. Add a photo.' : 'Pick a cover from the search results, or add a photo.', 5000);
  }

  async function useBarcode(raw) {
    const code = String(raw || '').replace(/\D/g, '');
    if (code.length < 8) return toast('That barcode looks too short.');
    $('[data-barcode]').value = code;
    found.innerHTML = `<div class="found"><span class="spin" aria-hidden="true"></span><div>Looking up ${esc(code)}…</div></div>`;
    let hit = null, err = null;
    try { hit = await lookupBarcode(code); } catch (e) { err = e; }
    if (!el.isConnected) return;
    if (!hit) {
      // Keep the barcode: it's saved with the record you add or pick next.
      lastHit = { artist: null, details: { Barcode: code } };
      lastCode = code;
      found.innerHTML = `<div class="found miss">${icon('circle-alert', 18)}<div><b>No match for ${esc(code)}</b><span>${err ? esc(err.message) : missHint()} ${dg ? 'Try scanning the cover, or search Discogs below' : 'Search by name below'}; the barcode will be saved with the record.</span></div></div>`;
      ($('[data-dgq]') || $('[data-q]')).focus();
      return;
    }
    showHit(hit, code);
  }
  const pick = async (opts) => {
    const x = await pickPressing(opts);
    if (x && el.isConnected) showHit(discogsHit(x, lastCode), lastCode);
  };
  found.addEventListener('click', (e) => {
    if (e.target.closest('[data-other]') && lastHit) {
      pick({ masterId: lastHit.masterId, mark: { release: lastHit.id, catno: lastHit.details?.['Catalog#'] } });
      return;
    }
    const b = e.target.closest('[data-attach]');
    if (!b || !lastHit) return;
    const rec = app.model.byId.get(b.dataset.attach);
    const row = changedDetails(rec, lastHit.details);
    if (!Object.keys(row).length) { toast(`${rec.album} already has these details.`); close(); return; }
    try { pushOp({ t: 'edit', key: rec.key, copy: rec.copy, row }); } catch (err) { return toast(err.message, 6000); }
    close();
    toast(`Saved the pressing details to ${rec.album}.${savedNote()}`);
  });
  $('[data-barcode]').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); useBarcode(e.target.value); } });
  $('[data-barcode]').addEventListener('input', debounce((e) => { const v = e.target.value.replace(/\D/g, ''); if (validBarcode(v) && v !== lastCode) useBarcode(v); }, 600));
  const startScan = async () => {
    const code = await scanBarcode();
    if (code) useBarcode(code);
  };
  $('[data-scan]').addEventListener('click', startScan);
  $('[data-cover-photo]')?.addEventListener('change', (e) => {
    const f = e.target.files[0];
    e.target.value = '';
    if (f) pick({ photo: f, title: 'Find it from the cover' });
  });
  $('[data-dgform]')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const q = $('[data-dgq]').value.trim() || `${$('[data-artist]').value} ${$('[data-album]').value}`.trim();
    pick({ query: q });
  });
  if (startHit) showHit(discogsHit(startHit));
  else if (scan) startScan();
  else if (prefill) {
    $('[data-artist]').value = prefill.artist;
    $('[data-album]').value = prefill.album;
    updateSp();
    if (prefill.cover) toJpegBase64(prefill.cover).then((b64) => { if (!image && !coverUrl) { image = b64; setPreview(prefill.cover); } }).catch(() => { /* add one by hand */ });
    const q = $('[data-dgq]') || $('[data-q]');
    if (q) { q.value = `${prefill.artist} ${prefill.album}`; q.dispatchEvent(new Event('input')); }
  }

  $('[data-ok]').addEventListener('click', () => {
    const Artist = $('[data-artist]').value.trim(), Album = $('[data-album]').value.trim();
    const Location = getLoc();
    const Spotify = $('[data-spotify]').value.trim().split('?')[0];
    if (!Artist || !Album) return toast('Fill in the artist and album.');
    if (!Location) return toast('Pick a cubby (or type a place).');
    let Art = `/assets/img/${safeName(Artist)}${safeName(Album)}.jpg`;
    const taken = new Set(app.model.records.map((r) => r.artPath));
    for (let n = 2; taken.has(Art); n++) Art = `/assets/img/${safeName(Artist)}${safeName(Album)} ${n}.jpg`;
    if (!image && !coverUrl) Art = '';
    try {
      // Pressing details from a scan, as long as it's still the scanned record being added.
      const sameArtist = lastHit && (!lastHit.artist || fold2(lastHit.artist).replace(/\W/g, '') === fold2(Artist).replace(/\W/g, ''));
      const details = sameArtist ? Object.fromEntries(Object.entries(lastHit.details).filter(([, v]) => v)) : {};
      pushOp({ t: 'add', row: { Artist, Album, Location, Art, Spotify, ...details }, image, ...(image ? {} : coverUrl ? { coverUrl } : {}) });
    } catch (err) { return toast(err.message, 6000); }
    close();
    toast(`Added ${Album}.${savedNote()}`);
    onAdded?.({ Artist, Album, Discogs: lastHit?.details?.Discogs });
  });
}

// ------------------------------------------------------------------ edit / move / delete
export function openEditor(app, rec) {
  const { el, close } = modal(`
    <h2>Edit record</h2>
    <div class="cover-drop" data-drop>
      ${coverImg(rec, { cls: '', lazy: false }).replace('<img ', '<img data-preview ')}
      <div><b>${esc(rec.album)}</b><p class="note" style="margin:4px 0 8px">To replace the cover, drop, paste, or choose an image.</p>
        <input type="file" accept="image/*" data-file></div>
    </div>
    <div class="row"><label class="field"><span>Artist</span><input data-artist value="${esc(rec.artist)}"></label>
      <label class="field"><span>Album</span><input data-album value="${esc(rec.album)}"></label></div>
    <div class="row one"><label class="field"><span>Spotify album link</span><input data-spotify value="${esc(rec.spotify)}" placeholder="https://open.spotify.com/album/…"></label></div>
    <div style="margin-top:12px"><span class="note">Where it lives (now: ${esc(locationLabel(rec.location))})</span>${cubbyPicker(app, rec.location)}
      <label class="field" data-place-wrap><span>Spot in the cubby, left to right</span><select data-place></select></label></div>
    <section class="pressing">
      <div class="pressing-head"><div><b>Your copy</b><p class="note">The pressing you own. Scan its barcode to fill this in.</p></div>
        <div class="pressing-btns"><button type="button" class="btn small" data-scan>${icon('scan-barcode', 16)}Scan barcode</button>
        ${hasDiscogs() ? `<button type="button" class="btn small" data-dgfind>${icon('disc-album', 16)}Find on Discogs</button>` : ''}</div></div>
      <div data-found></div>
      <div class="row">${PRESSING.map(({ col, label, hint }) => `<label class="field"><span>${esc(label)}</span><input data-col="${esc(col)}" value="${esc(rec.row[col] || '')}" placeholder="${esc(hint)}" ${col === 'Barcode' || col === 'Pressed' ? 'inputmode="numeric"' : ''}></label>`).join('')}</div>
    </section>
    <div class="modal-actions">
      <button class="btn danger left" data-del>Remove from collection</button>
      <button class="btn ghost" data-cancel>Cancel</button><button class="btn primary" data-ok>Done</button></div>`);
  const $ = (s) => el.querySelector(s);
  let image = null;
  coverDrop(el, (b64) => { image = b64; $('[data-preview]').src = `data:image/jpeg;base64,${b64}`; });
  // Where in the cubby: stay put, by name, far left, or right of a given record.
  const fillPlaces = (loc) => {
    const others = app.model.records.filter((r) => r.location === loc && r !== rec);
    const cubby = /^[1-8]$/.test(loc || '');
    $('[data-place-wrap]').hidden = !cubby || !others.length;
    $('[data-place]').innerHTML = `${loc === rec.location ? '<option value="">Leave it where it is</option><option value="name">By artist name</option>' : '<option value="">By artist name</option>'}
      <option value="first">First on the left</option>${others.map((r) => `<option value="${esc(r.id)}">After ${esc(r.artist)}, ${esc(r.album)}</option>`).join('')}`;
  };
  const getLoc = wireCubbies(el, fillPlaces);
  fillPlaces(rec.location);

  // Scan to fill in the pressing details (never changes the name or cover).
  const fill = async (code) => {
    const found = $('[data-found]');
    found.innerHTML = `<div class="found"><span class="spin" aria-hidden="true"></span><div>Looking up ${esc(code)}…</div></div>`;
    let hit = null;
    try { hit = await lookupBarcode(code); } catch { /* not found */ }
    if (!el.isConnected) return;
    const details = hit?.details || { Barcode: code };
    for (const [k, v] of Object.entries(details)) { const i = el.querySelector(`[data-col="${CSS.escape(k)}"]`); if (i && v) i.value = v; }
    found.innerHTML = hit
      ? `<div class="found">${icon('check', 18)}<div><b>${esc(hit.album)}</b><span>${esc(hit.artist)} · found on ${sourcesHTML(hit)}. Check the details below, then press Done.</span></div></div>`
      : `<div class="found miss">${icon('circle-alert', 18)}<div><b>No listing for ${esc(code)}</b><span>The barcode is filled in; add the rest from the sleeve if you like.</span></div></div>`;
  };
  $('[data-scan]').addEventListener('click', async () => { const code = await scanBarcode(); if (code) fill(code); });
  // Pick the pressing on Discogs (for records without a barcode, or to be sure).
  $('[data-dgfind]')?.addEventListener('click', async () => {
    const col = (c) => el.querySelector(`[data-col="${CSS.escape(c)}"]`);
    const x = await pickPressing({
      query: `${$('[data-artist]').value} ${$('[data-album]').value}`.trim(),
      mark: { release: col('Discogs').value, catno: col('Catalog#').value },
    });
    if (!x || !el.isConnected) return;
    for (const [k, v] of Object.entries(x.details)) {
      const i = col(k);
      // The barcode on your own copy wins over the release's.
      if (i && v && !(k === 'Barcode' && i.value)) i.value = v;
    }
    $('[data-found]').innerHTML = `<div class="found">${x.thumb ? `<img class="found-art" src="${esc(x.thumb)}" alt="">` : icon('check', 18)}<div><b>${esc(x.album)}</b><span>${esc(x.artist)} · <a href="${esc(x.url)}" target="_blank" rel="noopener">Discogs</a>. Check the details below, then press Done.</span><span class="det">${esc(pressingList(x.details))}</span></div></div>`;
  });
  $('[data-col="Barcode"]').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); const v = e.target.value.replace(/\D/g, ''); if (v.length >= 8) fill(v); } });

  $('[data-del]').addEventListener('click', (e) => {
    const b = e.currentTarget;
    if (!b.dataset.sure) { b.dataset.sure = '1'; b.textContent = 'Click again to remove'; return; }
    pushOp({ t: 'delete', key: rec.key, copy: rec.copy });
    close();
    app.closeDrawer?.();
    toast(`Removed ${rec.album}.${savedNote()}`);
  });
  $('[data-ok]').addEventListener('click', () => {
    const row = {};
    const Artist = $('[data-artist]').value.trim(), Album = $('[data-album]').value.trim();
    const Spotify = $('[data-spotify]').value.trim().split('?')[0];
    const Location = getLoc() || rec.location;
    if (Artist && Artist !== rec.artist) row.Artist = Artist;
    if (Album && Album !== rec.album) row.Album = Album;
    if (Spotify !== rec.spotify.split('?')[0]) row.Spotify = Spotify;
    for (const { col } of PRESSING) {
      const v = el.querySelector(`[data-col="${CSS.escape(col)}"]`).value.trim();
      if (v !== (rec.row[col] || '')) row[col] = v;
    }
    const onlyMove = !Object.keys(row).length && !image && Location !== rec.location;
    if (Location !== rec.location) row.Location = Location;
    let Art = rec.artPath;
    if (image && !Art) Art = `/assets/img/${safeName(Artist || rec.artist)}${safeName(Album || rec.album)}.jpg`;
    if (image) row.Art = Art;
    const spot = $('[data-place-wrap]').hidden ? '' : $('[data-place]').value;
    const next = app.model.byId.get(spot);
    const place = spot === 'first' ? 'first' : next ? { key: next.key, copy: next.copy } : undefined;
    if (!Object.keys(row).length && !spot) return close();
    const newKey = `${row.Artist || rec.artist} — ${row.Album || rec.album}`;
    const moveOp = { t: 'move', key: newKey, copy: newKey === rec.key ? rec.copy : 1, to: Location, ...(place ? { place } : {}), within: Location === rec.location };
    try {
      if (onlyMove || !Object.keys(row).length) pushOp(moveOp);
      else pushOps([{ t: 'edit', key: rec.key, copy: rec.copy, row, image, ...(image ? { row: { ...row, Art } } : {}) }, ...(spot ? [moveOp] : [])]);
      if (newKey !== rec.key && !app.model.records.some((r) => r !== rec && r.key === rec.key)) renameKey(rec.key, newKey);
    } catch (err) { return toast(err.message, 6000); }
    close();
    // the record's id changes if its name changed; follow it
    if (row.Artist || row.Album) app.closeDrawer?.();
    toast(onlyMove ? `Moved to ${locationLabel(Location).toLowerCase()}.${savedNote()}` : `Changed.${savedNote()}`);
  });
}
