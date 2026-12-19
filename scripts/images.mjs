#!/usr/bin/env node
// Makes webp copies of every cover in three sizes and pulls out each cover's main
// colours into data/enriched.json. Needs `npm install` (sharp).
//   assets/covers/      640px, for the record page and the 3D shelf
//   assets/thumbs/      320px, for the record grid
//   assets/thumbs/sm/   128px, for small covers (search, lists, charts, maps)
import sharp from 'sharp';
import { existsSync, mkdirSync, readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { readRecords, readJSON, writeJSON, albumKey, ENRICHED_PATH } from './lib.mjs';

const SIZES = [
  { dir: 'assets/covers', px: 640, quality: 80 },
  { dir: 'assets/thumbs', px: 320, quality: 78 },
  { dir: 'assets/thumbs/sm', px: 128, quality: 72 },
];
for (const s of SIZES) mkdirSync(s.dir, { recursive: true });
mkdirSync('data', { recursive: true });

const baseName = (art) => art.split('/').pop().replace(/\.[a-z]+$/i, '');

const db = readJSON(ENRICHED_PATH, { albums: {}, artists: {} });
db.albums ||= {};

const hex = ([r, g, b]) => '#' + [r, g, b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');

function rgbToHsl([r, g, b]) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, s, l];
}

// k-means on a 48x48 copy of the cover
function palette(pixels, k = 5) {
  const pts = [];
  for (let i = 0; i < pixels.length; i += 3) pts.push([pixels[i], pixels[i + 1], pixels[i + 2]]);
  let cents = Array.from({ length: k }, (_, i) => pts[Math.floor(((i + 0.5) / k) * pts.length)].slice());
  let assign = new Array(pts.length).fill(0);
  for (let it = 0; it < 12; it++) {
    for (let p = 0; p < pts.length; p++) {
      let best = 0, bd = Infinity;
      for (let c = 0; c < k; c++) {
        const d = (pts[p][0] - cents[c][0]) ** 2 + (pts[p][1] - cents[c][1]) ** 2 + (pts[p][2] - cents[c][2]) ** 2;
        if (d < bd) { bd = d; best = c; }
      }
      assign[p] = best;
    }
    const sums = Array.from({ length: k }, () => [0, 0, 0, 0]);
    pts.forEach((p, i) => { const s = sums[assign[i]]; s[0] += p[0]; s[1] += p[1]; s[2] += p[2]; s[3]++; });
    cents = sums.map((s, i) => (s[3] ? [s[0] / s[3], s[1] / s[3], s[2] / s[3]] : cents[i]));
  }
  const counts = new Array(k).fill(0);
  assign.forEach((a) => counts[a]++);
  return cents
    .map((c, i) => ({ c, w: counts[i] / pts.length }))
    .filter((x) => x.w > 0)
    .sort((a, b) => b.w - a.w);
}

// Covers queued from the site that the browser wasn't allowed to copy itself
// (Discogs images): download them into assets/img first.
const QUEUE = 'data/cover-queue.json';
if (existsSync(QUEUE)) {
  const queue = readJSON(QUEUE, {});
  for (const [art, url] of Object.entries(queue)) {
    const out = '.' + art;
    if (!art.startsWith('/assets/img/') || art.includes('..')) { delete queue[art]; continue; }
    if (!existsSync(out)) {
      try {
        const res = await fetch(url, { headers: { 'User-Agent': 'KevinsRecordCollection/1.0 +https://kingvuong.github.io' } });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const buf = Buffer.from(await res.arrayBuffer());
        await sharp(buf).resize(600, 600, { fit: 'cover' }).jpeg({ quality: 86 }).toFile(out);
        console.log(`downloaded cover ${art}`);
      } catch (e) { console.log(`couldn't download ${url}: ${e.message}`); continue; }
    }
    delete queue[art];
  }
  if (Object.keys(queue).length) writeFileSync(QUEUE, JSON.stringify(queue, null, 2) + '\n');
  else unlinkSync(QUEUE);
}

const records = readRecords();
let made = 0;
for (const r of records) {
  const src = '.' + r.Art;
  if (!r.Art || !existsSync(src)) { console.log(`no cover: ${r.Artist} — ${r.Album}`); continue; }
  const key = albumKey(r.Artist, r.Album);
  const e = (db.albums[key] ||= {});
  const hash = createHash('sha1').update(readFileSync(src)).digest('hex').slice(0, 12);
  const changed = e.colors?.hash !== hash;
  for (const size of SIZES) {
    const out = `${size.dir}/${baseName(r.Art)}.webp`;
    if (!existsSync(out) || (changed && e.colors?.hash)) {
      await sharp(src).resize(size.px, size.px, { fit: 'cover' }).webp({ quality: size.quality }).toFile(out);
      made++;
    }
  }
  if (!changed && !process.argv.includes('--refresh')) continue;
  const { data } = await sharp(src).resize(48, 48, { fit: 'cover' }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const pal = palette(data);
  const avg = [0, 1, 2].map((ch) => pal.reduce((s, p) => s + p.c[ch] * p.w, 0));
  // "Accent" = the most saturated colour that covers a decent share of the cover
  const accent = pal
    .filter((p) => p.w > 0.08)
    .map((p) => ({ ...p, chroma: Math.max(...p.c) - Math.min(...p.c) }))
    .sort((a, b) => b.chroma * (0.5 + b.w) - a.chroma * (0.5 + a.w))[0] || pal[0];
  const [h, s, l] = rgbToHsl(avg);
  e.colors = {
    src: r.Art,
    hash,
    palette: pal.map((p) => [hex(p.c), +p.w.toFixed(3)]),
    average: hex(avg),
    accent: hex(accent.c),
    hue: Math.round(rgbToHsl(accent.c)[0]),
    saturation: +s.toFixed(3),
    lightness: +l.toFixed(3),
  };
}
writeJSON(ENRICHED_PATH, db);
console.log(`cover images made: ${made}, records: ${records.length}`);
