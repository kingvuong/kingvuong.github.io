#!/usr/bin/env node
// Finds new music for the Discover page and writes data/discover.json:
//
//   news   Releases from artists on the shelf from the last year, plus anything
//          announced for later (Deezer for what's out, MusicBrainz for what's
//          coming). Records already in the collection are left out.
//   recs   Artists that aren't on the shelf yet but that Deezer lists as related
//          to several that are, with a picture, a place to start and a few
//          tracks to preview.
//
// Runs weekly from .github/workflows/discover.yml. Keyless, like enrich.mjs.
//
//   node scripts/discover.mjs
import { readRecords, readJSON, writeJSON, ENRICHED_PATH, norm, similarity, pacer, sleep } from './lib.mjs';

const OUT = 'data/discover.json';
const WINDOW_DAYS = 365;
const MAX_RECS = 36;
const UA = 'kingvuong-record-collection/1.0 (+https://github.com/kingvuong/kingvuong.github.io)';
const log = (...a) => console.log(...a);

const now = new Date();
const today = now.toISOString().slice(0, 10);
const cutoff = new Date(now - WINDOW_DAYS * 864e5).toISOString().slice(0, 10);

// ---------------------------------------------------------------- http
const pace = { deezer: pacer(150), mb: pacer(1100) };
const failures = { deezer: 0, mb: 0 };

async function getJSON(url, source, tries = 4) {
  if (failures[source] >= 6) return null;
  for (let i = 0; i < tries; i++) {
    await pace[source]();
    try {
      const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' } });
      if (res.status === 404) return null;
      if (res.status === 429 || res.status === 403 || res.status >= 500) { await sleep(5000 * (i + 1)); continue; }
      const json = await res.json();
      if (json?.error?.code === 4) { await sleep(5000); continue; } // Deezer quota
      failures[source] = 0;
      return json;
    } catch (e) {
      log(`  ${source} error ${e.message}`);
      await sleep(3000 * (i + 1));
    }
  }
  if (++failures[source] === 6) log(`  ${source} keeps failing; skipping it for the rest of this run`);
  return null;
}
const enc = encodeURIComponent;

// ---------------------------------------------------------------- the shelf
const records = readRecords();
const db = readJSON(ENRICHED_PATH, { albums: {}, artists: {} });
const previous = readJSON(OUT, null);

const ownedBy = new Map(); // artist -> album titles on the shelf
for (const r of records) {
  if (!ownedBy.has(r.Artist)) ownedBy.set(r.Artist, []);
  ownedBy.get(r.Artist).push(r.Album);
}
const shelfNames = new Set([...ownedBy.keys()].map((n) => norm(n)));
const owns = (artist, title) => (ownedBy.get(artist) || []).some((a) => similarity(a, title) >= 0.85);

// Composers and huge back catalogues (Vivaldi has thousands of "new" recordings
// every year) would drown out everyone else.
const SKIP_ARTIST = /^(various( artists)?|soundtrack|original soundtrack)$/i;
const tooBig = (a) => (a?.deezer?.albums || 0) > 400;
// Composers (Vivaldi, Beethoven): anything "new" is a re-recording or a reissue.
const longGone = (a) => a?.mb?.type === 'Person' && a.mb.end && a.mb.end < '1950';
/** Singles that are another take of an old song rather than new music. */
const VARIANT = /\b(alternate|version|live|demo|remix|edit|mix|acoustic|session|remaster(ed)?|rough)\b/i;

/** Edition notes that make the same record look new: deluxe, anniversary, live at... */
const REISSUE = /\b(deluxe|anniversary|remaster(ed)?|expanded|edition|reissue|instrumentals?|a cappella|acapella|sped up|slowed)\b/i;
const baseTitle = (t) => norm(t.replace(/\s*[([].*?[)\]]\s*/g, ' ').replace(/\s+-\s+.*$/, ''));

// ---------------------------------------------------------------- news
async function deezerReleases(artist, id) {
  const d = await getJSON(`https://api.deezer.com/artist/${id}/albums?limit=100`, 'deezer');
  return (d?.data || [])
    .filter((x) => x.release_date && x.release_date >= cutoff)
    .map((x) => ({
      artist,
      title: x.title,
      type: x.record_type === 'compile' ? 'compilation' : x.record_type || 'album',
      date: x.release_date,
      cover: x.cover_big || x.cover_medium || null,
      url: x.link || `https://www.deezer.com/album/${x.id}`,
      deezer: x.id,
    }));
}

async function mbReleases(artist, mbid) {
  const out = [];
  for (let offset = 0; offset < 300; offset += 100) {
    const d = await getJSON(`https://musicbrainz.org/ws/2/release-group?artist=${mbid}&limit=100&offset=${offset}&fmt=json`, 'mb');
    const groups = d?.['release-groups'] || [];
    for (const g of groups) {
      const date = g['first-release-date'] || '';
      if (date.length < 4 || date < cutoff.slice(0, date.length)) continue;
      if ((g['secondary-types'] || []).length) continue; // live, compilations, remixes, soundtracks
      const type = (g['primary-type'] || '').toLowerCase();
      if (!['album', 'ep', 'single'].includes(type)) continue;
      out.push({
        artist,
        title: g.title,
        type,
        date,
        cover: `https://coverartarchive.org/release-group/${g.id}/front-250`,
        url: `https://musicbrainz.org/release-group/${g.id}`,
        mb: g.id,
      });
    }
    if (!d || offset + 100 >= (d['release-group-count'] || 0)) break;
  }
  return out;
}

