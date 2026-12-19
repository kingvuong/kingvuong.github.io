// Discogs: the biggest catalogue of vinyl pressings. Everything here runs in
// this browser with Kevin's personal access token (kept in localStorage like
// the GitHub one), so it only works where he's connected it.
//
// Discogs' API terms: show "Data provided by Discogs" with a link wherever its
// data appears, and never keep marketplace prices or collection value for more
// than 6 hours. Prices and value are only ever fetched live and kept in memory.

const API = 'https://api.discogs.com';
const LS_TOKEN = 'rc.discogsToken';
const LS_ME = 'rc.discogsUser';

export const discogsToken = () => localStorage.getItem(LS_TOKEN) || '';
export function setDiscogsToken(t) {
  if (t) localStorage.setItem(LS_TOKEN, t.trim());
  else { localStorage.removeItem(LS_TOKEN); localStorage.removeItem(LS_ME); }
}
export const hasDiscogs = () => !!discogsToken();
export const ATTRIBUTION = 'Data provided by <a href="https://www.discogs.com" target="_blank" rel="noopener">Discogs</a>. This site isn\'t affiliated with, sponsored or endorsed by Discogs. “Discogs” is a trademark of Zink Media, LLC.';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Call the API. The token goes in the query string, so plain GETs need no CORS preflight. */
export async function dg(path, { params = {}, method = 'GET', token = discogsToken(), signal } = {}) {
  if (!token) throw new Error('Connect Discogs on the Edit page first.');
  const q = new URLSearchParams({ ...Object.fromEntries(Object.entries(params).filter(([, v]) => v !== '' && v != null)), token });
  for (let attempt = 0; ; attempt++) {
    let res;
    try {
      res = await fetch(`${API}${path}${path.includes('?') ? '&' : '?'}${q}`, { method, signal });
    } catch (e) {
      if (e.name === 'AbortError') throw e;
      throw new Error("Couldn't reach Discogs. Check your connection and try again.");
    }
    if (res.status === 429 && attempt < 3) { await sleep(1500 * (attempt + 1)); continue; } // 60 requests a minute
    if (res.status === 204) return null;
    let body = null;
    try { body = await res.json(); } catch { /* empty */ }
    if (!res.ok) {
      const err = new Error(res.status === 401 ? 'Discogs did not accept the token. Reconnect it on the Edit page.'
        : res.status === 404 ? 'Discogs has no such item.' : body?.message || `Discogs answered ${res.status}.`);
      err.status = res.status;
      throw err;
    }
    return body;
  }
}

/** Who the token belongs to (cached: it never changes for a token). */
export async function me() {
  try { const c = JSON.parse(localStorage.getItem(LS_ME) || 'null'); if (c?.username) return c; } catch { /* refetch */ }
  const id = await dg('/oauth/identity');
  let profile = {};
  try { profile = await dg(`/users/${encodeURIComponent(id.username)}`); } catch { /* the name is enough */ }
  const out = { username: id.username, avatar: profile.avatar_url || '', collection: profile.num_collection ?? null, wants: profile.num_wantlist ?? null };
  localStorage.setItem(LS_ME, JSON.stringify(out));
  return out;
}
export async function connect(token) {
  const id = await dg('/oauth/identity', { token });
  setDiscogsToken(token);
  localStorage.removeItem(LS_ME);
  return id;
}

// ------------------------------------------------------------------ shaping
/** "Artist (2)" is how Discogs tells apart artists who share a name; "Name*" marks a variant spelling. */
export const cleanName = (s = '') => s.replace(/\s+\(\d+\)$/, '').replace(/\*$/, '').trim();
const artistsOf = (list = []) => list.map((a) => cleanName(a.anv || a.name) + (a.join ? ` ${a.join} ` : ' & '))
  .join('').replace(/\s*(&|,)\s*$/, '').replace(/\s+,/g, ',').replace(/\s+/g, ' ').trim();

