// Discover: what to put on tonight (from the shelf), what's new from the
// artists on it, and who to check out next. The new music comes from
// data/discover.json, refreshed weekly by scripts/discover.mjs.
import { FAMILIES, FAMILY, fmtDuration, recordSimilarity, locationLabel, shelfPosition } from '../data.js';
import { esc, coverImg, playButton, wirePlayButtons, icon, plural } from '../ui.js';
import { play, onAudio, state as audioState } from '../audio.js';
import { seenMap as openedMap, recentlySeen as recentlyOpened } from '../seen.js';
import { canLog, playCounts, plays, isWanted, addWant, removeWant, wantId } from '../diary.js';
import { toast } from '../ui.js';

const MODES = [
  { id: 'surprise', label: 'Surprise me' },
  { id: 'lately', label: 'More like lately' },
  { id: 'dusty', label: 'Dusty corners' },
];
const LENGTHS = [
  { id: 'any', label: 'Any length', ok: () => true },
  { id: 'short', label: 'Under 40 min', ok: (s) => s && s < 40 * 60 },
  { id: 'hour', label: 'About an hour', ok: (s) => s && s >= 40 * 60 && s <= 70 * 60 },
  { id: 'long', label: 'A long one', ok: (s) => s && s > 70 * 60 },
];
const NEWS_FILTERS = [
  { id: 'albums', label: 'Albums & EPs', ok: (x) => !x.reissue && (x.type === 'album' || x.type === 'ep') },
  { id: 'all', label: 'With singles', ok: (x) => !x.reissue },
  { id: 'soon', label: 'Coming soon', ok: (x) => x.upcoming },
];

const DAY = 864e5;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function fmtDate(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  const thisYear = new Date().getFullYear();
  if (!m) return String(y);
  return `${MONTHS[m - 1]}${d ? ` ${d}` : ''}${y !== thisYear ? `, ${y}` : ''}`;
}
function ago(ms) {
  const days = Math.floor((Date.now() - ms) / DAY);
  if (days < 1) return 'today';
  if (days < 2) return 'yesterday';
  if (days < 14) return `${days} days ago`;
  if (days < 60) return `${Math.round(days / 7)} weeks ago`;
  return `${Math.round(days / 30)} months ago`;
}
// Weighted pick without repeats.
function sample(items, weight, n) {
  const pool = items.map((x) => ({ x, w: Math.max(0, weight(x)) })).filter((p) => p.w > 0);
  const out = [];
  while (out.length < n && pool.length) {
    let r = Math.random() * pool.reduce((s, p) => s + p.w, 0);
    const i = pool.findIndex((p) => (r -= p.w) <= 0);
    out.push(pool.splice(i < 0 ? pool.length - 1 : i, 1)[0].x);
  }
  return out;
}

let discoverData = null;
async function loadDiscover() {
  if (discoverData) return discoverData;
  try {
    const r = await fetch('/data/discover.json', { cache: 'no-cache' });
    discoverData = r.ok ? await r.json() : { news: [], recs: [] };
  } catch { discoverData = { news: [], recs: [] }; }
  return discoverData;
}

