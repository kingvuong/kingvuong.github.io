// Finding a record from a photo of its cover: read the words on it (OCR, with
// Tesseract running in this browser, loaded only when first used), search
// Discogs with them, then put the results whose cover looks most like the
// photo first.

let workerP = null;
let progressFn = null;
function getWorker() {
  return (workerP ||= (async () => {
    const { createWorker } = (await import('tesseract')).default;
    return createWorker('eng', 1, {
      workerPath: '/assets/vendor/tesseract/worker.min.js',
      corePath: '/assets/vendor/tesseract',
      langPath: '/assets/vendor/tesseract',
      logger: (m) => progressFn?.(m),
    });
  })().catch((e) => { workerP = null; throw e; }));
}

/** Load a File/Blob/URL as an image element. */
export async function loadImage(src, { cors = false } = {}) {
  const img = new Image();
  if (cors) img.crossOrigin = 'anonymous';
  img.src = typeof src === 'string' ? src : URL.createObjectURL(src);
  await img.decode();
  return img;
}

/** A copy at most `max` px on its longest side, optionally cropped to the centre square. */
function canvasOf(img, max, square = false) {
  let sx = 0, sy = 0, sw = img.naturalWidth, sh = img.naturalHeight;
  if (square) { const s = Math.min(sw, sh); sx = (sw - s) / 2; sy = (sh - s) / 2; sw = sh = s; }
  const k = Math.min(1, max / Math.max(sw, sh));
  const c = document.createElement('canvas');
  c.width = Math.round(sw * k); c.height = Math.round(sh * k);
  c.getContext('2d', { willReadFrequently: true }).drawImage(img, sx, sy, sw, sh, 0, 0, c.width, c.height);
  return c;
}

const NOISE = new Set(['the', 'and', 'records', 'record', 'stereo', 'mono', 'vinyl', 'lp', 'side', 'presents', 'limited', 'edition', 'feat', 'with']);

/**
 * The words on a cover photo, best first. Covers set words big and sideways
 * and in odd fonts, so only words Tesseract is fairly sure of are kept.
 */
export async function readCover(file, onProgress = () => {}) {
  const img = await loadImage(file);
  progressFn = (m) => {
    if (m.status === 'recognizing text') onProgress(`Reading the cover… ${Math.round(m.progress * 100)}%`);
    else if (/loading|initializ/i.test(m.status)) onProgress('Getting the text reader ready…');
  };
  const worker = await getWorker();
  onProgress('Reading the cover…');
  const words = [];
  // Read it upright and, for spines and sideways type, turned a quarter.
  for (const turn of [0, 1]) {
    let c = canvasOf(img, 1600);
    if (turn) {
      const r = document.createElement('canvas');
      r.width = c.height; r.height = c.width;
      const g = r.getContext('2d');
      g.translate(r.width, 0); g.rotate(Math.PI / 2); g.drawImage(c, 0, 0);
      c = r;
    }
    const { data } = await worker.recognize(c, {}, { blocks: true });
    for (const b of data.blocks || []) for (const p of b.paragraphs || []) for (const l of p.lines || []) for (const w of l.words || []) {
      const t = w.text.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
      // Mostly letters, a real-looking length, and confident.
      if (t.length < 2 || w.confidence < (turn ? 80 : 65)) continue;
      if ((t.match(/\p{L}/gu) || []).length < t.length * 0.6) continue;
      words.push({ text: t, conf: w.confidence, size: w.bbox.y1 - w.bbox.y0 });
    }
    if (words.length >= 2) break;
  }
  // Bigger type first (the artist and title are usually the largest words).
  const seen = new Set();
  return words.sort((a, b) => b.size - a.size || b.conf - a.conf)
    .filter((w) => { const k = w.text.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; })
    .map((w) => w.text);
}

/** Searches to try, from all the words down to the biggest one or two. */
export function queriesFrom(words) {
  const good = words.filter((w) => !NOISE.has(w.toLowerCase()));
  const out = [good.slice(0, 6), good.slice(0, 3), good.slice(0, 2), good.slice(0, 1)]
    .map((ws) => ws.join(' ')).filter(Boolean);
  return [...new Set(out)];
}

// ------------------------------------------------------------------ "looks like"
/** A tiny colour layout of a cover: 6x6 cells of average colour, from the centre square (`crop` of it). */
function fingerprint(img, crop = 1) {
  const c = document.createElement('canvas');
  c.width = c.height = 6;
  const s = Math.min(img.naturalWidth, img.naturalHeight) * crop;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(img, (img.naturalWidth - s) / 2, (img.naturalHeight - s) / 2, s, s, 0, 0, 6, 6);
  return Array.from(g.getImageData(0, 0, 6, 6).data); // throws if the image host doesn't allow reading pixels
}
/** A cover photo has a border of table or hand around it: use the middle 80%. */
export const photoPrint = async (file) => fingerprint(await loadImage(file), 0.8);
export const thumbPrint = async (url) => fingerprint(await loadImage(url, { cors: true }));
/** 0 = identical, bigger = less alike. */
export function distance(a, b) {
  let d = 0;
  for (let i = 0; i < a.length; i += 4) d += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]);
  return d / (a.length / 4) / 3;
}