/** Formats the way Discogs writes them on a release: '2×Vinyl (Deep Red)', 'Vinyl + 7"'. */
export function formatText(formats = []) {
  return formats.map((f) => {
    const qty = +f.qty > 1 ? `${f.qty}×` : '';
    const size = (f.descriptions || []).find((d) => /^\d+"$/.test(d));
    return `${qty}${size && f.name === 'Vinyl' ? `${size} ` : ''}${f.name}${f.text ? ` (${f.text})` : ''}`;
  }).join(' + ');
}
const isVinyl = (formats = []) => formats.some((f) => /vinyl|lp/i.test(f.name || f));
const realImage = (u) => (u && !/spacer\.gif/.test(u) ? u : null);
const yearOf = (s) => { const y = String(s || '').slice(0, 4); return /^\d{4}$/.test(y) && y !== '0000' ? y : ''; };

/**
 * A full release (from /releases/:id) as the site uses it: the name for the
 * record, a cover, and the pressing details for your copy.
 */
export function releaseToHit(r) {
  const label = (r.labels || [])[0] || {};
  const barcode = (r.identifiers || []).find((i) => i.type === 'Barcode')?.value?.replace(/\D/g, '') || '';
  const primary = (r.images || []).find((i) => i.type === 'primary') || (r.images || [])[0];
  const format = formatText(r.formats);
  return {
    source: 'Discogs',
    url: r.uri || `https://www.discogs.com/release/${r.id}`,
    id: r.id,
    masterId: r.master_id || null,
    artist: artistsOf(r.artists) || cleanName(r.artists_sort || ''),
    album: r.title,
    year: yearOf(r.released) || (r.year ? String(r.year) : null),
    format: format || null,
    styles: [...(r.genres || []), ...(r.styles || [])],
    details: {
      Barcode: barcode.length >= 8 ? barcode : '',
      Label: cleanName(label.name || ''),
      'Catalog#': label.catno && label.catno.toLowerCase() !== 'none' ? label.catno : '',
      Format: format,
      Country: r.country || '',
      Pressed: yearOf(r.released) || (r.year ? String(r.year) : ''),
      Discogs: String(r.id),
    },
    covers: [realImage(primary?.uri), realImage(r.thumb)].filter(Boolean),
    thumb: realImage(primary?.uri150) || realImage(r.thumb),
  };
}

/** A collection or wantlist item's basic_information, in the same shape (no barcode in it). */
export function basicToHit(b) {
  const label = (b.labels || [])[0] || {};
  const format = formatText(b.formats);
  return {
    source: 'Discogs',
    url: `https://www.discogs.com/release/${b.id}`,
    id: b.id,
    masterId: b.master_id || null,
    artist: artistsOf(b.artists),
    album: b.title,
    year: b.year ? String(b.year) : null,
    format,
    styles: [...(b.genres || []), ...(b.styles || [])],
    details: {
      Label: cleanName(label.name || ''),
      'Catalog#': label.catno && label.catno.toLowerCase() !== 'none' ? label.catno : '',
      Format: format,
      Pressed: b.year ? String(b.year) : '',
      Discogs: String(b.id),
    },
    covers: [realImage(b.cover_image), realImage(b.thumb)].filter(Boolean),
    thumb: realImage(b.thumb) || realImage(b.cover_image),
  };
}

/** A search result ("Artist - Title"), in the same shape. */
export function searchToHit(x) {
  const [artist, ...rest] = (x.title || '').split(' - ');
  const fmt = x.formats ? formatText(x.formats) : (x.format || []).join(', ');
  return {
    source: 'Discogs',
    type: x.type,
    url: x.uri ? `https://www.discogs.com${x.uri}` : null,
    id: x.id,
    masterId: x.type === 'master' ? x.id : x.master_id || null,
    artist: cleanName(artist),
    album: rest.join(' - ').trim() || artist,
    year: x.year ? String(x.year) : null,
    format: fmt,
    vinyl: isVinyl(x.formats || x.format || []),
    details: {
      Label: cleanName((x.label || [])[0] || ''),
      'Catalog#': x.catno && x.catno.toLowerCase() !== 'none' ? x.catno : '',
      Format: fmt,
      Country: x.country || '',
      Pressed: x.year ? String(x.year) : '',
      Discogs: x.type === 'release' ? String(x.id) : '',
    },
    covers: [realImage(x.cover_image)].filter(Boolean),
    thumb: realImage(x.thumb) || realImage(x.cover_image),
  };
}

// ------------------------------------------------------------------ catalogue
const releaseCache = new Map();
export function getRelease(id) {
  if (!releaseCache.has(+id)) releaseCache.set(+id, dg(`/releases/${id}`).catch((e) => { releaseCache.delete(+id); throw e; }));
  return releaseCache.get(+id);
}
export const getMaster = (id) => dg(`/masters/${id}`);

/** The pressings of an album. Discogs calls the album a "master" and each pressing a "version". */
export async function masterVersions(id, { vinylOnly = true, page = 1 } = {}) {
  const r = await dg(`/masters/${id}/versions`, { params: { per_page: 100, page, sort: 'released', sort_order: 'asc', ...(vinylOnly ? { format: 'Vinyl' } : {}) } });
  return {
    pages: r.pagination?.pages || 1,
    versions: (r.versions || []).map((v) => ({
      id: v.id,
      title: v.title,
      label: cleanName(v.label || ''),
      catno: v.catno && v.catno.toLowerCase() !== 'none' ? v.catno : '',
      country: v.country || '',
      year: yearOf(v.released),
      format: v.format || '',
      thumb: realImage(v.thumb),
      inCollection: !!v.stats?.user?.in_collection,
    })),
  };
}

/** Releases with this barcode, vinyl first. */
export async function searchBarcode(code, variants = [code]) {
  for (const v of variants) {
    const r = await dg('/database/search', { params: { type: 'release', barcode: v, per_page: 25 } });
    const list = (r.results || []).map(searchToHit);
    if (list.length) return list.sort((a, b) => b.vinyl - a.vinyl);
  }
  return [];
}

/**
 * Albums (masters) and vinyl pressings matching some text. Pressings that
 * belong to an album in the list are folded into it; the rest (often new
 * releases that don't have a master yet) are listed on their own.
 */
export async function searchText(q, { signal } = {}) {
  const [m, r] = await Promise.all([
    dg('/database/search', { params: { q, type: 'master', per_page: 12 }, signal }),
    dg('/database/search', { params: { q, type: 'release', format: 'Vinyl', per_page: 24 }, signal }),
  ]);
  const masters = (m.results || []).map(searchToHit);
  const have = new Set(masters.map((x) => x.id));
  const loose = [];
  const seen = new Set();
  for (const x of (r.results || []).map(searchToHit)) {
    if (x.masterId && have.has(x.masterId)) continue;
    // One tile per master that wasn't in the master results.
    if (x.masterId) { if (seen.has(x.masterId)) continue; seen.add(x.masterId); }
    loose.push(x);
  }
  return [...masters, ...loose];
}

// ------------------------------------------------------------------ your account
async function pages(path, key, params = {}) {
  const out = [];
  for (let page = 1; page <= 50; page++) {
    const r = await dg(path, { params: { per_page: 100, page, ...params } });
    out.push(...(r[key] || []));
    if (page >= (r.pagination?.pages || 1)) break;
  }
  return out;
}

/** Every release in your Discogs collection (all folders). */
export async function collection() {
  const { username } = await me();
  const items = await pages(`/users/${encodeURIComponent(username)}/collection/folders/0/releases`, 'releases', { sort: 'added', sort_order: 'desc' });
  return items.map((x) => ({ ...basicToHit(x.basic_information), instanceId: x.instance_id, added: x.date_added, rating: x.rating || 0 }));
}
/** Put a release in your Discogs collection ("Uncategorized" folder). */
export async function addToCollection(releaseId) {
  const { username } = await me();
  return dg(`/users/${encodeURIComponent(username)}/collection/folders/1/releases/${releaseId}`, { method: 'POST' });
}
export async function inCollection(releaseId) {
  const { username } = await me();
  const r = await dg(`/users/${encodeURIComponent(username)}/collection/releases/${releaseId}`);
  return (r.releases || []).length > 0;
}

export async function wantlist() {
  const { username } = await me();
  const items = await pages(`/users/${encodeURIComponent(username)}/wants`, 'wants');
  return items.map((x) => ({ ...basicToHit(x.basic_information), added: x.date_added, notes: x.notes || '' }));
}
export async function addWant(releaseId) {
  const { username } = await me();
  return dg(`/users/${encodeURIComponent(username)}/wants/${releaseId}`, { method: 'PUT' });
}
export async function removeWant(releaseId) {
  const { username } = await me();
  return dg(`/users/${encodeURIComponent(username)}/wants/${releaseId}`, { method: 'DELETE' });
}

/** Live only (Discogs' terms): never store these. */
export async function collectionValue() {
  const { username } = await me();
  return dg(`/users/${encodeURIComponent(username)}/collection/value`);
}
export const marketStats = (releaseId) => dg(`/marketplace/stats/${releaseId}`, { params: { curr_abbr: 'USD' } });

// ------------------------------------------------------------------ matching
const norm = (s = '') => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .replace(/\s*[([][^)\]]*(remaster|deluxe|edition|anniversary|reissue|expanded|version|mono|stereo)[^)\]]*[)\]]/g, '')
  .replace(/&/g, 'and').replace(/^the\s+/, '').replace(/[^a-z0-9]/g, '');

