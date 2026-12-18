#!/usr/bin/env node
// Writes data/site.json: the slice of data/enriched.json the site actually reads,
// so visitors download about half as much. Same shape as enriched.json, just
// without lookup bookkeeping (checked dates, hashes, raw tag lists, artwork URLs).
import { readJSON, ENRICHED_PATH } from './lib.mjs';
import { writeFileSync } from 'node:fs';

const OUT = 'data/site.json';
const db = readJSON(ENRICHED_PATH, { albums: {}, artists: {} });

const pick = (o, keys) => {
  if (!o) return undefined;
  if (o.none) return { none: true };
  const out = {};
  for (const k of keys) if (o[k] !== undefined && o[k] !== null && o[k] !== '') out[k] = o[k];
  return out;
};

const albums = {};
for (const [key, e] of Object.entries(db.albums || {})) {
  const a = {};
  if (e.colors) {
    const { palette, average, accent, hue, saturation, lightness } = e.colors;
    a.colors = { palette: (palette || []).slice(0, 3), average, accent, hue, saturation, lightness };
  }
  if (e.added) a.added = e.added;
  const it = pick(e.itunes, ['id', 'url', 'genre', 'released', 'copyright', 'explicit', 'trackCount', 'tracks']);
  if (it) a.itunes = it;
  const dz = pick(e.deezer, ['id', 'url', 'label', 'genres', 'released', 'duration', 'trackCount', 'fans', 'type', 'explicit', 'tracks']);
  if (dz) a.deezer = dz;
  const mb = pick(e.mb, ['id', 'type', 'secondary', 'firstRelease', 'genres', 'tags']);
  if (mb && !mb.none) {
    mb.genres = (mb.genres || []).slice(0, 12);
    mb.tags = (mb.tags || []).slice(0, 12);
  }
  if (mb) a.mb = mb;
  const wiki = pick(e.wiki, ['extract', 'url']);
  if (wiki) a.wiki = wiki;
  albums[key] = a;
}

const artists = {};
for (const [name, e] of Object.entries(db.artists || {})) {
  const a = {};
  const dz = pick(e.deezer, ['url', 'picture', 'fans', 'related']);
  if (dz) a.deezer = dz;
  const mb = pick(e.mb, ['id', 'type', 'country', 'area', 'beginArea', 'begin', 'end', 'genres']);
  if (mb && !mb.none) mb.genres = (mb.genres || []).slice(0, 8);
  if (mb) a.mb = mb;
  const wiki = pick(e.wiki, ['extract', 'url', 'image']);
  if (wiki) a.wiki = wiki;
  artists[name] = a;
}

const json = JSON.stringify({ generated: db.generated || null, albums, artists });
writeFileSync(OUT, json + '\n');
console.log(`${OUT}: ${(json.length / 1024).toFixed(0)} KB (enriched.json is ${(JSON.stringify(db).length / 1024).toFixed(0)} KB minified)`);
