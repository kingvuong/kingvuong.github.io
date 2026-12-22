// Loads the collection spreadsheet and the looked-up album info, and builds the
// model every view works from: records, artists, genres, families, connections.
import { pendingOps, applyOps, readCSVFromGitHub, hasToken } from './github.js';

export const CUBBIES = ['1', '2', '3', '4', '5', '6', '7', '8'];
// Cubby 3 holds the 7-inch singles; the 3D shelf draws them smaller.
export const SEVEN_INCH_CUBBIES = new Set(['3']);

export const FAMILIES = [
  { id: 'indie', name: 'Indie & Alternative', color: '#338ced' },
  { id: 'electronic', name: 'Electronic', color: '#e76624' },
  { id: 'hiphop', name: 'Hip-Hop', color: '#00a888' },
  { id: 'pop', name: 'Pop', color: '#d28e05' },
  { id: 'rnb', name: 'R&B, Soul & Jazz', color: '#e24d8b' },
  { id: 'folk', name: 'Folk & Singer-Songwriter', color: '#0aac23' },
  { id: 'rock', name: 'Rock', color: '#9887ef' },
  { id: 'heavy', name: 'Metal, Punk & Emo', color: '#eb6263' },
  { id: 'other', name: 'Classical, Soundtrack & Other', color: '#8a8a8a' },
];
export const FAMILY = Object.fromEntries(FAMILIES.map((f) => [f.id, f]));

// Keyword rules, checked in order, first match wins for each tag.
const FAMILY_RULES = [
  ['heavy', /metal|punk|hardcore|screamo|emo|grindcore|thrash|blackgaze|mathcore|post-hardcore|sludge|doom/],
  ['hiphop', /hip.?hop|rap|trap|boom bap|drill|grime|turntablism|instrumental hip/],
  ['rnb', /r&b|rnb|rhythm and blues|soul|funk|jazz|gospel|disco|motown|swing|bossa|neo-soul|quiet storm/],
  ['electronic', /electro|house|techno|edm|dubstep|synthwave|idm|ambient|downtempo|trip.?hop|future bass|chillwave|drum and bass|dance|glitch|plunderphonics|vaporwave|bass music|trance|breakbeat|uk garage|footwork|bitpop|chiptune|electronica|synth.?pop|hyperpop|bubblegum bass/],
  ['folk', /folk|singer.?songwriter|americana|country|bluegrass|acoustic|chamber folk|freak folk/],
  ['indie', /indie|alternative|shoegaze|dream pop|post-punk|new wave|slowcore|sadcore|lo-fi|art pop|baroque pop|chamber pop|bedroom|jangle|noise pop|post-rock|math rock|midwest|britpop|garage rock revival|psychedelic pop|neo-psychedelia|experimental/],
  ['rock', /rock|grunge|psychedelic|prog|blues|arena|aor|soft rock|glam/],
  ['pop', /pop|k-pop|j-pop|teen|dance-pop|electropop|bubblegum/],
  ['other', /classical|soundtrack|score|anime|comedy|spoken|vocal|easy listening|latin|world|opera|baroque|romantic|orchestral|piano|musical|children|holiday|video game|stand-up|lounge|exotica|traditional pop/],
];

export function familyOfTag(tag) {
  const t = tag.toLowerCase();
  for (const [id, re] of FAMILY_RULES) if (re.test(t)) return id;
  return null;
}

// Tags that aren't genres (MusicBrainz users tag things like "2010s" or "favorites").
const JUNK_TAG = /^\d{4}s?$|^\d+$|favou?rite|seen live|albums i own|vinyl|owned|usa|uk|american|british|english|canadian|australian|icelandic|japanese|swedish|french|korean|male vocal|female vocal|^\w{1,2}$|spotify|best|rym|2 ?tone|^m$|^cd$|^lp$/i;

export const albumKey = (artist, album) => `${artist} — ${album}`;

/**
 * Details of your own copy (the pressing), kept as extra spreadsheet columns.
 * Filled in by scanning the barcode; they make a Discogs import easy later
 * (Discogs matches on barcode and catalog number).
 */
