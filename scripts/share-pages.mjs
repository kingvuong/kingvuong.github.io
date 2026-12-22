// Runs in the deploy workflow. Makes one small page per record (/r/<id>/) so a
// shared link shows the album cover and name in messages, then opens the record.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { parseCSV, buildModel, artURL, locationLabel } from '../assets/js/data.js';

const root = process.argv[2] || '.';
const SITE = 'https://kingvuong.github.io';
const esc = (s = '') => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const { rows, head } = parseCSV(readFileSync(join(root, '_data/collection.csv'), 'utf8'));
const model = buildModel(rows, JSON.parse(readFileSync(join(root, 'data/site.json'), 'utf8')), head);

for (const r of model.records) {
  const title = `${r.album} by ${r.artist}`;
  const about = [r.year, r.tags[0], locationLabel(r.location)].filter(Boolean).join(' · ');
  const url = `${SITE}/r/${r.id}/`;
  const dir = join(root, 'r', r.id);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'index.html'), `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>${esc(title)}</title>
<meta name="description" content="${esc(about)}">
<meta property="og:type" content="music.album"><meta property="og:site_name" content="Kevin's Collection">
<meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(about)}">
<meta property="og:url" content="${url}">${r.art ? `<meta property="og:image" content="${SITE}${esc(artURL(r.art))}"><meta property="og:image:width" content="600"><meta property="og:image:height" content="600">` : ''}
<meta name="twitter:card" content="summary">
<link rel="canonical" href="${url}">
<script>location.replace('/#/record/${r.id}')</script>
</head><body><a href="/#/record/${r.id}">${esc(title)}</a></body></html>
`);
}
console.log(`Made ${model.records.length} share pages`);
