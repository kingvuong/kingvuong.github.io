// Tidy up: records with something missing, each a tap away from its fix.
import { esc, coverImg, icon, plural } from '../ui.js';
import { openEditor } from './edit.js';
import { hasToken } from '../github.js';

/** The checks, and which records fail each. Exported for the tests. */
export function checks(model) {
  const R = model.records;
  const seen = new Map();
  for (const r of R) { const k = r.key.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ''); seen.set(k, [...(seen.get(k) || []), r]); }
  return [
    { id: 'cover', title: 'No cover', why: 'Add a photo in the editor.', recs: R.filter((r) => !r.art) },
    { id: 'info', title: 'No album info', why: 'Nothing matched on Apple Music, Deezer or MusicBrainz. A spelling fix often helps.', recs: R.filter((r) => !r.matched.itunes && !r.matched.deezer && !r.matched.mb) },
    { id: 'sound', title: 'No soundbite', why: 'No preview was found on Apple Music or Deezer. Checked again every month.', recs: R.filter((r) => !r.soundbite) },
    { id: 'year', title: 'No release year', why: 'These are left out of the year charts.', recs: R.filter((r) => !r.year) },
    { id: 'spotify', title: 'No Spotify link', why: 'Paste the album link in the editor to get the Spotify player.', recs: R.filter((r) => !r.spotifyId) },
    { id: 'pressing', title: 'Pressing not known', why: 'Scan the barcode, or pick the pressing on Discogs, to save the label, colour and year of your copy.', recs: R.filter((r) => !r.row.Discogs && !r.row.Barcode && !r.row['Catalog#']) },
    { id: 'double', title: 'More than one copy', why: 'Fine if you own two. Worth a look if you don\'t.', recs: [...seen.values()].filter((x) => x.length > 1).flat() },
    { id: 'place', title: 'Not in a cubby', why: 'Kept somewhere other than the shelf.', recs: R.filter((r) => !/^[1-8]$/.test(r.location)) },
  ];
}

export function mount(el, app) {
  const all = checks(app.model);
  const open = all.filter((c) => c.recs.length), fine = all.filter((c) => !c.recs.length);
  el.innerHTML = `<div class="page">
    <div class="page-head"><h1>Tidy up</h1><p class="lede">${open.length ? 'Records with a gap to fill. Tap one to fix it.' : 'Every record is complete.'}</p></div>
    ${open.map((c) => `<details class="tidy" ${c.recs.length <= 12 ? 'open' : ''}><summary><b>${c.title}</b><span>${c.recs.length}</span></summary><p class="note">${c.why}</p>
      <div class="tidy-list">${c.recs.map((r) => `<button type="button" data-fix="${esc(r.id)}">${coverImg(r, { size: 'sm', alt: '' })}<span><b>${esc(r.album)}</b><span>${esc(r.artist)}</span></span>${icon('pencil', 15)}</button>`).join('')}</div></details>`).join('')}
    ${fine.length ? `<p class="note">${icon('check', 15)} Nothing to fix for: ${fine.map((c) => c.title.toLowerCase()).join(', ')}.</p>` : ''}
    ${hasToken() ? '' : `<p class="note">Changes need GitHub connected on the <a href="#/edit">Edit page</a>.</p>`}
  </div>`;
  const onClick = (e) => { const b = e.target.closest('[data-fix]'); if (b) openEditor(app, app.model.byId.get(b.dataset.fix)); };
  el.addEventListener('click', onClick);
  document.title = "Tidy up · Kevin's Collection";
  return () => el.removeEventListener('click', onClick);
}
