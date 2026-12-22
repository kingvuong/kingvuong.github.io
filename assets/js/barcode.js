// Adding a record by its barcode: read the barcode with the camera (or from a
// photo, or typed in), then look it up. Discogs (with a token) knows vinyl
// pressings best and answers alone when it has the barcode; otherwise
// MusicBrainz, Apple Music and Deezer are asked.
import { icon } from './icons.js';
import { jsonp } from './audio.js';
import { discogsToken, searchBarcode, getRelease, releaseToHit } from './discogs.js';

const FORMATS = ['ean_13', 'upc_a', 'ean_8', 'upc_e'];

export { discogsToken, setDiscogsToken } from './discogs.js';

let detectorP = null;
/** The browser's own barcode reader where there is one (Chrome on Android), else a WebAssembly one. */
function getDetector() {
  return (detectorP ||= (async () => {
    if ('BarcodeDetector' in window) {
      try {
        const have = await window.BarcodeDetector.getSupportedFormats();
        const formats = FORMATS.filter((f) => have.includes(f));
        if (formats.length) return new window.BarcodeDetector({ formats });
      } catch { /* fall through to the WebAssembly reader */ }
    }
    const m = await import('barcode');
    m.prepareZXingModule({
      overrides: { locateFile: (path, prefix) => (path.endsWith('.wasm') ? '/assets/vendor/zxing_reader.wasm' : prefix + path) },
      fireImmediately: true,
    });
    return new m.BarcodeDetector({ formats: FORMATS });
  })().catch((e) => { detectorP = null; throw e; }));
}

/** EAN-13, UPC-A and EAN-8 end in a check digit; a code that passes it was read right. */
export function validBarcode(code) {
  if (!/^\d{8}$|^\d{12,13}$/.test(code)) return false;
  const d = code.split('').map(Number);
  const check = d.pop();
  const sum = d.reverse().reduce((s, x, i) => s + x * (i % 2 === 0 ? 3 : 1), 0);
  return (10 - (sum % 10)) % 10 === check;
}

/**
 * Full-screen camera view that resolves with the first barcode it reads, or
 * null if cancelled. Falls back to taking a photo where live video isn't
 * allowed.
 */
export function scanBarcode() {
  return new Promise((resolve) => {
    const el = document.createElement('div');
    el.className = 'scanner';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-label', 'Scan a barcode');
    el.innerHTML = `
      <video playsinline muted autoplay></video>
      <div class="scan-frame" aria-hidden="true"><i></i></div>
      <div class="scan-top"><p data-hint>Starting the camera…</p></div>
      <div class="scan-ui">
        <label class="btn ghost">${icon('camera', 17)}Use a photo<input type="file" accept="image/*" capture="environment" hidden data-photo></label>
        <button class="btn primary" data-cancel>Cancel</button>
      </div>`;
    document.body.appendChild(el);
    const video = el.querySelector('video');
    const hint = el.querySelector('[data-hint]');
    let stream = null, timer = 0, done = false;

    const finish = (code) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      stream?.getTracks().forEach((t) => t.stop());
      el.remove();
      document.removeEventListener('keydown', onKey, true);
      removeEventListener('hashchange', cancel);
      resolve(code);
    };
    const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); finish(null); } };
    document.addEventListener('keydown', onKey, true);
    const cancel = () => finish(null);
    addEventListener('hashchange', cancel); // the back button or gesture
    el.querySelector('[data-cancel]').onclick = cancel;

    // From a photo: works everywhere, including where the live camera is blocked.
    el.querySelector('[data-photo]').addEventListener('change', async (e) => {
      const f = e.target.files[0];
      if (!f) return;
      hint.textContent = 'Reading the photo…';
      try {
        const det = await getDetector();
        const found = await det.detect(await createImageBitmap(f));
        const code = found.map((b) => b.rawValue).find((v) => /^\d{8,14}$/.test(v));
        if (code) return finish(code);
        hint.textContent = "Couldn't find a barcode in that photo. Try again closer, or cancel and type the number.";
      } catch { hint.textContent = "Couldn't read that photo."; }
    });

    (async () => {
      let det;
      try {
        [det, stream] = await Promise.all([
          getDetector(),
          navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false }),
        ]);
      } catch (e) {
        if (done) return;
        hint.textContent = e?.name === 'NotAllowedError'
          ? 'The camera is blocked for this site. Allow it in your browser settings, or use a photo.'
          : "The camera isn't available here. Use a photo, or cancel and type the number.";
        return;
      }
      if (done) { stream.getTracks().forEach((t) => t.stop()); return; }
      video.srcObject = stream;
      await video.play().catch(() => {});
      hint.textContent = 'Point the camera at the barcode on the back';
      let last = '', seen = 0;
      const tick = async () => {
        if (done) return;
        try {
          if (video.readyState >= 2) {
            const found = await det.detect(video);
            const code = found.map((b) => b.rawValue).find((v) => /^\d{8,14}$/.test(v));
            // Take a code at once if its check digit adds up, or once it's been read twice.
            if (code) {
              seen = code === last ? seen + 1 : 1;
              last = code;
              if (validBarcode(code) || seen >= 2) { navigator.vibrate?.(40); return finish(code); }
            }
          }
        } catch { /* a frame that couldn't be read; try the next */ }
        timer = setTimeout(tick, 120);
      };
      tick();
    })();
  });
}

// ------------------------------------------------------------------ lookup
const timeout = (p, ms = 9000) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);