export function mount(el, app) {
  const m = app.model;
  const mine = canLog();
  // Real plays count for more than a look at the page: both feed the picks.
  const seenMap = () => {
    const out = { ...openedMap() };
    const c = playCounts();
    for (const r of m.records) { const x = c.get(r.key); if (x) out[r.id] = Math.max(out[r.id] || 0, x.last); }
    return out;
  };
  const recentlySeen = () => {
    const recent = plays().slice(0, 6).map((p) => [m.records.find((r) => r.key === p.k)?.id, p.at]).filter(([id]) => id);
    return recent.length >= 3 ? recent : [...recent, ...recentlyOpened()];
  };
  const wantBtn = (artist, album, cover, url) => (mine ? `<button type="button" class="want-btn" data-want data-artist="${esc(artist)}" data-album="${esc(album)}" data-cover="${esc(cover || '')}" data-url="${esc(url || '')}" aria-pressed="${isWanted(artist, album)}" aria-label="Save ${esc(album)} to the wishlist" title="Wishlist">${icon('bookmark', 16)}</button>` : '');
  const state = { mode: 'surprise', length: 'any', family: 'all', news: 'albums', newsAll: false, picks: [] };
  // One copy of each album (duplicates share a key) that's actually on the shelf.
  const shelf = m.records.filter((r, i, all) => all.findIndex((x) => x.key === r.key) === i);
  const families = FAMILIES.filter((f) => shelf.some((r) => r.family === f.id));

  el.innerHTML = `<div class="page wide discover">
    <div class="page-head"><h1>Discover</h1>
      <p class="lede">Something from the shelf to put on now, what's new from the artists on it, and who to listen to next.</p></div>

    <section class="dc-sec">
      <h2 class="group-h">Put something on</h2>
      <div class="toolbar dc-controls">
        <div class="seg" role="group" aria-label="How to pick" data-modes>${MODES.map((x) => `<button type="button" data-mode="${x.id}">${esc(x.label)}</button>`).join('')}</div>
        <label class="select-pill"><span>Mood</span><select data-family aria-label="Genre">
          <option value="all">Anything</option>${families.map((f) => `<option value="${f.id}">${esc(f.name)}</option>`).join('')}</select></label>
        <label class="select-pill"><span>Time</span><select data-length aria-label="Length">${LENGTHS.map((x) => `<option value="${x.id}">${esc(x.label)}</option>`).join('')}</select></label>
        <button class="btn" data-reroll>${icon('dices', 17)}Pick again</button>
      </div>
      <div class="dc-picks" data-picks></div>
      <p class="note" data-picknote></p>
    </section>

    <section class="dc-sec" data-news-sec>
      <h2 class="group-h">New from your artists <span data-news-count></span></h2>
      <div class="toolbar"><div class="seg" role="group" aria-label="Show" data-newsf>${NEWS_FILTERS.map((x) => `<button type="button" data-news="${x.id}">${esc(x.label)}</button>`).join('')}</div></div>
      <div class="grid dc-news" data-news-grid><div class="loading" style="position:relative;height:120px"></div></div>
      <div data-news-more></div>
    </section>

    <section class="dc-sec" data-recs-sec>
      <h2 class="group-h">Artists to check out</h2>
      <p class="note dc-sub">Not on the shelf yet, but close to several artists who are. Tap play for a taste.</p>
      <div class="dc-recs" data-recs></div>
    </section>
  </div>`;

  const $ = (s) => el.querySelector(s);

  // ---------------------------------------------------------------- picks
  function choose() {
    const seen = seenMap();
    const now = Date.now();
    const len = LENGTHS.find((x) => x.id === state.length);
    let pool = shelf.filter((r) => (state.family === 'all' || r.family === state.family) && len.ok(r.durationSec));
    if (!pool.length) pool = shelf.filter((r) => len.ok(r.durationSec));
    const freshness = (r) => {
      const t = seen[r.id];
      if (!t) return 1.4;
      const days = (now - t) / DAY;
      return days < 3 ? 0.08 : days < 14 ? 0.35 : days < 60 ? 0.8 : 1.2;
    };

    if (state.mode === 'lately') {
      // Seeds: what's been opened or played lately; failing that, the newest arrivals.
      let seeds = recentlySeen().slice(0, 6).map(([id]) => m.byId.get(id)).filter(Boolean);
      const fromHistory = seeds.length > 0;
      if (!fromHistory) seeds = shelf.filter((r) => r.added).sort((a, b) => b.added.localeCompare(a.added)).slice(0, 6);
      const seedKeys = new Set(seeds.map((s) => s.key));
      const scored = pool.filter((r) => !seedKeys.has(r.key)).map((r) => {
        let best = null, s = 0;
        for (const seed of seeds) { const v = recordSimilarity(m, seed, r); if (v > s) { s = v; best = seed; } }
        return { r, s: s * freshness(r), seed: best };
      }).filter((x) => x.seed).sort((a, b) => b.s - a.s).slice(0, 14);
      return sample(scored, (x) => x.s, 4).map((x) => ({ r: x.r, why: `${fromHistory ? 'Like' : 'Goes with your new'} ${x.seed.album}` }));
    }
    if (state.mode === 'dusty') {
      const counts = playCounts();
      const never = pool.filter((r) => (counts.size ? !counts.has(r.key) : !seen[r.id]));
      const list = never.length >= 4 ? sample(never, () => 1, 4)
        : pool.slice().sort((a, b) => (seen[a.id] || 0) - (seen[b.id] || 0)).slice(0, 4);
      return list.map((r) => ({ r, why: counts.get(r.key) ? `Last played ${ago(counts.get(r.key).last)}` : seen[r.id] ? `Last opened ${ago(seen[r.id])}` : mine ? 'Not played yet' : 'Not opened here yet' }));
    }
    return sample(pool, freshness, 4).map((r) => ({ r, why: r.year ? `${r.year}${r.durationSec ? ` · ${fmtDuration(r.durationSec)}` : ''}` : fmtDuration(r.durationSec) }));
  }

  function renderPicks(reroll = true) {
    if (reroll) state.picks = choose();
    el.querySelectorAll('[data-mode]').forEach((b) => b.classList.toggle('on', b.dataset.mode === state.mode));
    $('[data-picks]').innerHTML = state.picks.length ? state.picks.map(({ r, why }, i) => {
      const onShelf = /^[1-8]$/.test(r.location);
      const pos = onShelf ? shelfPosition(m, r) : null;
      return `<article class="dc-pick${i === 0 ? ' lead' : ''}">
        <a class="dc-art" href="#/record/${esc(r.id)}">${coverImg(r, { size: i === 0 ? 'lg' : 'md' })}</a>
        <div class="dc-body">
          <a class="dc-title" href="#/record/${esc(r.id)}">${esc(r.album)}</a>
          <div class="dc-artist">${esc(r.artist)}</div>
          <div class="dc-why">${esc(why)}</div>
          <div class="dc-actions">
            ${mine ? `<a class="btn small primary" href="#/spin/${esc(r.id)}">${icon('disc-3', 15)}Put it on</a>` : ''}
            ${playButton(r, null, { label: 'Soundbite' })}
            ${onShelf ? `<a class="btn ghost small" href="#/shelf/${r.location}/${esc(r.id)}">${icon('map-pin', 15)}Cubby ${r.location}, ${pos.n} of ${pos.of}</a>` : `<span class="note">${esc(locationLabel(r.location))}</span>`}
          </div>
        </div></article>`;
    }).join('') : `<p class="empty">Nothing on the shelf matches that. Try another mood or length.</p>`;
    const n = Object.keys(seenMap()).length;
    $('[data-picknote]').textContent = n
      ? `Picks lean away from the ${plural(n, 'record')} you've opened or listened to here lately (kept only in this browser).`
      : "Picks get smarter as you open records and play soundbites here (kept only in this browser).";
  }

  el.querySelector('[data-modes]').addEventListener('click', (e) => {
    const b = e.target.closest('[data-mode]');
    if (b) { state.mode = b.dataset.mode; renderPicks(); }
  });
  $('[data-family]').addEventListener('change', (e) => { state.family = e.target.value; renderPicks(); });
  $('[data-length]').addEventListener('change', (e) => { state.length = e.target.value; renderPicks(); });
  $('[data-reroll]').addEventListener('click', () => renderPicks());
  const onWant = (e) => {
    const b = e.target.closest('[data-want]');
    if (!b) return;
    e.preventDefault();
    const { artist, album, cover, url } = b.dataset;
    const on = !isWanted(artist, album);
    try { on ? addWant({ artist, album, cover, url }) : removeWant(wantId(artist, album)); } catch (err) { return toast(err.message, 6000); }
    b.setAttribute('aria-pressed', on);
    if (on) toast(`${album} is on your wishlist.`, 4000, { label: 'Open it', run: () => app.go('#/wishlist') });
  };
  el.addEventListener('click', onWant);
  const unwire = wirePlayButtons(el, m);
  renderPicks();

  // ---------------------------------------------------------------- new music
  let unsub = () => {};
  loadDiscover().then((data) => { if (el.isConnected) unsub = showNewMusic(data); });
  return () => { unwire?.(); unsub(); el.removeEventListener('click', onWant); };

  function showNewMusic(data) {
    const news = (data.news || []);
    const recs = (data.recs || []);
    const artistLink = (name) => {
      const a = m.artistByName.get(name);
      return a ? `<a href="#/artist/${a.id}">${esc(name)}</a>` : esc(name);
    };
    const TYPE = { album: 'Album', ep: 'EP', single: 'Single', compilation: 'Compilation' };

    function renderNews() {
      el.querySelectorAll('[data-newsf] [data-news]').forEach((b) => b.classList.toggle('on', b.dataset.news === state.news));
      if (!news.length) {
        $('[data-news-grid]').outerHTML = `<p class="empty dc-empty" data-news-grid>New releases show up here after the weekly lookup runs (Mondays).</p>`;
        el.querySelector('[data-newsf]').hidden = true;
        return;
      }
      const f = NEWS_FILTERS.find((x) => x.id === state.news);
      const list = news.filter(f.ok);
      const shown = state.newsAll ? list : list.slice(0, 18);
      const soon = news.filter((x) => x.upcoming).length;
      $('[data-news-count]').textContent = `${list.length}${soon && state.news !== 'soon' ? ` · ${soon} coming soon` : ''}`;
      $('[data-news-grid]').innerHTML = shown.map((x) => `<div class="dc-cell"><a class="card dc-new" href="${esc(x.url)}" target="_blank" rel="noopener">
          <div class="card-art">${x.cover ? `<img src="${esc(x.cover)}" alt="" loading="lazy" width="250" height="250" onerror="this.replaceWith(Object.assign(document.createElement('span'),{className:'dc-nocover'}))">` : '<span class="dc-nocover"></span>'}
            <span class="dc-badge${x.upcoming ? ' soon' : ''}">${x.upcoming ? `Out ${fmtDate(x.date)}` : fmtDate(x.date)}</span></div>
          <div class="card-title">${esc(x.title)}</div>
          <div class="card-sub">${esc(x.artist)} · ${TYPE[x.type] || 'Release'}</div></a>${wantBtn(x.artist, x.title, x.cover, x.url)}</div>`).join('')
        || '<p class="empty">Nothing here right now.</p>';
      $('[data-news-more]').innerHTML = list.length > shown.length ? `<button class="btn ghost" data-news-all>Show all ${list.length}</button>` : '';
    }
    el.querySelector('[data-newsf]').addEventListener('click', (e) => {
      const b = e.target.closest('[data-news]');
      if (b) { state.news = b.dataset.news; state.newsAll = false; renderNews(); }
    });
    $('[data-news-more]').addEventListener('click', (e) => { if (e.target.closest('[data-news-all]')) { state.newsAll = true; renderNews(); } });
    renderNews();

    // Who to listen to next, with a preview of their best-known track.
    const pseudo = new Map(); // id -> a record-like object the player understands
    const recRecord = (x) => {
      const id = `dz-${x.deezer}`;
      if (!pseudo.has(id)) {
        pseudo.set(id, {
          id, artist: x.name, album: x.start?.title || x.name, colors: null, external: x.start?.url || x.url,
          art: x.start?.cover || x.picture, small: x.start?.cover || x.picture, thumb: x.start?.cover || x.picture,
          tracks: (x.tracks || []).map((t, i) => ({ d: 1, n: i + 1, t: t.t, p: `deezertrack:${t.id}` })),
        });
      }
      return pseudo.get(id);
    };
    if (!recs.length) {
      $('[data-recs]').innerHTML = `<p class="empty dc-empty">Suggestions show up here after the weekly lookup runs (Mondays).</p>`;
    } else {
      $('[data-recs]').innerHTML = recs.map((x) => {
        const rec = recRecord(x);
        const why = x.because.slice(0, 3);
        return `<article class="dc-rec">
          <a class="dc-face" href="${esc(x.url)}" target="_blank" rel="noopener">${x.picture ? `<img src="${esc(x.picture)}" alt="" loading="lazy" width="200" height="200">` : ''}</a>
          <div class="dc-rbody">
            <a class="dc-name" href="${esc(x.url)}" target="_blank" rel="noopener">${esc(x.name)}</a>
            <div class="dc-because">Because you have ${why.map(artistLink).join(why.length > 2 ? ', ' : ' and ').replace(/, ([^,]*)$/, ', and $1')}${x.because.length > 3 ? ` and ${x.because.length - 3} more` : ''}</div>
            ${x.start ? `<a class="dc-start" href="${esc(x.start.url)}" target="_blank" rel="noopener">${x.start.cover ? `<img src="${esc(x.start.cover)}" alt="" loading="lazy" width="44" height="44">` : ''}<span><small>Start with</small>${esc(x.start.title)}</span></a>${wantBtn(x.name, x.start.title, x.start.cover, x.start.url)}` : ''}
            ${rec.tracks.length ? `<button class="play-btn dc-play" data-dz="${esc(rec.id)}" aria-label="Play ${esc(rec.tracks[0].t)}"><span class="pi">${icon('play', 16, 'i-play')}${icon('pause', 16, 'i-pause')}</span><span class="pl">${esc(rec.tracks[0].t)}</span></button>` : ''}
          </div></article>`;
      }).join('');
    }
    $('[data-recs]').addEventListener('click', (e) => {
      const b = e.target.closest('[data-dz]');
      if (!b) return;
      e.preventDefault();
      const rec = pseudo.get(b.dataset.dz);
      play(rec, rec.tracks[0]);
    });
    const syncRecs = (s) => el.querySelectorAll('[data-dz]').forEach((b) => {
      const on = !!(s.rec && s.playing && s.rec.id === b.dataset.dz);
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    syncRecs(audioState());
    return onAudio(syncRecs);
  }
}