export const PRESSING = [
  { col: 'Barcode', label: 'Barcode', hint: '0 12345 67890 5' },
  { col: 'Label', label: 'Label', hint: 'Record label' },
  { col: 'Catalog#', label: 'Catalog number', hint: 'e.g. 88883716861' },
  { col: 'Format', label: 'Format', hint: 'e.g. 2×12" Vinyl' },
  { col: 'Country', label: 'Country', hint: 'e.g. US' },
  { col: 'Pressed', label: 'Year pressed', hint: 'e.g. 2013' },
  { col: 'Discogs', label: 'Discogs release', hint: 'release id' },
  { col: 'MusicBrainz', label: 'MusicBrainz release', hint: 'release id' },
];
/** Spreadsheet header with any new columns the rows use added at the end. */
export function headFor(head, rows) {
  const out = [...head];
  for (const r of rows) for (const k of Object.keys(r)) if (!k.startsWith('_') && !out.includes(k)) out.push(k);
  return out;
}

export function parseCSV(text) {
  text = text.replace(/^\uFEFF/, '');
  const rows = [];
  let row = [], field = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') q = false;
      else field += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some((f) => f !== '')) rows.push(row);
      row = [];
    } else field += c;
  }
  if (field !== '' || row.length) { row.push(field); if (row.some((f) => f !== '')) rows.push(row); }
  const [head, ...body] = rows;
  return { head: head.map((h) => h.trim()), rows: body.map((r) => Object.fromEntries(head.map((h, i) => [h.trim(), (r[i] ?? '').trim()]))) };
}

export function toCSV(head, rows) {
  const cell = (v = '') => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  return '\uFEFF' + [head.join(','), ...rows.map((r) => head.map((h) => cell(r[h])).join(','))].join('\n') + '\n';
}

export const slug = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'x';

const baseName = (art) => art.split('/').pop().replace(/\.[a-z]+$/i, '');
// Cover copies made by scripts/images.mjs: 128px, 320px and 640px webp.
export const smallOf = (art) => (art ? `/assets/thumbs/sm/${baseName(art)}.webp` : '');
export const thumbOf = (art) => (art ? `/assets/thumbs/${baseName(art)}.webp` : '');
export const coverOf = (art) => (art ? `/assets/covers/${baseName(art)}.webp` : '');
// Deezer serves any square size from the same picture URL.
const dzSize = (url, px) => (url && /dzcdn\.net/.test(url) ? url.replace(/\/\d+x\d+-/, `/${px}x${px}-`) : url);
export const artURL = (p) => (p ? encodeURI(p) : '');

const spotifyId = (url) => url?.match(/album\/([A-Za-z0-9]+)/)?.[1] || null;

