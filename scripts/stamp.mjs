// Runs in the deploy workflow, on the copy of the site about to be published.
// Adds ?v=<commit> to every stylesheet and script the page loads, so a browser
// never mixes files from an old deploy with files from a new one (GitHub Pages
// lets browsers keep each file for 10 minutes). Script modules import each
// other by relative path, so those are versioned through the page's import map.
import { readFileSync, writeFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

const root = process.argv[2] || '.';
const v = (process.env.GITHUB_SHA || Date.now().toString(36)).slice(0, 10);
const walk = (dir) => readdirSync(dir).flatMap((f) => {
  const p = join(dir, f);
  return statSync(p).isDirectory() ? walk(p) : [p];
});
const url = (p) => '/' + relative(root, p).split(sep).join('/');

const file = join(root, 'index.html');
let html = readFileSync(file, 'utf8');
const stamp = (u) => `${u}?v=${v}`;

// the import map: 'three' plus every module of the site's own code
const mapMatch = html.match(/<script type="importmap">([\s\S]*?)<\/script>/);
if (!mapMatch) throw new Error('index.html has no import map');
const map = JSON.parse(mapMatch[1]);
for (const [k, u] of Object.entries(map.imports)) map.imports[k] = stamp(u);
for (const p of walk(join(root, 'assets/js')).filter((p) => p.endsWith('.js'))) map.imports[url(p)] = stamp(url(p));
html = html.replace(mapMatch[0], `<script type="importmap">${JSON.stringify(map)}</script>`);

// files the page links to directly
let n = 0;
html = html.replace(/(href|src)="(\/assets\/(?:css|js)\/[^"?]+\.(?:css|js))"/g, (_, attr, u) => { n++; return `${attr}="${stamp(u)}"`; });
writeFileSync(file, html);

// The offline worker keeps the page, its code and the data. The barcode and
// cover-reading files are large, so those are only kept once they've been used.
const sw = join(root, 'sw.js');
const keep = [
  '/', '/manifest.webmanifest', '/assets/favicon.svg', '/_data/collection.csv', '/data/site.json', '/data/discover.json', '/data/diary.json',
  ...Object.values(map.imports).filter((u) => !/barcode\.min|tesseract/.test(u)),
  ...[...html.matchAll(/href="(\/assets\/css\/[^"]+)"/g)].map((m) => m[1]),
  ...walk(join(root, 'assets/fonts')).filter((p) => p.endsWith('.woff2')).map(url),
  '/assets/vendor/d3.min.js',
].filter((u) => existsSync(join(root, u.split('?')[0])));
writeFileSync(sw, readFileSync(sw, 'utf8').replace("const VERSION = 'dev';", `const VERSION = '${v}';`).replace('const FILES = [];', `const FILES = ${JSON.stringify(keep)};`));
console.log(`Versioned ${Object.keys(map.imports).length} modules and ${n} links as v=${v}`);
