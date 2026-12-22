// Artist index and artist pages.
import { FAMILY, fold2, artURL } from '../data.js';
import { playAll } from '../audio.js';
import { esc, recordCard, wirePlayButtons, familyDot, debounce, plural, h, icon, setAmbient } from '../ui.js';

const flag = (cc) => (cc && /^[A-Z]{2}$/.test(cc) ? String.fromCodePoint(...[...cc].map((c) => 0x1f1a5 + c.charCodeAt(0))) : '');
const initials = (n) => n.replace(/^the /i, '').split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
// Artist photos come from Deezer; if one won't load, the artist's best-known cover stands in.
const avatar = (a, cls = '', large = false) => a.picture
  ? `<img class="${cls}" src="${esc(large ? a.pictureLarge || a.picture : a.picture)}" alt="" width="${large ? 560 : 264}" height="${large ? 560 : 264}" ${large ? '' : 'loading="lazy"'} decoding="async" data-alt="${esc(artURL(large ? topRecord(a).cover : topRecord(a).thumb))}" onerror="this.onerror=null;this.src=this.dataset.alt">`
  : `<span class="${cls} avatar-fallback" style="--c:${FAMILY[a.family].color}">${esc(initials(a.name))}</span>`;
const topRecord = (a) => a.records.slice().sort((x, y) => (y.fans || 0) - (x.fans || 0))[0];
const artistCard = (a, sub = true) => `<a class="artist-card" href="#/artist/${a.id}">
  ${avatar(a, 'ac-img')}
  <div class="ac-name">${esc(a.name)}</div>
  ${sub ? `<div class="ac-sub">${familyDot(a.family)} ${plural(a.records.length, 'record')}${a.country ? ` · ${flag(a.country)}` : ''}</div>` : ''}</a>`;

export function mount(el, app, r) {
  return r.name === 'artist' ? mountArtist(el, app, r.parts[1]) : mountIndex(el, app, r);
}

function mountIndex(el, app, r) {
  const m = app.model;
  el.innerHTML = `<div class="page wide">
    <div class="page-head"><h1>Artists</h1><p class="lede"><b>${m.artists.length} artists</b> across ${m.records.length} records.</p></div>
    <div class="toolbar">
      <label class="search-field-inline"><span class="sr-only">Filter artists</span>${icon('search', 16)}<input type="search" data-q placeholder="Filter artists or genres…" autocomplete="off"></label>
      <label class="select-pill"><span>Sort</span><select data-sort aria-label="Sort">
        <option value="name">A to Z</option><option value="count">Most records</option><option value="fans">Most popular</option><option value="obscure">Least known</option></select></label>
    </div>
    <div class="artist-grid" data-list></div></div>`;
  const list = el.querySelector('[data-list]');
  const q = el.querySelector('[data-q]');
  const sortSel = el.querySelector('[data-sort]');
  sortSel.value = r.params.get('sort') || 'name';
  // Cards are made once and re-ordered, so pictures don't reload while filtering.
  const cards = new Map();
  const cardOf = (a) => { let c = cards.get(a.id); if (!c) { c = h(artistCard(a)); cards.set(a.id, c); } return c; };
  const sorters = {
    name: (a, b) => fold2(a.name).replace(/^the /, '').localeCompare(fold2(b.name).replace(/^the /, '')),
    count: (a, b) => b.records.length - a.records.length || a.name.localeCompare(b.name),
    fans: (a, b) => (b.fans || 0) - (a.fans || 0),
    obscure: (a, b) => (a.fans ?? 1e12) - (b.fans ?? 1e12),
  };
  const render = () => {
    const words = fold2(q.value).split(/\s+/).filter(Boolean);
    const arts = m.artists.filter((a) => words.every((w) => fold2(a.name + ' ' + a.tags.slice(0, 4).join(' ')).includes(w))).sort(sorters[sortSel.value]);
    if (!arts.length) { list.innerHTML = '<p class="empty">No artists match.</p>'; return; }
    const frag = document.createDocumentFragment();
    for (const a of arts) frag.appendChild(cardOf(a));
    list.replaceChildren(frag);
  };
  q.addEventListener('input', debounce(render, 90));
  sortSel.addEventListener('change', () => { history.replaceState(history.state, '', `#/artists?sort=${sortSel.value}`); render(); });
  render();
}