function fold(s = '') {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

// ------------------------------------------------------------------ loading
export async function loadCollection() {
  let csvText;
  if (hasToken()) {
    // Editors read straight from GitHub so a fresh save shows up immediately.
    try { csvText = await readCSVFromGitHub(); } catch (e) { console.warn('GitHub read failed, using site copy', e); }
  }
  const [csv, enriched] = await Promise.all([
    csvText ?? fetch('/_data/collection.csv', { cache: 'no-cache' }).then((r) => r.text()),
    loadAlbumInfo(),
  ]);
  const parsed = parseCSV(csv);
  const rows = applyOps(parsed.rows, pendingOps());
  return buildModel(rows, enriched, parsed.head);
}

/** Album info: the slim copy made for the site, or the full file if that isn't there yet. */
export async function loadAlbumInfo() {
  for (const url of ['/data/site.json', '/data/enriched.json']) {
    try {
      const r = await fetch(url, { cache: 'no-cache' });
      if (r.ok) return await r.json();
    } catch { /* try the next one */ }
  }
  return {};
}

// ------------------------------------------------------------------ model
export function buildModel(rows, enriched = {}, head = ['Artist', 'Album', 'Location', 'Art', 'Spotify']) {
  const E = enriched.albums || {};
  const A = enriched.artists || {};
  const seen = new Map();
  const ids = new Set();

  const records = rows.map((r, idx) => {
    const key = albumKey(r.Artist, r.Album);
    const n = (seen.get(key) || 0) + 1;
    seen.set(key, n);
    let id = slug(`${r.Artist}-${r.Album}`);
    if (ids.has(id)) id = `${id}-${n}`;
    ids.add(id);
    const e = E[key] || {};
    const it = e.itunes && !e.itunes.none ? e.itunes : null;
    const dz = e.deezer && !e.deezer.none ? e.deezer : null;
    const mb = e.mb && !e.mb.none ? e.mb : null;
    const wiki = e.wiki && !e.wiki.none ? e.wiki : null;

    // Year: MusicBrainz first release is the original date (not a reissue).
    const dates = [mb?.firstRelease, it?.released, dz?.released].filter((d) => d && d.length >= 4 && !d.startsWith('0000'));
    const year = dates.length ? Math.min(...dates.map((d) => +d.slice(0, 4))) : null;

    // Genre tags with weights
    const tagW = new Map();
    const add = (name, w) => {
      const t = name.toLowerCase().trim();
      if (!t || JUNK_TAG.test(t)) return;
      tagW.set(t, (tagW.get(t) || 0) + w);
    };
    (mb?.genres || []).forEach(([t, c]) => add(t, 2 + Math.min(c, 5)));
    (mb?.tags || []).forEach(([t, c]) => { if (familyOfTag(t)) add(t, 0.5 + Math.min(c, 3) * 0.5); });
    (dz?.genres || []).forEach((t) => add(t, 2));
    if (it?.genre && it.genre !== 'Music') add(it.genre, 1.5);
    const artistInfo = A[r.Artist] || {};
    if (tagW.size < 2) (artistInfo.mb?.genres || []).slice(0, 4).forEach(([t, c]) => add(t, 1 + Math.min(c, 3) * 0.3));
    const tags = [...tagW].sort((a, b) => b[1] - a[1]);

    const famScore = {};
    for (const [t, w] of tags) { const f = familyOfTag(t); if (f) famScore[f] = (famScore[f] || 0) + w; }
    const family = Object.entries(famScore).sort((a, b) => b[1] - a[1])[0]?.[0] || 'other';

    // Tracks: iTunes has previews; Deezer has popularity ("rank") per track.
    // Without Apple, fall back to Deezer's tracklist; its previews expire, so
    // the player fetches a fresh link when one is played ("deezer:<album>:<i>").
    const tracks = it?.tracks?.length
      ? it.tracks.map((t) => ({ ...t }))
      : (dz?.tracks || []).map((t, i) => ({ d: 1, n: i + 1, t: t.t, ms: t.s * 1000, rank: t.rank, p: `deezer:${dz.id}:${i}` }));
    if (it?.tracks?.length && dz?.tracks?.length) {
      for (const t of tracks) {
        const m = dz.tracks.find((d) => fold(d.t).replace(/\W/g, '') === fold(t.t).replace(/\W/g, ''));
        if (m) t.rank = m.rank;
      }
    }
    const durationSec = dz?.duration || (tracks.length ? Math.round(tracks.reduce((s, t) => s + (t.ms || 0), 0) / 1000) : null);
    const discs = Math.max(1, ...tracks.map((t) => t.d || 1));

    // Soundbite: the album's most popular track that has a preview.
    const withPreview = tracks.filter((t) => t.p);
    const soundbite = withPreview.length
      ? withPreview.reduce((b, t) => ((t.rank || 0) > (b.rank || 0) ? t : b), withPreview[Math.min(1, withPreview.length - 1)])
      : null;

    return {
      id, idx, key, copy: n,
      artist: r.Artist, album: r.Album, location: r.Location || '', spotify: r.Spotify || '',
      art: r._preview || r.Art, artPath: r.Art, pending: !!r._preview,
      row: r,
      thumb: r._preview || thumbOf(r.Art),
      small: r._preview || smallOf(r.Art),
      cover: r._preview || coverOf(r.Art),
      spotifyId: spotifyId(r.Spotify),
      year, released: dates.sort()[0] || null,
      tags: tags.map(([t]) => t), tagWeights: Object.fromEntries(tags),
      family,
      label: dz?.label || it?.copyright?.replace(/^[℗©\s\d]+/, '').trim() || null,
      durationSec, tracks, discs, soundbite,
      trackCount: tracks.length || dz?.trackCount || it?.trackCount || null,
      type: mb?.type || (dz?.type ? dz.type[0].toUpperCase() + dz.type.slice(1) : null),
      secondary: mb?.secondary || [],
      fans: dz?.fans ?? null,
      explicit: !!(it?.explicit || dz?.explicit),
      colors: e.colors || null,
      added: e.added || null,
      wiki,
      links: {
        spotify: r.Spotify || null,
        apple: it?.url || null,
        deezer: dz?.url || null,
        musicbrainz: mb ? `https://musicbrainz.org/release-group/${mb.id}` : null,
        wikipedia: wiki?.url || null,
      },
      itunesId: it?.id || null,
      deezerId: dz?.id || null,
      matched: { itunes: !!it, deezer: !!dz, mb: !!mb, wiki: !!wiki },
      search: fold(`${r.Artist} ${r.Album} ${tags.slice(0, 6).map(([t]) => t).join(' ')} ${year || ''} ${dz?.label || ''} ${r.Label || ''} ${artistInfo.mb?.area || ''}`),
    };
  });

  // Artists
  const artistMap = new Map();
  for (const rec of records) {
    if (!artistMap.has(rec.artist)) {
      const a = A[rec.artist] || {};
      const dz = a.deezer && !a.deezer.none ? a.deezer : null;
      const mb = a.mb && !a.mb.none ? a.mb : null;
      const wiki = a.wiki && !a.wiki.none ? a.wiki : null;
      artistMap.set(rec.artist, {
        name: rec.artist, id: slug(rec.artist), records: [],
        picture: dzSize(dz?.picture, 264) || wiki?.image || null,
        pictureLarge: dzSize(dz?.picture, 560) || wiki?.image || null,
        fans: dz?.fans ?? null,
        related: dz?.related || [],
        country: mb?.country || null, area: mb?.area || null, beginArea: mb?.beginArea || null,
        begin: mb?.begin || null, end: mb?.end || null, kind: mb?.type || null,
        mbGenres: (mb?.genres || []).map(([t]) => t),
        wiki,
        links: { deezer: dz?.url || null, musicbrainz: mb ? `https://musicbrainz.org/artist/${mb.id}` : null, wikipedia: wiki?.url || null },
      });
    }
    artistMap.get(rec.artist).records.push(rec);
  }
  const artists = [...artistMap.values()];
  for (const a of artists) {
    const fam = {};
    const tw = new Map();
    for (const r of a.records) {
      fam[r.family] = (fam[r.family] || 0) + 1;
      for (const [t, w] of Object.entries(r.tagWeights)) tw.set(t, (tw.get(t) || 0) + w);
    }
    a.family = Object.entries(fam).sort((x, y) => y[1] - x[1])[0][0];
    a.tags = [...tw].sort((x, y) => y[1] - x[1]).map(([t]) => t);
    a.tagWeights = Object.fromEntries(tw);
    a.years = a.records.map((r) => r.year).filter(Boolean);
  }
  // Related artists that are also in the collection (Deezer lists both ways)
  const byFold = new Map(artists.map((a) => [fold(a.name).replace(/^the /, ''), a]));
  const findArtist = (name) => byFold.get(fold(name).replace(/^the /, ''));
  for (const a of artists) {
    a.relatedOwned = new Set();
    a.relatedMissing = [];
    for (const n of a.related) {
      const b = findArtist(n);
      if (b && b !== a) a.relatedOwned.add(b);
      else if (!b) a.relatedMissing.push(n);
    }
  }
  for (const a of artists) for (const b of a.relatedOwned) b.relatedOwned.add(a);

  // Genres
  const genreMap = new Map();
  for (const r of records) {
    r.tags.slice(0, 8).forEach((t) => {
      if (!genreMap.has(t)) genreMap.set(t, { name: t, id: slug(t), family: familyOfTag(t) || 'other', records: [] });
      genreMap.get(t).records.push(r);
    });
  }
  const genres = [...genreMap.values()].sort((a, b) => b.records.length - a.records.length);

  const model = {
    head, records, artists, genres,
    byId: new Map(records.map((r) => [r.id, r])),
    artistById: new Map(artists.map((a) => [a.id, a])),
    artistByName: artistMap,
    genreById: new Map(genres.map((g) => [g.id, g])),
    generated: enriched.generated || null,
  };
  model.similar = (rec, n = 8) => similarRecords(model, rec, n);
  model.artistSimilarity = (a, b) => artistSimilarity(a, b);
  return model;
}

// ------------------------------------------------------------------ connections
function weightedJaccard(wa, wb) {
  let num = 0, den = 0;
  for (const k in wa) {
    const a = wa[k], b = wb[k] || 0;
    num += a < b ? a : b; den += a > b ? a : b;
  }
  for (const k in wb) if (!(k in wa)) den += wb[k];
  return den ? num / den : 0;
}

export function recordSimilarity(model, a, b) {
  if (a === b) return 0;
  let s = weightedJaccard(a.tagWeights, b.tagWeights);
  if (a.family === b.family) s += 0.08;
  const A = model.artistByName.get(a.artist), B = model.artistByName.get(b.artist);
  if (A && B && A.relatedOwned.has(B)) s += 0.3;
  if (a.year && b.year) s += Math.max(0, 0.08 - Math.abs(a.year - b.year) * 0.008);
  if (a.artist === b.artist) s += 0.15;
  return s;
}

function similarRecords(model, rec, n) {
  return model.records
    .filter((r) => r !== rec && r.key !== rec.key)
    .map((r) => ({ r, s: recordSimilarity(model, rec, r) }))
    .sort((x, y) => y.s - x.s)
    .slice(0, n)
    .map((x) => ({ ...x, why: whyLinked(model, rec, x.r) }));
}

export function whyLinked(model, a, b) {
  const out = [];
  if (a.artist === b.artist) out.push('same artist');
  const A = model.artistByName.get(a.artist), B = model.artistByName.get(b.artist);
  if (A && B && A.relatedOwned.has(B)) out.push('related artists');
  const shared = a.tags.filter((t) => b.tagWeights[t]).slice(0, 3);
  if (shared.length) out.push(shared.join(', '));
  if (a.year && b.year && Math.abs(a.year - b.year) <= 1 && out.length < 2) out.push(`both ${b.year === a.year ? a.year : 'around ' + a.year}`);
  return out;
}

function artistSimilarity(a, b) {
  let s = weightedJaccard(a.tagWeights, b.tagWeights);
  if (a.relatedOwned.has(b)) s += 0.5;
  return s;
}

// ------------------------------------------------------------------ formatting
export function fmtDuration(sec) {
  if (!sec) return '';
  const h = Math.floor(sec / 3600), m = Math.round((sec % 3600) / 60);
  return h ? `${h} hr ${m} min` : `${m} min`;
}
export const fmtTrackTime = (ms) => {
  if (!ms) return '';
  const s = Math.round(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
export const fold2 = fold;

export function locationLabel(loc) {
  if (!loc) return 'Not shelved';
  if (/^\d+$/.test(loc)) return `Cubby ${loc}`;
  return loc === 'Wall' ? 'On the wall' : loc;
}

/** Position of a record within its cubby, e.g. { n: 12, of: 35 } */
export function shelfPosition(model, rec) {
  const same = model.records.filter((r) => r.location === rec.location);
  return { n: same.indexOf(rec) + 1, of: same.length };
}
