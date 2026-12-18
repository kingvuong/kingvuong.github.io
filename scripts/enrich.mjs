#!/usr/bin/env node
// Looks up every record in _data/collection.csv on free, keyless music APIs and
// writes what it finds to data/enriched.json. Already-found records are skipped,
// so a run after adding one record only fetches that record.
//
//   node scripts/enrich.mjs            fetch whatever is missing
//   node scripts/enrich.mjs --refresh  fetch everything again
//   node scripts/enrich.mjs --only "Radiohead — Kid A"
//
// Sources: Apple iTunes Search (year, genre, tracks, 30s previews), Deezer (label,
// genres, length, popularity, related artists), MusicBrainz (detailed genre tags,
// artist country), Wikipedia (album and artist summaries). Fix a bad match by
// adding an entry to data/overrides.json (see the README in data/).
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import {
  readRecords, readJSON, writeJSON, albumKey, similarity, norm, pacer, sleep, parseCSV,
  ENRICHED_PATH, OVERRIDES_PATH,
} from './lib.mjs';

const args = process.argv.slice(2);
const REFRESH = args.includes('--refresh');
const ONLY = args.includes('--only') ? args[args.indexOf('--only') + 1] : null;
const UA = 'kingvuong-record-collection/1.0 (+https://github.com/kingvuong/kingvuong.github.io)';
const RETRY_AFTER_DAYS = 30; // re-try sources that found nothing after this long

const log = (...a) => console.log(...a);
const today = new Date().toISOString().slice(0, 10);

mkdirSync('data', { recursive: true });
const db = readJSON(ENRICHED_PATH, { albums: {}, artists: {} });
db.albums ||= {}; db.artists ||= {};
const overrides = readJSON(OVERRIDES_PATH, { albums: {}, artists: {} });
overrides.albums ||= {}; overrides.artists ||= {};

// ---------------------------------------------------------------- http
const pace = {
  itunes: pacer(3300), // documented limit is about 20 calls a minute
  deezer: pacer(150),  // 50 calls per 5 seconds
  mb: pacer(1100),     // 1 call per second
  wiki: pacer(120),
};

// If a source keeps refusing us, stop asking it for the rest of this run; the
// records it missed are tried again next time.
const failures = { itunes: 0, deezer: 0, mb: 0, wiki: 0 };
const BREAKER = 6;

async function getJSON(url, source, tries = 4) {
  if (failures[source] >= BREAKER) throw new Error(`${source} skipped for this run`);
  for (let i = 0; i < tries; i++) {
    await pace[source]();
    try {
      const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' } });
      if (res.status === 404) return null;
      if (res.status === 429 || res.status === 403 || res.status === 503 || res.status >= 500) {
        const wait = 5000 * (i + 1) * (source === 'itunes' ? 3 : 1);
        log(`  ${source} ${res.status}, waiting ${wait / 1000}s`);
        await sleep(wait);
        continue;
      }
      const json = await res.json();
      if (json?.error?.code === 4) { await sleep(5000); continue; } // Deezer quota
      failures[source] = 0;
      return json;
    } catch (e) {
      log(`  ${source} error ${e.message}`);
      await sleep(3000 * (i + 1));
    }
  }
  if (++failures[source] === BREAKER) log(`  ${source} keeps failing; skipping it for the rest of this run`);
  throw new Error(`${source} failed: ${url}`);
}

const enc = encodeURIComponent;
const stale = (entry) => !entry || REFRESH || (entry.none && !entry.skipped && ((entry.v || 1) < MATCH_VERSION || daysSince(entry.checked) > RETRY_AFTER_DAYS));

/** Drop matches made under looser rules that don't pass the current ones. */
function revalidate(rec, name, e) {
  if (!e || e.none || (e.v || 1) >= MATCH_VERSION || overrides.albums[albumKey(rec.Artist, rec.Album)]?.[name]) return e;
  const titleOK = Math.max(...titlesOf(rec).map((t) => similarity(t, cleanTitle(e.title)))) >= MIN_TITLE;
  const artistOK = !e.artist || similarity(rec.Artist, e.artist) >= MIN_ARTIST;
  if (titleOK && artistOK) return { ...e, v: MATCH_VERSION };
  log(`${name.padEnd(7)} ✗ dropping "${e.title}"${e.artist ? ` by ${e.artist}` : ''} for ${rec.Artist} — ${rec.Album}`);
  return undefined;
}
const daysSince = (d) => (Date.now() - new Date(d || 0).getTime()) / 864e5;