/** The same code written the ways shops and databases store it (UPC-A is EAN-13 without the leading 0). */
function variants(code) {
  const out = [code];
  if (code.length === 13 && code[0] === '0') out.push(code.slice(1));
  if (code.length === 12) out.push('0' + code);
  return out;
}

/** MusicBrainz media list as Discogs writes it: '2×12" Vinyl', 'CD'. */
function formatOf(media = []) {
  const counts = new Map();
  for (const m of media) if (m.format) counts.set(m.format, (counts.get(m.format) || 0) + 1);
  return [...counts].map(([f, n]) => (n > 1 ? `${n}×${f}` : f)).join(' + ');
}

async function fromMusicBrainz(code) {
  const q = variants(code).map((v) => `barcode:${v}`).join(' OR ');
  const r = await timeout(fetch(`https://musicbrainz.org/ws/2/release/?query=${encodeURIComponent(q)}&fmt=json&limit=10`).then((x) => x.json()));
  const rels = (r.releases || []).filter((x) => variants(code).includes(x.barcode));
  if (!rels.length) return null;
  const vinyl = (x) => (x.media || []).some((m) => /vinyl|12"|7"|10"/i.test(m.format || ''));
  const best = rels.find(vinyl) || rels[0];
  const li = (best['label-info'] || []).find((x) => x.label?.name || x['catalog-number']) || {};
  return {
    details: {
      Label: li.label?.name && li.label.name !== '[no label]' ? li.label.name : '',
      'Catalog#': li['catalog-number'] && li['catalog-number'] !== '[none]' ? li['catalog-number'] : '',
      Format: formatOf(best.media),
      Country: best.country && best.country !== 'XW' ? best.country : '',
      Pressed: (best.date || '').slice(0, 4),
      MusicBrainz: best.id,
    },
    source: 'MusicBrainz',
    artist: (best['artist-credit'] || []).map((c) => c.name + (c.joinphrase || '')).join('').trim(),
    album: best.title,
    year: (best.date || '').slice(0, 4) || null,
    format: formatOf(best.media) || null,
    covers: [`https://coverartarchive.org/release/${best.id}/front-500`],
  };
}

async function fromDiscogs(code) {
  if (!discogsToken()) return null;
  const list = await timeout(searchBarcode(code, variants(code)), 12000);
  if (!list.length) return null;
  // The full release has the real cover, the barcode and the exact format.
  let hit;
  try { hit = releaseToHit(await timeout(getRelease(list[0].id))); } catch { hit = list[0]; }
  return { ...hit, others: list.slice(1) };
}

async function fromApple(code) {
  for (const v of variants(code)) {
    const r = await timeout(jsonp(`https://itunes.apple.com/lookup?upc=${v}&entity=album&country=US`));
    const a = (r.results || []).find((x) => x.wrapperType === 'collection');
    if (a) {
      return {
        source: 'Apple Music',
        artist: a.artistName,
        album: a.collectionName.replace(/\s+-\s+(Single|EP)$/i, ''),
        year: (a.releaseDate || '').slice(0, 4) || null,
        covers: a.artworkUrl100 ? [a.artworkUrl100.replace('100x100bb', '600x600bb')] : [],
      };
    }
  }
  return null;
}

async function fromDeezer(code) {
  for (const v of variants(code)) {
    const r = await timeout(jsonp(`https://api.deezer.com/album/upc:${v}?output=jsonp`));
    if (r && !r.error && r.title) {
      return {
        source: 'Deezer',
        details: { Label: r.label || '' },
        artist: r.artist?.name || '',
        album: r.title,
        year: (r.release_date || '').slice(0, 4) || null,
        covers: r.cover_xl ? [r.cover_xl] : [],
      };
    }
  }
  return null;
}

/**
 * What a barcode is. With Discogs connected and the barcode on it, Discogs
 * alone answers: name, cover and pressing all describe that exact pressing
 * (the shop catalogues can return a different album for a vinyl barcode).
 * Otherwise MusicBrainz, Apple Music and Deezer are merged. Resolves null when
 * nobody knows it; throws only if Discogs itself failed and nothing else knew it.
 */
export async function lookupBarcode(code) {
  let discogsError = null;
  try {
    const d = await fromDiscogs(code);
    if (d) {
      return {
        ...d,
        details: { ...Object.fromEntries(Object.entries(d.details).filter(([, v]) => v)), Barcode: code },
        sources: ['Discogs'],
        discogsUrl: d.url,
      };
    }
  } catch (e) { discogsError = e; }
  const settled = await Promise.allSettled([fromMusicBrainz(code), fromApple(code), fromDeezer(code)]);
  const hits = settled.map((s) => (s.status === 'fulfilled' ? s.value : null)).filter(Boolean);
  if (!hits.length) { if (discogsError) throw discogsError; return null; }
  const main = hits[0];
  // Pressing details: MusicBrainz's describe the vinyl itself; the others only fill gaps.
  const details = { Barcode: code };
  for (const h of hits) for (const [k, v] of Object.entries(h.details || {})) if (v && !details[k]) details[k] = v;
  return {
    ...main,
    details,
    discogsError: discogsError?.message || null,
    year: main.year || hits.find((h) => h.year)?.year || null,
    sources: hits.map((h) => h.source),
    discogsUrl: null,
    // Apple's and Deezer's covers are square and sharp; the Cover Art Archive's can be photos.
    covers: [...hits.filter((h) => h.source !== 'MusicBrainz'), ...hits.filter((h) => h.source === 'MusicBrainz')].flatMap((h) => h.covers),
  };
}