function mountArtist(el, app, id) {
  const m = app.model;
  const a = m.artistById.get(id);
  if (!a) { el.innerHTML = '<div class="page"><h1>Artist not found</h1><a href="#/artists">All artists</a></div>'; return; }
  const recs = a.records.slice().sort((x, y) => (x.year || 0) - (y.year || 0));
  const owned = [...a.relatedOwned];
  const genreSimilar = m.artists.filter((b) => b !== a && !a.relatedOwned.has(b))
    .map((b) => ({ b, s: m.artistSimilarity(a, b) })).sort((x, y) => y.s - x.s).slice(0, 8).map((x) => x.b);
  const life = a.begin ? `${a.kind === 'Person' ? 'Born' : 'Formed'} ${a.begin.slice(0, 4)}${a.beginArea ? ` in ${a.beginArea}` : ''}${a.end ? `, ended ${a.end.slice(0, 4)}` : ''}` : '';
  const span = a.years.length ? (Math.min(...a.years) === Math.max(...a.years) ? `${a.years[0]}` : `${Math.min(...a.years)}–${Math.max(...a.years)}`) : '';

  const top = topRecord(a);
  setAmbient(top);
  el.innerHTML = `<div class="page wide">
    <div class="artist-hero">
      ${avatar(a, 'ah-img', true)}
      <div>
        <div class="kicker">${familyDot(a.family)} ${esc(FAMILY[a.family].name)}${a.country ? ` · ${flag(a.country)} ${esc(a.area || a.country)}` : ''}</div>
        <h1>${esc(a.name)}</h1>
        <p class="lede">${plural(a.records.length, 'record')} in the collection${span ? `, from ${span}` : ''}.${life ? ` ${esc(life)}.` : ''}${a.fans ? ` ${a.fans.toLocaleString()} fans on Deezer.` : ''}</p>
        ${a.tags.length ? `<div class="chips">${a.tags.slice(0, 8).map((t) => { const g = m.genres.find((x) => x.name === t); return g ? `<a class="chip" href="#/genre/${g.id}">${esc(t)}</a>` : `<span class="chip">${esc(t)}</span>`; }).join('')}</div>` : ''}
      </div>
    </div>
    ${a.wiki ? `<p class="prose wide-prose">${esc(a.wiki.extract)} <a class="more" href="${esc(a.wiki.url)}" target="_blank" rel="noopener">Wikipedia${icon('arrow-up-right', 14)}</a></p>` : ''}
    <h2 class="group-h">In the collection <span>${recs.length}</span>${recs.filter((x) => x.soundbite).length > 1 ? `<button class="more" data-radio>${icon('radio', 14)}Play them all</button>` : ''}</h2>
    <div class="grid">${recs.map(recordCard).join('')}</div>
    ${owned.length ? `<h2 class="group-h">Related artists you own <span>${owned.length}</span></h2>
      <p class="note">Deezer lists these as related to ${esc(a.name)}.</p>
      <div class="artist-grid small">${owned.map((b) => artistCard(b, false)).join('')}</div>` : ''}
    ${genreSimilar.length ? `<h2 class="group-h">Similar sound</h2><p class="note">Artists in the collection with the most genre tags in common.</p>
      <div class="artist-grid small">${genreSimilar.map((b) => artistCard(b, false)).join('')}</div>` : ''}
    ${a.relatedMissing.length ? `<h2 class="group-h">Not in the collection yet</h2><p class="note">Related artists on Deezer that aren't on the shelf. Ideas for the next record store trip.</p>
      <div class="chips">${a.relatedMissing.slice(0, 16).map((n) => `<a class="chip ghost" href="https://www.deezer.com/search/${encodeURIComponent(n)}" target="_blank" rel="noopener">${esc(n)}</a>`).join('')}</div>` : ''}
    <div class="links">${Object.entries({ Wikipedia: a.links.wikipedia, Deezer: a.links.deezer, MusicBrainz: a.links.musicbrainz }).filter(([, u]) => u).map(([n, u]) => `<a class="btn ghost small" href="${esc(u)}" target="_blank" rel="noopener">${n}${icon('arrow-up-right', 14)}</a>`).join('')}</div>
  </div>`;
  app.browseList = recs.map((x) => x.id);
  el.querySelector('[data-radio]')?.addEventListener('click', () => playAll(recs));
  document.title = `${a.name} · Kevin's Collection`;
  return wirePlayButtons(el, m);
}