// Both the artist and the title have to look right on their own; a strong
// artist match can't make up for the wrong album.
const MIN_ARTIST = 0.7, MIN_TITLE = 0.72;
function pickBest(cands, artist, album, getArtist, getAlbum, min = 0.7) {
  let best = null, bestScore = 0;
  for (const c of cands) {
    const a = similarity(artist, getArtist(c));
    const b = Math.max(...[].concat(album).map((t) => similarity(t, cleanTitle(getAlbum(c)))));
    if (a < MIN_ARTIST || b < MIN_TITLE) continue;
    const s = a * 0.4 + b * 0.6;
    if (s > bestScore) { best = c; bestScore = s; }
  }
  return bestScore >= min ? best : null;
}

// Store titles carry suffixes like " - Single", " - EP" or "(Remastered)".
const cleanTitle = (t = '') => t.replace(/\s+-\s+(Single|EP)$/i, '').replace(/\s*[([](?:[^)\]]*(?:remaster|deluxe|edition|anniversary|expanded|bonus)[^)\]]*)[)\]]/gi, '').trim();

// Matching rules changed in version 2: entries found or given up on by older
// rules are checked again.
const MATCH_VERSION = 2;

// Strip things that confuse searches: "(UK Cover)", "(Picture Disc)" etc.
const searchTitle = (album) => album.replace(/\s*\((?:UK|US) Cover\)|\s*\(Picture Disc\)/gi, '').trim();
// The title plus any other names it goes by (overrides "aka"), e.g. ( ) / Svigaplatan
const titlesOf = (rec) => [searchTitle(rec.Album), ...[].concat(overrides.albums[albumKey(rec.Artist, rec.Album)]?.aka || [])];

// ---------------------------------------------------------------- iTunes
async function itunes(rec, ov) {
  const album = searchTitle(rec.Album);
  const titles = titlesOf(rec);
  let hit = null;
  if (ov?.itunes === false) return { none: true, checked: today, skipped: true };
  if (ov?.itunes) {
    const r = await getJSON(`https://itunes.apple.com/lookup?id=${ov.itunes}&country=US`, 'itunes');
    hit = r?.results?.[0];
  } else {
    let anyResults = false;
    for (const term of [...titles.map((t) => `${rec.Artist} ${t}`), album, `${rec.Artist}`]) {
      const r = await getJSON(`https://itunes.apple.com/search?term=${enc(term)}&entity=album&limit=50&country=US`, 'itunes');
      if (r?.resultCount) anyResults = true;
      hit = pickBest(r?.results || [], rec.Artist, titles, (c) => c.artistName, (c) => c.collectionName);
      if (hit) break;
    }
    // Apple sometimes answers a busy client with empty results; try again next run.
    if (!hit && !anyResults) throw new Error(`itunes gave no results for ${rec.Artist} — ${rec.Album}`);
  }
  if (!hit) return { none: true, checked: today, v: MATCH_VERSION };
  const r = await getJSON(`https://itunes.apple.com/lookup?id=${hit.collectionId}&entity=song&country=US`, 'itunes');
  const tracks = (r?.results || [])
    .filter((t) => t.wrapperType === 'track')
    .sort((a, b) => (a.discNumber - b.discNumber) || (a.trackNumber - b.trackNumber))
    .map((t) => ({ d: t.discNumber, n: t.trackNumber, t: t.trackName, ms: t.trackTimeMillis, p: t.previewUrl || null }));
  return {
    id: hit.collectionId,
    artistId: hit.artistId,
    title: hit.collectionName,
    artist: hit.artistName,
    url: hit.collectionViewUrl?.split('?')[0],
    genre: hit.primaryGenreName,
    released: hit.releaseDate?.slice(0, 10),
    trackCount: hit.trackCount,
    copyright: hit.copyright,
    v: MATCH_VERSION,
    explicit: hit.collectionExplicitness === 'explicit',
    artwork: hit.artworkUrl100?.replace('100x100bb', '1000x1000bb'),
    tracks,
    checked: today,
  };
}

