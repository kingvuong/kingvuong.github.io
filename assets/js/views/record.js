// The record detail drawer: everything known about one album.
import { FAMILY, fmtDuration, fmtTrackTime, locationLabel, shelfPosition, artURL } from '../data.js';
import { esc, coverImg, playButton, wirePlayButtons, familyDot } from '../ui.js';
import { openEditor } from './edit.js';

export function renderRecord(panel, app, rec) {
  const m = app.model;
  const artist = m.artistByName.get(rec.artist);
  const pos = shelfPosition(m, rec);
  const similar = m.similar(rec, 10);
  const list = navList(app, rec);
  const i = list.indexOf(rec);
  const prev = list[i - 1], next = list[i + 1];
  const discs = new Set(rec.tracks.map((t) => t.d || 1)).size;
  const facts = [
    rec.year && ['Released', rec.released?.length >= 10 ? new Date(rec.released + 'T12:00').toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' }) : rec.year],
    rec.type && ['Type', [rec.type, ...rec.secondary].join(' · ')],
    rec.label && ['Label', rec.label],
    rec.durationSec && ['Length', `${fmtDuration(rec.durationSec)}${rec.trackCount ? ` · ${rec.trackCount} tracks` : ''}`],
    rec.fans != null && ['Deezer fans', rec.fans.toLocaleString()],
    rec.added && ['Added', new Date(rec.added + 'T12:00').toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })],
  ].filter(Boolean);
  const links = [
    ['Spotify', rec.links.spotify], ['Apple Music', rec.links.apple], ['Deezer', rec.links.deezer],
    ['Wikipedia', rec.links.wikipedia], ['MusicBrainz', rec.links.musicbrainz],
  ].filter(([, u]) => u);
  const accent = rec.colors?.accent || '#e9b872';

  panel.style.setProperty('--accent-rec', accent);
  panel.innerHTML = `
  <div class="rd" style="--rec-bg:${rec.colors?.average || '#2a2420'}">
    <div class="rd-bar">
      <button class="icon-btn" data-close aria-label="Close">✕</button>
      <div class="rd-nav">
        ${prev ? `<a class="icon-btn" href="#/record/${prev.id}" aria-label="Previous record" title="Previous (←)">‹</a>` : ''}
        ${next ? `<a class="icon-btn" href="#/record/${next.id}" aria-label="Next record" title="Next (→)">›</a>` : ''}
      </div>
    </div>
    <div class="rd-hero">
      <div class="rd-sleeve">
        <div class="rd-disc" style="--label:url('${artURL(rec.thumb || rec.art)}')"></div>
        ${coverImg(rec, { full: true, cls: 'rd-cover', lazy: false })}
      </div>
      <div class="rd-head">
        <div class="eyebrow">${familyDot(rec.family)} ${esc(FAMILY[rec.family].name)}</div>
        <h2 class="rd-title">${esc(rec.album)}</h2>
        <a class="rd-artist" href="#/artist/${artist.id}">${esc(rec.artist)}</a>
        <div class="rd-actions">
          ${playButton(rec, null, { label: rec.soundbite ? `Soundbite: ${rec.soundbite.t}` : '', cls: 'big' })}
          ${rec.location && rec.location !== 'Wall' ? `<a class="btn ghost" href="#/shelf/${rec.location}/${rec.id}">Find on shelf</a>` : ''}
          <button class="btn ghost" data-edit>Edit or move</button>
        </div>
        <div class="rd-where">${esc(locationLabel(rec.location))}${/^\d$/.test(rec.location) ? `, record ${pos.n} of ${pos.of} from the left` : ''}</div>
      </div>
    </div>

    ${rec.tags.length ? `<div class="chips">${rec.tags.slice(0, 10).map((t) => `<a class="chip" href="#/genre/${m.genres.find((g) => g.name === t)?.id || ''}">${esc(t)}</a>`).join('')}</div>` : ''}

    ${facts.length ? `<dl class="facts">${facts.map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>` : ''}

    ${rec.wiki ? `<section class="rd-sec"><h3>About</h3><p class="prose">${esc(rec.wiki.extract)}</p><a class="more" href="${esc(rec.wiki.url)}" target="_blank" rel="noopener">Read more on Wikipedia</a></section>` : ''}

    ${rec.tracks.length ? `<section class="rd-sec"><h3>Tracklist</h3>
      <ol class="tracks">${rec.tracks.map((t) => `<li>
        ${discs > 1 && t.n === 1 ? `<div class="disc-h">Disc ${t.d}</div>` : ''}
        <span class="tn">${t.n}</span>${playButton(rec, t, { cls: 'mini' }) || '<span class="play-spacer"></span>'}
        <span class="tt">${esc(t.t)}${rec.soundbite === t ? ' <span class="badge">soundbite</span>' : ''}</span>
        <span class="td">${fmtTrackTime(t.ms)}</span></li>`).join('')}</ol>
      <p class="note">30-second previews from Apple Music.</p></section>` : ''}

    ${rec.spotifyId ? `<section class="rd-sec"><h3>Listen</h3>
      <div class="embed" data-embed="${rec.spotifyId}"><button class="btn ghost">Load the Spotify player</button></div></section>` : ''}

    ${artist.wiki || artist.records.length > 1 ? `<section class="rd-sec"><h3>About ${esc(rec.artist)}</h3>
      ${artist.wiki ? `<p class="prose clamp">${esc(artist.wiki.extract)}</p>` : ''}
      ${artist.records.length > 1 ? `<div class="mini-row">${artist.records.filter((r) => r !== rec).map((r) => `<a href="#/record/${r.id}" title="${esc(r.album)}">${coverImg(r)}</a>`).join('')}</div>` : ''}
      <a class="more" href="#/artist/${artist.id}">All about ${esc(rec.artist)}</a></section>` : ''}

    ${similar.length ? `<section class="rd-sec"><h3>Connected in your collection</h3>
      <div class="sim">${similar.map(({ r, why }) => `<a class="sim-item" href="#/record/${r.id}">${coverImg(r)}<div><b>${esc(r.album)}</b><span>${esc(r.artist)}</span><em>${esc(why.join(' · '))}</em></div></a>`).join('')}</div></section>` : ''}

    ${links.length ? `<div class="links">${links.map(([n, u]) => `<a class="btn ghost small" href="${esc(u)}" target="_blank" rel="noopener">${n} ↗</a>`).join('')}</div>` : ''}
    ${!rec.matched.itunes && !rec.matched.deezer && !rec.matched.mb ? `<p class="note">No album info found for this record yet. It is looked up automatically after it's added; a bad match can be fixed in data/overrides.json.</p>` : ''}
  </div>`;

  const offAudio = wirePlayButtons(panel, m);
  panel.querySelector('[data-edit]').onclick = () => openEditor(app, rec);
  const embed = panel.querySelector('[data-embed]');
  embed?.querySelector('button').addEventListener('click', () => {
    embed.innerHTML = `<iframe title="Spotify player" src="https://open.spotify.com/embed/album/${embed.dataset.embed}?utm_source=generator&theme=0" width="100%" height="352" frameborder="0" allow="autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture" loading="lazy"></iframe>`;
  });
  // Slide the record out of the sleeve once the cover has loaded
  const sleeve = panel.querySelector('.rd-sleeve');
  requestAnimationFrame(() => setTimeout(() => sleeve.classList.add('out'), 120));

  const onKey = (e) => {
    if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName)) return;
    if (e.key === 'ArrowLeft' && prev) app.go(`#/record/${prev.id}`);
    if (e.key === 'ArrowRight' && next) app.go(`#/record/${next.id}`);
  };
  document.addEventListener('keydown', onKey);
  return () => { offAudio(); document.removeEventListener('keydown', onKey); };
}

// Prev/next follow whatever list the person was browsing (set by the Records page).
function navList(app, rec) {
  const ids = app.browseList;
  if (ids?.includes(rec.id)) return ids.map((id) => app.model.byId.get(id)).filter(Boolean);
  return app.model.records;
}
