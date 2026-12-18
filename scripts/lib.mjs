// Shared helpers for the build scripts. The browser has its own copy of the
// CSV parser in assets/js/data.js; keep the record key format the same.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';

export const CSV_PATH = '_data/collection.csv';
export const ENRICHED_PATH = 'data/enriched.json';
export const OVERRIDES_PATH = 'data/overrides.json';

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
  return body.map((r) => Object.fromEntries(head.map((h, i) => [h.trim(), (r[i] ?? '').trim()])));
}

/** Stable key for one album (duplicate copies share a key). */
export const albumKey = (artist, album) => `${artist} — ${album}`;

export function readRecords() {
  return parseCSV(readFileSync(CSV_PATH, 'utf8'));
}

export function readJSON(path, fallback) {
  return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : fallback;
}

export function writeJSON(path, data) {
  writeFileSync(path, JSON.stringify(data, null, 1) + '\n');
}

/** Lowercase, strip accents, edition notes and punctuation, for fuzzy matching. */
export function norm(s = '') {
  return s
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\((?:[^)]*(?:edition|anniversary|cover|picture disc|remaster|deluxe|demo|soundtrack|reissue)[^)]*)\)/g, '')
    .replace(/\[[^\]]*\]/g, '')
    .replace(/&/g, ' and ')
    .replace(/^the\s+/, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function bigrams(s) {
  const t = ` ${s} `;
  const out = [];
  for (let i = 0; i < t.length - 1; i++) out.push(t.slice(i, i + 2));
  return out;
}

/** Dice coefficient on character bigrams, 0..1. */
export function similarity(a, b) {
  const rawA = String(a || '').replace(/\s+/g, ''), rawB = String(b || '').replace(/\s+/g, '');
  a = norm(a); b = norm(b);
  // Titles made only of punctuation, like Sigur Rós's "( )"
  if (!a || !b) return rawA && rawA === rawB ? 1 : 0;
  if (a === b) return 1;
  const A = bigrams(a), B = bigrams(b);
  const m = new Map();
  for (const x of A) m.set(x, (m.get(x) || 0) + 1);
  let hit = 0;
  for (const x of B) { const n = m.get(x); if (n) { hit++; m.set(x, n - 1); } }
  let score = (2 * hit) / (A.length + B.length);
  // One title containing the other ("Abbey Road" vs "Abbey Road (Remastered)")
  if (a.includes(b) || b.includes(a)) score = Math.max(score, 0.85);
  return score;
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Simple per-host pacing so each source keeps to its rate limit. */
export function pacer(minGapMs) {
  let next = 0;
  return async () => {
    const now = Date.now();
    const wait = Math.max(0, next - now);
    next = Math.max(now, next) + minGapMs;
    if (wait) await sleep(wait);
  };
}