// ---------------------------------------------------------------- Deezer
async function deezer(rec, ov) {
  const album = searchTitle(rec.Album);
  if (ov?.deezer === false) return { none: true, checked: today, skipped: true };
  let id = ov?.deezer;
  if (!id) {
    const titles = titlesOf(rec);
    const qs = titles.flatMap((t) => [`artist:"${rec.Artist.replace(/"/g, '')}" album:"${t.replace(/"/g, '')}"`, `${rec.Artist} ${t}`]);
    for (const q of [...qs, album, `artist:"${rec.Artist.replace(/"/g, '')}"`]) {
      const r = await getJSON(`https://api.deezer.com/search/album?q=${enc(q)}&limit=50`, 'deezer');
      const hit = pickBest(r?.data || [], rec.Artist, titles, (c) => c.artist?.name, (c) => c.title);
      if (hit) { id = hit.id; break; }
    }
  }
  if (!id) return { none: true, checked: today, v: MATCH_VERSION };
  const a = await getJSON(`https://api.deezer.com/album/${id}`, 'deezer');
  if (!a || a.error) return { none: true, checked: today };
  return {
    id: a.id,
    url: a.link,
    title: a.title,
    artistId: a.artist?.id,
    artist: a.artist?.name,
    label: a.label,
    genres: (a.genres?.data || []).map((g) => g.name),
    released: a.release_date,
    duration: a.duration,
    trackCount: a.nb_tracks,
    fans: a.fans,
    type: a.record_type,
    explicit: a.explicit_lyrics,
    contributors: (a.contributors || []).map((c) => c.name),
    tracks: (a.tracks?.data || []).map((t) => ({ t: t.title, s: t.duration, rank: t.rank })),
    checked: today,
    v: MATCH_VERSION,
  };
}