/** Is a Discogs item the same album as a record on the site? */
export function sameAlbum(rec, hit) {
  const ra = norm(rec.artist), ha = norm(hit.artist);
  const artistOk = ra === ha || (ra.length > 3 && ha.includes(ra)) || (ha.length > 3 && ra.includes(ha));
  if (!artistOk) return false;
  const rt = norm(rec.album), ht = norm(hit.album);
  return rt === ht || (rt.length > 4 && ht.startsWith(rt)) || (ht.length > 4 && rt.startsWith(ht));
}

/**
 * Pair records on the site with items in your Discogs collection: first by
 * the Discogs release saved with a record, then by barcode/catalog number,
 * then by artist and title.
 */
export function matchCollection(records, items) {
  const byRelease = new Map(items.map((x) => [String(x.id), x]));
  const used = new Set();
  const pairs = [];
  const take = (rec, item, how) => { used.add(item); pairs.push({ rec, item, how }); };
  const rest = [];
  for (const rec of records) {
    const id = rec.row.Discogs;
    if (id && byRelease.has(id) && !used.has(byRelease.get(id))) take(rec, byRelease.get(id), 'release');
    else rest.push(rec);
  }
  const unmatched = [];
  for (const rec of rest) {
    const cat = (rec.row['Catalog#'] || '').toLowerCase().replace(/\W/g, '');
    const item = (cat && items.find((x) => !used.has(x) && x.details['Catalog#'].toLowerCase().replace(/\W/g, '') === cat && sameAlbum(rec, x)))
      || items.find((x) => !used.has(x) && sameAlbum(rec, x));
    if (item) take(rec, item, 'name'); else unmatched.push(rec);
  }
  return { pairs, unmatchedRecords: unmatched, onlyOnDiscogs: items.filter((x) => !used.has(x)) };
}
