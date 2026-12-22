// The Discogs browser: search (by text or a photo of the cover), open an
// album to see all its pressings, pick yours. Resolves with the chosen
// release in the shape releaseToHit() gives, or null if closed.
import { esc, h, icon, toast } from './ui.js';
import { searchText, masterVersions, getRelease, getMaster, releaseToHit, ATTRIBUTION, hasDiscogs } from './discogs.js';

export function pickPressing({ query = '', title = 'Find it on Discogs', photo = null, masterId = null, mark = {} } = {}) {
  if (!hasDiscogs()) { toast('Connect Discogs on the Edit page first.', 5000); return Promise.resolve(null); }
  return new Promise((resolve) => {
    const el = h(`<div class="modal dg-modal" role="dialog" aria-modal="true" aria-label="${esc(title)}"><div class="modal-box">
      <h2>${esc(title)}</h2>
      <form class="dg-search" data-form>
        <label class="field"><span class="sr-only">Search Discogs</span><input type="search" data-q placeholder="Artist and album, or catalog number" autocomplete="off" value="${esc(query)}"></label>
        <button class="btn" type="submit">${icon('search', 17)}<span class="sr-only">Search</span></button>
        <label class="btn primary" title="Take a photo of the cover">${icon('camera', 17)}Scan cover<input type="file" accept="image/*" capture="environment" hidden data-photo></label>
      </form>
      <div class="dg-status" data-status aria-live="polite"></div>
      <div data-view class="dg-view"></div>
      <p class="note dg-attr">${ATTRIBUTION}</p>
      <div class="modal-actions"><button class="btn ghost" type="button" data-cancel>Cancel</button></div>
    </div></div>`);
    document.body.appendChild(el);
    const $ = (s) => el.querySelector(s);
    const status = (html = '') => { $('[data-status]').innerHTML = html; };
    const busy = (text) => status(`<span class="spin" aria-hidden="true"></span>${esc(text)}`);
    let done = false, results = [], photoFp = null, run = 0;

    const finish = (hit) => {
      if (done) return;
      done = true;
      el.remove();
      document.removeEventListener('keydown', onKey, true);
      removeEventListener('hashchange', cancel);
      resolve(hit);
    };
    // Capture, so Escape closes only this (it sits on top of another dialog).
    const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); finish(null); } };
    document.addEventListener('keydown', onKey, true);
    const cancel = () => finish(null);
    addEventListener('hashchange', cancel); // the back button or gesture
    el.addEventListener('click', (e) => { if (e.target === el || e.target.closest('[data-cancel]')) finish(null); });

    // ---- results
    const tile = (x, i) => `<button type="button" class="pick dg-pick" data-i="${i}">
      ${x.thumb ? `<img src="${esc(x.thumb)}" alt="" loading="lazy">` : `<span class="dg-noimg">${icon('disc-3', 28)}</span>`}
      <b>${esc(x.album)}</b>${esc(x.artist)}${x.year ? ` · ${esc(x.year)}` : ''}
      <small>${x.type === 'master' ? `${icon('library-big', 12)} All pressings` : esc(x.format || 'Release')}</small>
      ${x.best ? '<em class="dg-best">Looks like your photo</em>' : ''}
    </button>`;
    const showResults = () => {
      $('[data-view]').innerHTML = results.length
        ? `<div class="picker dg-grid">${results.map(tile).join('')}</div>`
        : '';
    };
    async function search(q) {
      q = q.trim();
      if (!q) return;
      const me = ++run;
      busy('Searching Discogs…');
      try {
        results = await searchText(q);
      } catch (e) { if (me === run) status(esc(e.message)); return; }
      if (me !== run || done) return;
      status(results.length ? '' : 'Nothing on Discogs matches that. Try fewer words, or the catalog number from the spine.');
      showResults();
      rank(me);
    }
    // With a photo, put the covers that look most like it first.
    async function rank(me) {
      if (!photoFp || results.length < 2) return;
      const { thumbPrint, distance } = await import('./coverscan.js');
      const scored = await Promise.all(results.map(async (x) => {
        try { return { x, d: x.thumb ? distance(photoFp, await thumbPrint(x.thumb)) : Infinity }; } catch { return { x, d: Infinity }; }
      }));
      if (me !== run || done) return;
      const known = scored.filter((s) => s.d < Infinity);
      if (known.length < Math.min(3, results.length)) return; // couldn't compare (image host blocks it)
      scored.sort((a, b) => a.d - b.d);
      results = scored.map((s) => ({ ...s.x, best: false }));
      if (scored[0].d < 40 && (!scored[1] || scored[0].d < scored[1].d * 0.8)) results[0].best = true;
      showResults();
    }

    // ---- pressings of one album
    async function showVersions(id, head = null, vinylOnly = true) {
      const me = ++run;
      busy('Loading the pressings…');
      let list;
      try {
        if (!head) { const m = await getMaster(id); head = { album: m.title, artist: (m.artists || []).map((a) => a.name.replace(/\s+\(\d+\)$/, '')).join(', '), year: m.year ? String(m.year) : '', thumb: m.images?.[0]?.uri150 || '' }; }
        list = (await masterVersions(id, { vinylOnly })).versions;
        if (!list.length && vinylOnly) { vinylOnly = false; list = (await masterVersions(id, { vinylOnly })).versions; }
      } catch (e) { if (me === run) status(esc(e.message)); return; }
      if (me !== run || done) return;
      status('');
      const norm = (s = '') => s.toLowerCase().replace(/\W/g, '');
      const isMarked = (v) => (mark.catno && norm(v.catno) === norm(mark.catno)) || (mark.release && String(v.id) === String(mark.release));
      list.sort((a, b) => isMarked(b) - isMarked(a));
      $('[data-view]').innerHTML = `
        <div class="dg-vhead">
          ${results.length ? `<button type="button" class="icon-btn" data-back aria-label="Back to results">${icon('arrow-left', 18)}</button>` : ''}
          ${head.thumb ? `<img src="${esc(head.thumb)}" alt="">` : ''}
          <div><b>${esc(head.album)}</b><span>${esc(head.artist)}${head.year ? ` · ${esc(head.year)}` : ''} · ${list.length} ${vinylOnly ? 'vinyl ' : ''}pressing${list.length === 1 ? '' : 's'}</span></div>
          <div class="seg dg-seg"><button type="button" class="${vinylOnly ? 'on' : ''}" data-vinyl="1">Vinyl</button><button type="button" class="${vinylOnly ? '' : 'on'}" data-vinyl="0">All formats</button></div>
        </div>
        <p class="note">Match the label, catalog number (on the spine and the labels) and country with your copy.</p>
        <div class="dg-versions">${list.map((v) => `<button type="button" class="dg-ver${isMarked(v) ? ' marked' : ''}" data-rel="${v.id}">
          ${v.thumb ? `<img src="${esc(v.thumb)}" alt="" loading="lazy">` : `<span class="dg-noimg">${icon('disc-3', 22)}</span>`}
          <div><b>${esc([v.label, v.catno].filter(Boolean).join(' · ') || v.title)}</b>
          <span>${esc([v.country, v.year, v.format].filter(Boolean).join(' · '))}</span>
          ${v.inCollection ? `<em>${icon('check', 12)} In your Discogs collection</em>` : isMarked(v) ? '<em>Matches your copy</em>' : ''}</div>
          ${icon('chevron-right', 16)}
        </button>`).join('') || '<p class="note">Discogs lists no pressings for this yet.</p>'}</div>`;
      $('[data-view]').dataset.master = id;
      $('[data-view]')._head = head;
    }

    async function choose(id) {
      const me = ++run;
      busy('Getting the details of that pressing…');
      try {
        const rel = await getRelease(id);
        if (me !== run || done) return;
        finish(releaseToHit(rel));
      } catch (e) { if (me === run) status(esc(e.message)); }
    }

    $('[data-view]').addEventListener('click', (e) => {
      const t = e.target;
      const pick = t.closest('[data-i]');
      if (pick) {
        const x = results[+pick.dataset.i];
        if (x.type === 'master') showVersions(x.id, x);
        else choose(x.id);
        return;
      }
      if (t.closest('[data-back]')) { run++; status(''); showResults(); return; }
      const v = t.closest('[data-vinyl]');
      if (v) { const view = $('[data-view]'); showVersions(+view.dataset.master, view._head, v.dataset.vinyl === '1'); return; }
      const rel = t.closest('[data-rel]');
      if (rel) choose(+rel.dataset.rel);
    });
    $('[data-form]').addEventListener('submit', (e) => { e.preventDefault(); search($('[data-q]').value); });

    // ---- from a photo of the cover
    async function fromPhoto(file) {
      const me = ++run;
      const url = URL.createObjectURL(file);
      const show = (text) => status(`<img class="dg-photo" src="${url}" alt="Your photo"><span class="spin" aria-hidden="true"></span>${esc(text)}`);
      show('Reading the cover…');
      let words = [];
      try {
        const cs = await import('./coverscan.js');
        photoFp = await cs.photoPrint(file).catch(() => null);
        words = await cs.readCover(file, (s) => { if (me === run) show(s); });
        if (me !== run || done) return;
        for (const q of cs.queriesFrom(words)) {
          show(`Searching Discogs for “${q}”…`);
          const found = await searchText(q);
          if (me !== run || done) return;
          if (found.length) { $('[data-q]').value = q; results = found; break; }
        }
      } catch (e) {
        if (me === run) status(`<img class="dg-photo" src="${url}" alt="">${esc(e.message || "Couldn't read that photo.")}`);
        return;
      }
      if (me !== run || done) return;
      if (!words.length) {
        status(`<img class="dg-photo" src="${url}" alt="">No words found on that cover. Type the artist or album above; your photo will still help sort the results.`);
        $('[data-q]').focus();
        return;
      }
      if (!results.length) {
        status(`<img class="dg-photo" src="${url}" alt="">Read “${esc(words.slice(0, 5).join(' '))}” but found nothing on Discogs. Fix the words above and search again.`);
        $('[data-q]').value = words.slice(0, 4).join(' ');
        return;
      }
      status(`<img class="dg-photo" src="${url}" alt="">Read “${esc($('[data-q]').value)}” from your photo. Pick the album, then your pressing.`);
      showResults();
      rank(me);
    }
    $('[data-photo]').addEventListener('change', (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) fromPhoto(f); });

    if (photo) fromPhoto(photo);
    else if (masterId) showVersions(masterId);
    else if (query) search(query);
    setTimeout(() => { if (!photo && !masterId) $('[data-q]').focus(); }, 30);
  });
}