// ---------------------------------------------------------------- MusicBrainz
const lucene = (s) => s.replace(/([+\-&|!(){}[\]^"~*?:\\/])/g, '\\$1');

async function musicbrainz(rec, ov) {
  const album = searchTitle(rec.Album);
  if (ov?.mb === false) return { none: true, checked: today, skipped: true };
  let rg = null;
  if (ov?.mb) {
    rg = { id: ov.mb };
  } else {
    const titles = titlesOf(rec);
    const credit = (c) => (c['artist-credit'] || []).map((x) => x.name + (x.joinphrase || '')).join('');
    const queries = [
      ...titles.filter((t) => norm(t)).map((t) => [`releasegroup:(${lucene(t)}) AND artist:(${lucene(rec.Artist)})`, 15]),
      ...titles.filter((t) => norm(t)).map((t) => [`releasegroup:(${lucene(t)})`, 25]),
      [`artist:(${lucene(rec.Artist)})`, 100], // last resort: everything by the artist
    ];
    for (const [q, limit] of queries) {
      const r = await getJSON(`https://musicbrainz.org/ws/2/release-group/?query=${enc(q)}&fmt=json&limit=${limit}`, 'mb');
      rg = pickBest(r?.['release-groups'] || [], rec.Artist, titles, credit, (c) => c.title);
      if (rg) break;
    }
  }
  if (!rg) return { none: true, checked: today, v: MATCH_VERSION };
  const d = await getJSON(`https://musicbrainz.org/ws/2/release-group/${rg.id}?inc=genres+tags+artist-credits&fmt=json`, 'mb');
  if (!d) return { none: true, checked: today };
  const tagList = (xs) => (xs || []).filter((t) => t.count > 0).sort((a, b) => b.count - a.count).map((t) => [t.name, t.count]);
  return {
    id: d.id,
    title: d.title,
    type: d['primary-type'],
    secondary: d['secondary-types'] || [],
    firstRelease: d['first-release-date'],
    genres: tagList(d.genres),
    tags: tagList(d.tags).slice(0, 25),
    artist: (d['artist-credit'] || []).map((x) => x.name + (x.joinphrase || '')).join(''),
    artistIds: (d['artist-credit'] || []).map((x) => x.artist?.id).filter(Boolean),
    checked: today,
    v: MATCH_VERSION,
  };
}

async function mbArtist(id) {
  const d = await getJSON(`https://musicbrainz.org/ws/2/artist/${id}?inc=genres+tags&fmt=json`, 'mb');
  if (!d) return { none: true, checked: today };
  const tagList = (xs) => (xs || []).filter((t) => t.count > 0).sort((a, b) => b.count - a.count).map((t) => [t.name, t.count]);
  return {
    id: d.id,
    name: d.name,
    type: d.type,
    country: d.country,
    area: d.area?.name,
    beginArea: d['begin-area']?.name,
    begin: d['life-span']?.begin,
    end: d['life-span']?.end,
    disambiguation: d.disambiguation,
    genres: tagList(d.genres),
    tags: tagList(d.tags).slice(0, 25),
    checked: today,
  };
}

// ---------------------------------------------------------------- Deezer artist
async function deezerArtist(id) {
  const a = await getJSON(`https://api.deezer.com/artist/${id}`, 'deezer');
  if (!a || a.error) return { none: true, checked: today };
  const rel = await getJSON(`https://api.deezer.com/artist/${id}/related?limit=40`, 'deezer');
  return {
    id: a.id,
    name: a.name,
    url: a.link,
    picture: a.picture_xl || a.picture_big,
    fans: a.nb_fan,
    albums: a.nb_album,
    related: (rel?.data || []).map((r) => r.name),
    checked: today,
  };
}

// ---------------------------------------------------------------- Wikipedia
const ALBUM_DESC = /\b(album|EP|extended play|soundtrack|single|mixtape|compilation|record|box set|song)\b/i;
const ARTIST_DESC = /\b(band|singer|musician|rapper|composer|producer|duo|group|DJ|songwriter|artist|pianist|comedy|comedians|collective|trio|conductor|orchestra|basketball)\b/i;

async function wikiSummary(key) {
  const s = await getJSON(`https://en.wikipedia.org/api/rest_v1/page/summary/${enc(key)}`, 'wiki');
  if (!s || s.type === 'disambiguation' || !s.extract) return null;
  return {
    title: s.title,
    desc: s.description,
    extract: s.extract,
    url: s.content_urls?.desktop?.page,
    image: s.thumbnail?.source,
    checked: today,
  };
}

async function wikiAlbum(rec, ov, artistName) {
  if (ov?.wiki === false) return { none: true, checked: today, skipped: true };
  if (ov?.wiki) return (await wikiSummary(ov.wiki.replace(/ /g, '_'))) || { none: true, checked: today };
  const album = searchTitle(rec.Album);
  const r = await getJSON(`https://en.wikipedia.org/w/rest.php/v1/search/page?q=${enc(`${album} ${artistName} album`)}&limit=8`, 'wiki');
  for (const p of r?.pages || []) {
    const title = p.title.replace(/\s*\([^)]*\)$/, '');
    const desc = p.description || '';
    if (!ALBUM_DESC.test(desc)) continue;
    if (similarity(title, album) < 0.7) continue;
    // The description usually names the artist: "2000 studio album by Radiohead"
    if (desc && similarity(desc.replace(/.*\bby\s+/i, ''), artistName) < 0.5 && !norm(desc).includes(norm(artistName))) continue;
    const s = await wikiSummary(p.key);
    if (s) return s;
  }
  return { none: true, checked: today };
}

async function wikiArtist(name, ov) {
  if (ov?.wiki === false) return { none: true, checked: today, skipped: true };
  if (ov?.wiki) return (await wikiSummary(ov.wiki.replace(/ /g, '_'))) || { none: true, checked: today };
  const r = await getJSON(`https://en.wikipedia.org/w/rest.php/v1/search/page?q=${enc(`${name} musician band`)}&limit=8`, 'wiki');
  for (const p of r?.pages || []) {
    const title = p.title.replace(/\s*\([^)]*\)$/, '');
    if (similarity(title, name) < 0.75) continue;
    if (!ARTIST_DESC.test(p.description || '')) continue;
    const s = await wikiSummary(p.key);
    if (s) return s;
  }
  return { none: true, checked: today };
}

// ---------------------------------------------------------------- date added
// The first commit in which each record's row appears in the CSV.
function dateAdded() {
  const out = {};
  for (const path of ['collection.csv', '_data/collection.csv']) {
    let text = '';
    try {
      text = execFileSync('git', ['log', '--reverse', '--format=__C %ad', '--date=short', '-p', '-U0', '--', path],
        { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    } catch { continue; }
    let date = null;
    for (const line of text.split('\n')) {
      if (line.startsWith('__C ')) { date = line.slice(4).trim(); continue; }
      if (!line.startsWith('+') || line.startsWith('+++')) continue;
      const [row] = parseCSV('Artist,Album\n' + line.slice(1));
      if (!row?.Artist || row.Artist === 'Artist') continue;
      const k = albumKey(row.Artist, row.Album);
      if (!out[k] || date < out[k]) out[k] = date;
    }
  }
  return out;
}

// ---------------------------------------------------------------- run
async function eachLimited(items, fn) {
  for (const it of items) {
    try { await fn(it); } catch (e) { log(`  ! ${e.message}`); }
  }
}

async function main() {
  let records = readRecords();
  const keys = [...new Set(records.map((r) => albumKey(r.Artist, r.Album)))];
  const byKey = Object.fromEntries(records.map((r) => [albumKey(r.Artist, r.Album), r]));
  let todo = ONLY ? keys.filter((k) => k === ONLY) : keys;

  // Drop albums no longer in the CSV
  for (const k of Object.keys(db.albums)) if (!keys.includes(k)) delete db.albums[k];

  const added = dateAdded();
  for (const k of keys) {
    db.albums[k] ||= {};
    if (added[k]) db.albums[k].added = added[k];
  }

  const save = () => { db.generated = new Date().toISOString(); writeJSON(ENRICHED_PATH, db); };
  const saver = setInterval(save, 30000);

  const step = (name, fn) => eachLimited(todo, async (k) => {
    const e = db.albums[k];
    if (name !== 'wiki') e[name] = revalidate(byKey[k], name, e[name]);
    if (!stale(e[name])) return;
    const ov = overrides.albums[k];
    e[name] = await fn(byKey[k], ov, e);
    log(`${name.padEnd(7)} ${e[name].none ? '·' : '✓'} ${k}`);
  });

  // Each source has its own rate limit, so run them side by side.
  await Promise.all([
    step('itunes', itunes),
    step('deezer', deezer),
    step('mb', musicbrainz),
  ]);

  // Artists, using the ids the album lookups found.
  const artists = [...new Set(todo.map((k) => byKey[k].Artist))];
  for (const k of Object.keys(db.artists)) if (!records.some((r) => r.Artist === k)) delete db.artists[k];
  await Promise.all([
    eachLimited(artists, async (name) => {
      const a = (db.artists[name] ||= {});
      if (!stale(a.deezer)) return;
      const ov = overrides.artists[name];
      const ids = keys.filter((k) => byKey[k].Artist === name).map((k) => db.albums[k].deezer?.artistId).filter(Boolean);
      const id = ov?.deezer || mode(ids);
      a.deezer = id ? await deezerArtist(id) : { none: true, checked: today };
      log(`dzArtist ${a.deezer.none ? '·' : '✓'} ${name}`);
    }),
    eachLimited(artists, async (name) => {
      const a = (db.artists[name] ||= {});
      if (!stale(a.mb)) return;
      const ov = overrides.artists[name];
      const ids = keys.filter((k) => byKey[k].Artist === name).map((k) => db.albums[k].mb?.artistIds?.[0]).filter(Boolean);
      const id = ov?.mb || mode(ids);
      a.mb = id ? await mbArtist(id) : { none: true, checked: today };
      log(`mbArtist ${a.mb.none ? '·' : '✓'} ${name}`);
    }),
    (async () => {
      await eachLimited(artists, async (name) => {
        const a = (db.artists[name] ||= {});
        if (!stale(a.wiki)) return;
        a.wiki = await wikiArtist(a.mb?.name || name, overrides.artists[name]);
        log(`wkArtist ${a.wiki.none ? '·' : '✓'} ${name}`);
      });
      await step('wiki', (rec, ov, e) => wikiAlbum(rec, ov, e.itunes?.artist || e.deezer?.artist || rec.Artist));
    })(),
  ]);

  clearInterval(saver);
  save();
  const n = (s) => keys.filter((k) => db.albums[k][s] && !db.albums[k][s].none).length;
  log(`\nMatched of ${keys.length}: itunes ${n('itunes')}, deezer ${n('deezer')}, musicbrainz ${n('mb')}, wikipedia ${n('wiki')}`);
}

function mode(xs) {
  const m = new Map();
  for (const x of xs) m.set(x, (m.get(x) || 0) + 1);
  return [...m].sort((a, b) => b[1] - a[1])[0]?.[0];
}

main().catch((e) => { console.error(e); process.exit(1); });