async function findNews() {
  const news = [];
  const artists = Object.entries(db.artists || {}).filter(([name]) => ownedBy.has(name));
  for (const [i, [name, a]] of artists.entries()) {
    if (SKIP_ARTIST.test(name) || tooBig(a) || longGone(a)) continue;
    const dz = a.deezer?.id ? await deezerReleases(name, a.deezer.id) : [];
    const mb = a.mb?.id ? await mbReleases(name, a.mb.id) : [];
    // One entry per record: Deezer's (it has a cover and a link to listen),
    // with MusicBrainz adding what Deezer doesn't have yet.
    const byTitle = new Map();
    for (const x of [...dz, ...mb]) {
      if (owns(name, x.title)) continue;
      const k = baseTitle(x.title);
      if (!k) continue;
      const had = byTitle.get(k);
      if (!had) byTitle.set(k, x);
      else {
        if (x.mb && !had.mb) had.mb = x.mb;
        if (x.date < had.date) had.date = x.date; // a reissue keeps the first date
        if (!REISSUE.test(x.title) && REISSUE.test(had.title)) had.title = x.title;
      }
    }
    for (const x of byTitle.values()) {
      x.upcoming = x.date > today;
      if (!x.upcoming && (REISSUE.test(x.title) || (x.type !== 'album' && VARIANT.test(x.title)))) x.reissue = true;
      news.push(x);
    }
    if ((i + 1) % 20 === 0) log(`  news: ${i + 1} of ${artists.length} artists`);
  }
  // Upcoming first (soonest first), then newest out.
  news.sort((a, b) => (b.upcoming - a.upcoming) || (a.upcoming ? a.date.localeCompare(b.date) : b.date.localeCompare(a.date)));
  return news;
}

// ---------------------------------------------------------------- recommendations
function candidates() {
  const score = new Map();
  for (const [name, a] of Object.entries(db.artists || {})) {
    if (!ownedBy.has(name)) continue;
    const weight = 1 + 0.5 * Math.log2(ownedBy.get(name).length); // artists you own more of count more
    (a.deezer?.related || []).forEach((rel, pos) => {
      const k = norm(rel);
      if (!k || shelfNames.has(k)) return;
      const c = score.get(k) || { name: rel, score: 0, because: [] };
      c.score += weight * (1 - pos / 60); // Deezer lists the closest first
      c.because.push(name);
      score.set(k, c);
    });
  }
  return [...score.values()]
    .filter((c) => c.because.length >= 2)
    .sort((a, b) => b.score - a.score || b.because.length - a.because.length);
}

async function describe(c) {
  const s = await getJSON(`https://api.deezer.com/search/artist?q=${enc(c.name)}&limit=5`, 'deezer');
  const hit = (s?.data || []).find((x) => norm(x.name) === norm(c.name));
  if (!hit) return null;
  const top = await getJSON(`https://api.deezer.com/artist/${hit.id}/top?limit=8`, 'deezer');
  const tracks = (top?.data || []).filter((t) => t.readable !== false);
  // Start with the album most of their popular tracks come from.
  const albums = new Map();
  for (const t of tracks) {
    if (!t.album) continue;
    const e = albums.get(t.album.id) || { id: t.album.id, title: t.album.title, cover: t.album.cover_big || t.album.cover_medium, n: 0 };
    e.n++;
    albums.set(t.album.id, e);
  }
  const start = [...albums.values()].sort((a, b) => b.n - a.n)[0] || null;
  return {
    name: hit.name,
    deezer: hit.id,
    url: hit.link,
    picture: hit.picture_big || hit.picture_medium || null,
    fans: hit.nb_fan || 0,
    because: c.because.slice(0, 6),
    score: Math.round(c.score * 10) / 10,
    start: start && { title: start.title, cover: start.cover, url: `https://www.deezer.com/album/${start.id}`, deezer: start.id },
    tracks: tracks.slice(0, 3).map((t) => ({ id: t.id, t: t.title_short || t.title, album: t.album?.title || '' })),
  };
}

async function findRecs() {
  const recs = [];
  for (const c of candidates()) {
    if (recs.length >= MAX_RECS) break;
    const d = await describe(c);
    if (d) recs.push(d);
  }
  return recs;
}

// ---------------------------------------------------------------- main
log(`Looking for releases since ${cutoff} and artists to check out`);
const news = await findNews();
log(`  ${news.length} releases (${news.filter((x) => x.upcoming).length} upcoming)`);
const recs = await findRecs();
log(`  ${recs.length} artists to check out`);

// If a source was down, keep last week's list rather than publish an empty one.
const out = {
  generated: today,
  since: cutoff,
  news: news.length || !previous ? news : previous.news,
  recs: recs.length || !previous ? recs : previous.recs,
};
writeJSON(OUT, out);
log(`Wrote ${OUT}`);
