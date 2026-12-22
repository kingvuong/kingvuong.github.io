// Genres grouped into families, and a page per genre tag.
import { FAMILIES, FAMILY } from '../data.js';
import { playAll } from '../audio.js';
import { esc, recordCard, wirePlayButtons, coverImg, plural, familyDot, icon } from '../ui.js';

export function mount(el, app, r) {
  return r.name === 'genre' ? mountGenre(el, app, r.parts[1]) : mountIndex(el, app);
}

function mountIndex(el, app) {
  const m = app.model;
  const fams = FAMILIES.map((f) => ({ ...f, recs: m.records.filter((x) => x.family === f.id), tags: m.genres.filter((g) => g.family === f.id) }))
    .filter((f) => f.recs.length).sort((a, b) => b.recs.length - a.recs.length);
  const max = Math.max(...m.genres.map((g) => g.records.length));
  el.innerHTML = `<div class="page wide">
    <div class="page-head"><h1>Genres</h1>
      <p class="lede">${m.genres.length} genre tags, grouped into ${fams.length} families. Each record sits in the family its tags lean toward most. Tags come from MusicBrainz, Deezer and Apple.</p></div>
    ${fams.map((f) => `<section class="fam-sec" style="--c:${f.color}">
      <div class="fam-head">
        <h2>${esc(f.name)}</h2><span class="stat">${plural(f.recs.length, 'record')} · ${Math.round((f.recs.length / m.records.length) * 100)}%</span>
        <a class="more" href="#/records?family=${f.id}">See all${icon('chevron-right', 14)}</a>
      </div>
      <div class="fam-bar"><span style="width:${((f.recs.length / fams[0].recs.length) * 100).toFixed(1)}%"></span></div>
      <div class="cover-strip">${f.recs.slice().sort((a, b) => (b.fans || 0) - (a.fans || 0)).slice(0, 14).map((x) => `<a href="#/record/${x.id}" title="${esc(x.album)} · ${esc(x.artist)}">${coverImg(x, { size: 'sm' })}</a>`).join('')}</div>
      <div class="tag-cloud">${f.tags.filter((g) => g.records.length > 0).slice(0, 40).map((g) =>
        `<a class="tag" href="#/genre/${g.id}" style="--s:${(0.8 + (g.records.length / max) * 1.1).toFixed(2)}">${esc(g.name)} <span>${g.records.length}</span></a>`).join('')}</div>
    </section>`).join('')}
  </div>`;
}

function mountGenre(el, app, id) {
  const m = app.model;
  const g = m.genreById.get(id);
  if (!g) { el.innerHTML = '<div class="page"><h1>Genre not found</h1><a href="#/genres">All genres</a></div>'; return; }
  const recs = g.records.slice().sort((a, b) => (a.year || 0) - (b.year || 0));
  // Other tags that show up alongside this one
  const co = new Map();
  for (const r of recs) for (const t of r.tags.slice(0, 8)) if (t !== g.name) co.set(t, (co.get(t) || 0) + 1);
  const near = [...co].sort((a, b) => b[1] - a[1]).slice(0, 14).map(([t, n]) => ({ g: m.genres.find((x) => x.name === t), n })).filter((x) => x.g);
  const artists = [...new Set(recs.map((r) => r.artist))];
  const years = recs.map((r) => r.year).filter(Boolean);
  el.innerHTML = `<div class="page wide">
    <div class="page-head">
      <div class="kicker">${familyDot(g.family)}<a href="#/genres">Genres</a> · ${esc(FAMILY[g.family].name)}</div>
      <h1>${esc(g.name)}</h1>
      <p class="lede">${plural(recs.length, 'record')} by ${plural(artists.length, 'artist')}${years.length ? `, ${Math.min(...years)} to ${Math.max(...years)}` : ''}.</p>
      ${near.length ? `<div class="chips"><span class="chips-label">Often with</span>${near.map(({ g: x, n }) => `<a class="chip" href="#/genre/${x.id}">${esc(x.name)} <span>${n}</span></a>`).join('')}</div>` : ''}
    </div>
    ${recs.filter((x) => x.soundbite).length > 1 ? `<button class="btn" data-radio style="margin-bottom:26px">${icon('radio', 17)}Play them all</button>` : ''}
    <div class="grid">${recs.map(recordCard).join('')}</div>
  </div>`;
  app.browseList = recs.map((x) => x.id);
  el.querySelector('[data-radio]')?.addEventListener('click', () => playAll(recs));
  document.title = `${g.name} · Kevin's Collection`;
  return wirePlayButtons(el, m);
}
