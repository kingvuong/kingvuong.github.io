// The record detail drawer: everything known about one album.
import { FAMILY, fmtDuration, fmtTrackTime, locationLabel, shelfPosition, artURL, CUBBIES } from '../data.js';
import { esc, coverImg, playButton, wirePlayButtons, familyDot, icon, toast, share } from '../ui.js';
import { canLog, isFav, setFav, logPlay, removePlay, playCounts, onDiary } from '../diary.js';
import { onAudio, onProgress, state as audioState } from '../audio.js';
import { openEditor } from './edit.js';
import { pushOp, hasToken } from '../github.js';
import { hasDiscogs } from '../discogs.js';

const ordinal = (n) => `${n}${['th', 'st', 'nd', 'rd'][(n % 100 > 10 && n % 100 < 14) || n % 10 > 3 ? 0 : n % 10]}`;
const clock = (sec) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;

export function renderRecord(panel, app, rec) {
  const m = app.model;
  const artist = m.artistByName.get(rec.artist);
  const pos = shelfPosition(m, rec);
  const similar = m.similar(rec, 10);
  const list = navList(app, rec);
  const i = list.indexOf(rec);
  const prev = list[i - 1], next = list[i + 1];
  const discs = new Set(rec.tracks.map((t) => t.d || 1)).size;
  const shelved = /^[1-8]$/.test(rec.location);
  const where = shelved ? `${locationLabel(rec.location)} · ${pos.n === 1 ? 'first' : ordinal(pos.n)} from the left` : locationLabel(rec.location);
  const facts = [
    rec.year && ['Released', rec.released?.length >= 10 ? new Date(rec.released + 'T12:00').toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' }) : rec.year],
    rec.type && ['Type', [rec.type, ...rec.secondary].join(' · ')],
    (rec.row.Label || rec.label) && ['Label', rec.row.Label || rec.label, `#/records?q=${encodeURIComponent(rec.row.Label || rec.label)}`],
    rec.fans != null && ['Deezer fans', rec.fans.toLocaleString()],
    rec.added && ['Added', new Date(rec.added + 'T12:00').toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })],
  ].filter(Boolean);
  // Your copy: the pressing details saved from a barcode scan.
  const pressing = [
    rec.row['Catalog#'] && ['Catalog number', rec.row['Catalog#']],
    rec.row.Format && ['Format', rec.row.Format],
    (rec.row.Pressed || rec.row.Country) && ['Pressed', [rec.row.Pressed, rec.row.Country].filter(Boolean).join(' · ')],
    rec.row.Barcode && ['Barcode', rec.row.Barcode],
  ].filter(Boolean);
  if (pressing.length) facts.push(...pressing);
  const stats = [rec.year && [rec.year, 'released'], rec.durationSec && [fmtDuration(rec.durationSec), 'length'], rec.trackCount && [rec.trackCount, 'tracks']].filter(Boolean);
  // The records standing either side of it (or next in the list being browsed).
  const near = list.slice(Math.max(0, Math.min(i - 2, list.length - 5))).slice(0, 5);
  const inCubby = (c) => m.records.filter((r) => r.location === c).length;
  const links = [
    ['Spotify', rec.links.spotify], ['Apple Music', rec.links.apple], ['Deezer', rec.links.deezer],
    ['Wikipedia', rec.links.wikipedia], ['MusicBrainz', rec.links.musicbrainz],
    ['Discogs', rec.row.Discogs && /^\d+$/.test(rec.row.Discogs) ? `https://www.discogs.com/release/${rec.row.Discogs}` : null],
  ].filter(([, u]) => u);
  const genreId = (t) => m.genres.find((g) => g.name === t)?.id;
  const sb = rec.soundbite;

  panel.innerHTML = `
  <div class="rd">
    <div class="rd-art"><div class="rd-stage"><div class="rd-sleeve">
      <div class="rd-disc" style="--label:url('${artURL(rec.small || rec.thumb || rec.art)}')"></div>
      ${coverImg(rec, { size: 'lg', cls: 'rd-cover', lazy: false })}
    </div>
    <div class="rd-under">
      <div class="rd-near">${near.map((r) => `<a ${r === rec ? 'aria-current="true"' : 'data-step'} href="#/record/${r.id}" title="${esc(`${r.album} by ${r.artist}`)}">${coverImg(r, { size: 'sm' })}</a>`).join('')}</div>
      <button class="btn" data-slide>Slide the record in</button>
    </div></div></div>
    <div class="rd-main">
    <div class="rd-bar">
      <button class="icon-btn" data-close aria-label="Close" title="Close (Esc)">${icon('x', 18)}</button>
      <div class="rd-nav">
        ${canLog() ? `<button class="icon-btn" data-fav aria-label="Favourite"></button>` : ''}
        <button class="icon-btn" data-share aria-label="Share this record" title="Share">${icon('share-2', 17)}</button>
        ${prev ? `<a class="icon-btn" data-step href="#/record/${prev.id}" aria-label="Previous record" title="Previous (←)">${icon('chevron-left', 18)}</a>` : ''}
        ${next ? `<a class="icon-btn" data-step href="#/record/${next.id}" aria-label="Next record" title="Next (→)">${icon('chevron-right', 18)}</a>` : ''}
      </div>
    </div>
    <div class="rd-hero">
      <div class="rd-head">
        <h2 class="rd-title">${esc(rec.album)}</h2>
        <div class="rd-artist"><a href="#/artist/${artist.id}">${esc(rec.artist)}</a></div>
        ${stats.length ? `<dl class="rd-stats">${stats.map(([v, k]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>` : ''}
        <div class="chips">
          <a class="chip" href="#/records?family=${rec.family}">${familyDot(rec.family)}${esc(FAMILY[rec.family].name)}</a>
          ${rec.tags.slice(0, 4).map((t) => genreId(t) ? `<a class="chip" href="#/genre/${genreId(t)}">${esc(t)}</a>` : `<span class="chip">${esc(t)}</span>`).join('')}
        </div>
        ${sb?.p ? `<div class="capsule" data-capsule>
          ${playButton(rec, sb)}
          <div class="cap-body"><div class="cap-top"><span data-cap-title>${esc(sb.t)}</span><span data-cap-time>Soundbite</span></div><div class="cap-bar"><span data-cap-bar></span></div></div>
        </div>` : ''}
        <div class="rd-actions">
          ${canLog() ? `<a class="btn primary" href="#/spin/${rec.id}">${icon('disc-3', 17)}Put it on</a>` : ''}
          ${shelved ? `<a class="btn" href="#/shelf/${rec.location}/${rec.id}">${icon('rotate-3d', 16)}Find on shelf</a>` : ''}
          <button class="btn" data-edit>${icon('pencil', 16)}Edit or move</button>
        </div>
        <p class="rd-plays" data-plays></p>
      </div>
    </div>

    ${rec.tracks.length ? `<section class="rd-sec" id="rd-tracks"><h3>Tracklist</h3>
      <ol class="tracks">${rec.tracks.map((t) => `<li>
        ${discs > 1 && t.n === 1 ? `<div class="disc-h">Disc ${t.d}</div>` : ''}
        <span class="tn">${t.n}</span>${playButton(rec, t, { cls: 'mini' }) || '<span class="play-spacer"></span>'}
        <span class="tt">${esc(t.t)}${sb === t ? '<span class="badge">soundbite</span>' : ''}</span>
        <span class="td">${fmtTrackTime(t.ms)}</span></li>`).join('')}</ol>
      <p class="note">30-second previews from ${rec.matched.itunes && !String(sb?.p).startsWith('deezer') ? 'Apple Music' : 'Deezer'}.</p></section>` : ''}

    <section class="rd-sec"><h3>Where it lives</h3><p class="note" style="margin:0">${esc(where)}</p>
      <div class="where">${CUBBIES.map((c) => {
        const attrs = `style="--n:${Math.min(100, inCubby(c) * 2)}%" ${c === rec.location ? 'aria-current="true"' : ''}`;
        return hasToken() ? `<button type="button" data-to="${c}" aria-label="Move to cubby ${c}" title="Move to cubby ${c}" ${attrs}>${c}</button>` : `<a href="#/shelf/${c}" aria-label="Cubby ${c}, ${inCubby(c) || 'no'} records" title="Open cubby ${c}" ${attrs}>${c}</a>`;
      }).join('')}</div></section>

    ${facts.length ? `<dl class="facts">${facts.map(([k, v, to]) => `<div><dt>${k}</dt><dd>${to ? `<a href="${esc(to)}">${esc(v)}</a>` : esc(v)}</dd></div>`).join('')}</dl>` : ''}
    ${hasDiscogs() ? '<section class="rd-sec dg-rd" data-dg-rd><h3>On Discogs</h3><div data-dg-body><span class="spin" aria-hidden="true"></span></div></section>' : ''}

    ${rec.wiki ? `<section class="rd-sec"><h3>About the record</h3><p class="prose">${esc(rec.wiki.extract)}</p><a class="more" href="${esc(rec.wiki.url)}" target="_blank" rel="noopener">Read more on Wikipedia${icon('arrow-up-right', 14)}</a></section>` : ''}

    ${rec.tags.length > 4 ? `<section class="rd-sec"><h3>Tagged</h3><div class="chips">${rec.tags.slice(4, 16).map((t) => genreId(t) ? `<a class="chip ghost" href="#/genre/${genreId(t)}">${esc(t)}</a>` : `<span class="chip ghost">${esc(t)}</span>`).join('')}</div></section>` : ''}

    ${rec.spotifyId ? `<section class="rd-sec"><h3>Listen</h3>
      <div class="embed" data-embed="${rec.spotifyId}"><button class="btn">${icon('audio-lines', 16)}Load the Spotify player</button></div></section>` : ''}

    ${artist.wiki || artist.records.length > 1 ? `<section class="rd-sec"><h3>About ${esc(rec.artist)}</h3>
      ${artist.wiki ? `<p class="prose clamp">${esc(artist.wiki.extract)}</p>` : ''}
      ${artist.records.length > 1 ? `<div class="mini-row">${artist.records.filter((r) => r !== rec).map((r) => `<a href="#/record/${r.id}" title="${esc(r.album)}">${coverImg(r, { size: 'sm' })}</a>`).join('')}</div>` : ''}
      <a class="more" href="#/artist/${artist.id}">All about ${esc(rec.artist)}${icon('chevron-right', 14)}</a></section>` : ''}

    ${similar.length ? `<section class="rd-sec"><h3>Connected in your collection</h3>
      <div class="sim">${similar.map(({ r, why }) => `<a class="sim-item" href="#/record/${r.id}">${coverImg(r, { size: 'sm' })}<div><b>${esc(r.album)}</b><span>${esc(r.artist)}</span><em>${esc(why.join(' · '))}</em></div></a>`).join('')}</div></section>` : ''}

    ${links.length ? `<div class="links">${links.map(([n, u]) => `<a class="btn ghost small" href="${esc(u)}" target="_blank" rel="noopener">${n}${icon('arrow-up-right', 14)}</a>`).join('')}</div>` : ''}
    ${!rec.matched.itunes && !rec.matched.deezer && !rec.matched.mb ? `<p class="note">No album info found for this record yet. It is looked up automatically after it's added; a bad match can be fixed in data/overrides.json.</p>` : ''}
    </div>
  </div>`;

  const offAudio = wirePlayButtons(panel, m);
  panel.querySelector('[data-edit]').onclick = () => openEditor(app, rec);
  const dgBox = panel.querySelector('[data-dg-rd]');
  if (dgBox) import('./record-discogs.js').then((m) => m.fill(dgBox.querySelector('[data-dg-body]'), app, rec));
  // Left and right step through the list without piling up in the back button.
  panel.querySelectorAll('[data-step]').forEach((a) => a.addEventListener('click', (e) => { if (e.metaKey || e.ctrlKey) return; e.preventDefault(); app.swap(a.getAttribute('href')); }));
  panel.querySelector('[data-share]').onclick = () => share({ title: `${rec.album} by ${rec.artist}`, url: `${location.origin}/r/${rec.id}/` });
  const favBtn = panel.querySelector('[data-fav]'), playsEl = panel.querySelector('[data-plays]');
  const attempt = (fn) => { try { return fn(); } catch (err) { toast(err.message, 6000); return null; } };
  const drawDiary = () => {
    if (favBtn) { const on = isFav(rec.key); favBtn.innerHTML = icon(on ? 'heart-on' : 'heart', 17); favBtn.setAttribute('aria-pressed', on); favBtn.classList.toggle('fav', on); }
    const c = playCounts().get(rec.key);
    const when = c && new Date(c.last).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
    playsEl.innerHTML = `${c ? `Played ${c.n === 1 ? 'once' : `${c.n} times`}, last on ${when}.` : canLog() ? 'Not played yet.' : ''}${canLog() ? ' <button class="linkish" data-log>Log a play without the timer</button>' : ''}`;
  };
  drawDiary();
  const offDiary = onDiary(drawDiary);
  if (favBtn) favBtn.onclick = () => attempt(() => setFav(rec.key, !isFav(rec.key)));
  playsEl.addEventListener('click', (e) => {
    if (!e.target.closest('[data-log]')) return;
    const id = attempt(() => logPlay(rec.key));
    if (id) toast(`Logged a play of ${rec.album}.`, 5000, { label: 'Undo', run: () => removePlay(id) });
  });
  const embed = panel.querySelector('[data-embed]');
  embed?.querySelector('button').addEventListener('click', () => {
    embed.innerHTML = `<iframe title="Spotify player" src="https://open.spotify.com/embed/album/${embed.dataset.embed}?utm_source=generator&theme=0" width="100%" height="352" frameborder="0" allow="autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture" loading="lazy"></iframe>`;
  });

  // The capsule follows whatever track of this record is playing.
  let offCap = () => {}, offProg = () => {};
  const cap = panel.querySelector('[data-capsule]');
  if (cap) {
    const title = cap.querySelector('[data-cap-title]'), time = cap.querySelector('[data-cap-time]'), bar = cap.querySelector('[data-cap-bar]');
    let mine = false;
    const sync = (s) => {
      mine = s.rec === rec;
      title.textContent = mine ? s.track.t : sb.t;
      if (!mine) { bar.style.transform = 'scaleX(0)'; time.textContent = 'Soundbite'; }
      else if (s.loading) time.textContent = 'Loading…';
    };
    sync(audioState());
    offCap = onAudio(sync);
    offProg = onProgress((p, t, d) => {
      if (!mine) return;
      bar.style.transform = `scaleX(${p})`;
      if (d) time.textContent = `${clock(t)} / ${clock(d)}`;
    });
  }

  // Slide the record out of the sleeve once the cover has loaded
  const sleeve = panel.querySelector('.rd-sleeve');
  const slide = panel.querySelector('[data-slide]');
  const setOut = (out) => { sleeve.classList.toggle('out', out); slide.textContent = out ? 'Slide the record in' : 'Slide the record out'; };
  requestAnimationFrame(() => setTimeout(() => setOut(true), 120));
  slide.onclick = () => setOut(!sleeve.classList.contains('out'));

  panel.querySelector('.where').addEventListener('click', (e) => {
    const to = e.target.closest('[data-to]')?.dataset.to;
    if (!to || to === rec.location) return;
    // Undo is a move back to the same spot, since the first move may already be saved by then.
    const cubby = m.records.filter((r) => r.location === rec.location), left = cubby[cubby.indexOf(rec) - 1];
    const back = () => attempt(() => pushOp({ t: 'move', key: rec.key, copy: rec.copy, to: rec.location, ...(shelved && { place: left ? { key: left.key, copy: left.copy } : 'first' }) }));
    attempt(() => pushOp({ t: 'move', key: rec.key, copy: rec.copy, to }));
    toast(`Moved ${rec.album} to cubby ${to}.`, 5000, { label: 'Undo', run: back });
  });

  const onKey = (e) => {
    if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName) || document.querySelector('.modal, .scanner, .search-overlay:not([hidden])')) return;
    if (e.key === 'ArrowLeft' && prev) app.swap(`#/record/${prev.id}`);
    if (e.key === 'ArrowRight' && next) app.swap(`#/record/${next.id}`);
  };
  document.addEventListener('keydown', onKey);
  return () => { offAudio(); offDiary(); offCap(); offProg(); document.removeEventListener('keydown', onKey); };
}

// Prev/next follow whatever list the person was browsing (set by the Records page).
function navList(app, rec) {
  const ids = app.browseList;
  if (ids?.includes(rec.id)) return ids.map((id) => app.model.byId.get(id)).filter(Boolean);
  return app.model.records;
}
