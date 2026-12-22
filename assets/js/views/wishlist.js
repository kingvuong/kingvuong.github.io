// Records to look for. Saved from Discover, from search, or typed in here.
import { esc, icon, toast, plural } from '../ui.js';
import { wants, addWant, removeWant, noteWant, isWanted, canLog, onDiary, syncNow } from '../diary.js';
import { openAdd } from './edit.js';

export function mount(el, app) {
  const mine = canLog();
  const render = () => {
    const list = wants();
    el.innerHTML = `<div class="page wide">
      <div class="page-head"><h1>Wishlist</h1>
        <p class="lede">${list.length ? `${plural(list.length, 'record')} to look for.` : mine ? 'Nothing here yet. Save albums from Discover, or add one below.' : 'Nothing here right now.'}</p></div>
      ${mine ? `<form class="toolbar want-form" data-form><label class="field"><span class="sr-only">Artist</span><input name="artist" placeholder="Artist" required autocomplete="off"></label>
        <label class="field"><span class="sr-only">Album</span><input name="album" placeholder="Album" required autocomplete="off"></label>
        <button class="btn primary">${icon('plus', 17)}Add</button></form>` : ''}
      <div class="want-grid">${list.map((x) => `<article class="want">
        <div class="want-art">${x.cover ? `<img src="${esc(x.cover)}" alt="" loading="lazy" width="250" height="250" onerror="this.remove()">` : ''}<span aria-hidden="true">${esc(x.album)}</span></div>
        <div class="want-body"><b>${esc(x.album)}</b><span>${esc(x.artist)}</span>
          ${mine ? `<label><span class="sr-only">Note for ${esc(x.album)}</span><input data-note="${esc(x.id)}" value="${esc(x.note || '')}" placeholder="Add a note, like a colour or a price"></label>` : x.note ? `<em>${esc(x.note)}</em>` : ''}
          <div class="want-actions">${mine ? `<button class="btn small primary" data-got="${esc(x.id)}">${icon('check', 15)}Got it</button>` : ''}
            <a class="btn small" href="https://www.discogs.com/search/?q=${encodeURIComponent(`${x.artist} ${x.album}`)}&format_exact=Vinyl&type=release" target="_blank" rel="noopener">Discogs${icon('arrow-up-right', 14)}</a>
            ${/^https:\/\//.test(x.url || '') ? `<a class="btn small" href="${esc(x.url)}" target="_blank" rel="noopener">Listen${icon('arrow-up-right', 14)}</a>` : ''}
            ${mine ? `<button class="icon-btn ghost" data-drop="${esc(x.id)}" aria-label="Remove ${esc(x.album)}">${icon('x', 16)}</button>` : ''}</div></div>
      </article>`).join('')}</div>
      ${document.body.classList.contains('discogs') ? '<p class="note">Your Discogs wantlist is separate, on the <a href="#/discogs">Discogs page</a>.</p>' : ''}
    </div>`;
  };
  const onClick = (e) => {
    const got = e.target.closest('[data-got]'), drop = e.target.closest('[data-drop]');
    const x = (got || drop) && wants().find((w) => w.id === (got?.dataset.got || drop.dataset.drop));
    if (!x) return;
    if (drop) {
      try { removeWant(x.id); } catch (err) { return toast(err.message, 6000); }
      toast(`Took ${x.album} off the wishlist.`, 5000, { label: 'Undo', run: () => addWant(x) });
    } else openAdd(app, { prefill: x, onAdded: () => removeWant(x.id) });
  };
  const onSubmit = (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    const artist = f.get('artist').trim(), album = f.get('album').trim();
    if (!artist || !album) return;
    if (isWanted(artist, album)) return toast("That's already on the list.");
    try { addWant({ artist, album }); } catch (err) { return toast(err.message, 6000); }
    el.querySelector('[name=artist]')?.focus();
  };
  let quiet = false; // a note being typed shouldn't redraw the page under the cursor
  const onChange = (e) => {
    if (!e.target.matches('[data-note]')) return;
    quiet = true;
    try { noteWant(e.target.dataset.note, e.target.value.trim()); } catch (err) { toast(err.message, 6000); }
    quiet = false;
  };
  el.addEventListener('click', onClick); el.addEventListener('submit', onSubmit); el.addEventListener('change', onChange);
  let shown = JSON.stringify(wants());
  const off = onDiary(() => { const now = JSON.stringify(wants()); if (now === shown) return; shown = now; if (!quiet) render(); });
  render();
  syncNow();
  document.title = "Wishlist · Kevin's Collection";
  return () => { off(); el.removeEventListener('click', onClick); el.removeEventListener('submit', onSubmit); el.removeEventListener('change', onChange); };
}
