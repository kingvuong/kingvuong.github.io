// A map of how everything connects: artists (or albums) pulled together by
// shared genre tags and by Deezer's "related artists".
//
// Drawn on a canvas. Each circle's picture is drawn once into a small sprite at
// the size it appears on screen, so a frame is just a few hundred cheap
// drawImage calls, and frames are batched to one per display refresh.
import { FAMILIES, FAMILY, artURL, recordSimilarity, whyLinked } from '../data.js';
import { esc, coverImg, plural, icon, cssVar, darkTheme } from '../ui.js';

const LEDE = (mode) => `Every ${mode === 'albums' ? 'album' : 'artist'} in the collection, linked to the ones it sounds most like. Thick lines are artists Deezer lists as related; thin lines are shared genre tags. Clusters show the corners of your taste.`;

export function mount(el, app, r) {
  const m = app.model;
  const d3 = window.d3;
  let mode = r.params.get('by') === 'albums' ? 'albums' : 'artists';
  const hidden = new Set();
  let ink;
  const readColours = () => { ink = { link: cssVar('--link'), text: cssVar('--text'), dim: cssVar('--text-2'), halo: cssVar('--pop'), line: cssVar('--line-2') }; };
  readColours();

  el.innerHTML = `<div class="page wide">
    <div class="page-head"><h1>Connections</h1>
      <p class="lede">${LEDE(mode)}</p></div>
    <div class="toolbar">
      <div class="seg" role="group" aria-label="Show"><button data-mode="artists">Artists</button><button data-mode="albums">Albums</button></div>
      <div class="legend" data-legend></div>
    </div>
    <div class="conn-wrap"><canvas aria-label="Connection map. Use the Artists and Records pages for a text version."></canvas><div class="conn-side" data-side hidden></div></div>
    <p class="note">Drag to pan, scroll or pinch to zoom, ${matchMedia('(hover: none)').matches ? 'tap' : 'click'} a circle for details. Circle size is the number of records.</p>
  </div>`;
  const canvas = el.querySelector('canvas');
  const side = el.querySelector('[data-side]');
  const ctx = canvas.getContext('2d');
  const tip = document.createElement('div');
  tip.className = 'viz-tip';
  document.body.appendChild(tip);

  let raf = 0;
  const schedule = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; draw(); }); };

  const imgCache = new Map();
  const failed = new Set();
  const img = (src) => {
    if (!src) return null;
    let i = imgCache.get(src);
    if (!i) { i = new Image(); i.decoding = 'async'; i.src = src; i.onload = schedule; i.onerror = () => { failed.add(src); schedule(); }; imgCache.set(src, i); }
    return i.complete && i.naturalWidth ? i : null;
  };
  // an artist photo that won't load is replaced by one of their covers
  const picOf = (n) => (n.pic && !failed.has(n.pic) ? n.pic : n.alt);

  // node picture + family ring, pre-drawn at the size it shows on screen (power-of-two steps)
  const sprites = new Map();
  function sprite(n) {
    const want = Math.max(8, Math.min(256, n.r * 2 * transform.k * dpr));
    const size = 2 ** Math.ceil(Math.log2(want));
    const im = img(picOf(n));
    const key = `${mode}:${n.id}`;
    const s = sprites.get(key);
    if (s && s.size === size && s.hasImg === !!im) return s.c;
    const c = s?.c || document.createElement('canvas');
    c.width = c.height = size;
    const g = c.getContext('2d');
    const ring = Math.max(1.5, size * 0.07);
    const shape = (inset) => {
      g.beginPath();
      if (mode === 'albums') g.roundRect(inset, inset, size - inset * 2, size - inset * 2, size * 0.16);
      else g.arc(size / 2, size / 2, size / 2 - inset, 0, Math.PI * 2);
    };
    g.clearRect(0, 0, size, size);
    g.save();
    shape(0);
    g.fillStyle = FAMILY[n.fam].color;
    g.fill();
    if (im) { g.clip(); g.drawImage(im, 0, 0, size, size); }
    g.restore();
    g.lineWidth = ring;
    g.strokeStyle = FAMILY[n.fam].color;
    shape(ring / 2);
    g.stroke();
    sprites.set(key, { c, size, hasImg: !!im });
    return c;
  }

  let nodes = [], links = [], sim = null, transform = d3.zoomIdentity, hover = null, selected = null;
  let W = 0, H = 0;
  const dpr = Math.min(devicePixelRatio, 2);

  // Album similarity is the slow part (every pair of records): work it out once.
  let albumTop = null;
  function albumNeighbours() {
    if (albumTop) return albumTop;
    const recs = m.records.filter((x, i, arr) => arr.findIndex((y) => y.key === x.key) === i);
    albumTop = new Map(recs.map((a) => [a, recs.filter((b) => b !== a).map((b) => ({ b, s: recordSimilarity(m, a, b) })).sort((x, y) => y.s - x.s).slice(0, 8)]));
    return albumTop;
  }

  function build() {
    el.querySelectorAll('[data-mode]').forEach((b) => b.classList.toggle('on', b.dataset.mode === mode));
    el.querySelector('.lede').textContent = LEDE(mode);
    const fams = FAMILIES.filter((f) => m.records.some((x) => x.family === f.id));
    el.querySelector('[data-legend]').innerHTML = fams.map((f) => `<button aria-pressed="${!hidden.has(f.id)}" data-fam="${f.id}"><span class="fam-dot" style="--c:${f.color}"></span>${esc(f.name)}</button>`).join('');

    const seen = new Set();
    links = [];
    const addLink = (s, t, w, kind) => {
      const k = s.id < t.id ? `${s.id}|${t.id}` : `${t.id}|${s.id}`;
      if (seen.has(k)) return;
      seen.add(k);
      links.push({ source: s, target: t, w, kind });
    };
    if (mode === 'artists') {
      nodes = m.artists.filter((a) => !hidden.has(a.family)).map((a) => ({ id: a.id, a, label: a.name, fam: a.family, r: 7 + Math.sqrt(a.records.length) * 5, pic: a.picture, alt: artURL(a.records[0].small || a.records[0].thumb) }));
      const byA = new Map(nodes.map((n) => [n.a, n]));
      for (const n of nodes) {
        for (const b of n.a.relatedOwned) if (byA.has(b)) addLink(n, byA.get(b), 1, 'related');
        nodes.filter((o) => o !== n).map((o) => ({ o, s: m.artistSimilarity(n.a, o.a) })).sort((x, y) => y.s - x.s).slice(0, 3)
          .filter((x) => x.s > 0.12).forEach(({ o, s }) => addLink(n, o, s, 'genre'));
      }
    } else {
      const top = albumNeighbours();
      nodes = [...top.keys()].filter((x) => !hidden.has(x.family))
        .map((x) => ({ id: x.id, rec: x, label: x.album, fam: x.family, r: 9, pic: artURL(x.small || x.thumb || x.art) }));
      const byRec = new Map(nodes.map((n) => [n.rec, n]));
      for (const n of nodes) {
        top.get(n.rec).filter(({ b, s }) => byRec.has(b) && s > 0.15).slice(0, 3)
          .forEach(({ b, s }) => addLink(n, byRec.get(b), s, n.rec.artist === b.artist ? 'related' : 'genre'));
      }
    }
    const degree = new Map();
    links.forEach((l) => { degree.set(l.source, (degree.get(l.source) || 0) + 1); degree.set(l.target, (degree.get(l.target) || 0) + 1); });
    sim?.stop();
    sim = d3.forceSimulation(nodes)
      .force('link', d3.forceLink(links).distance((l) => (l.kind === 'related' ? 40 : 70) + l.source.r + l.target.r).strength((l) => Math.min(1, l.w * 1.2) / Math.min(degree.get(l.source), degree.get(l.target))))
      .force('charge', d3.forceManyBody().strength(mode === 'albums' ? -60 : -120))
      .force('collide', d3.forceCollide((n) => n.r + 3))
      .force('x', d3.forceX(0).strength(0.04))
      .force('y', d3.forceY(0).strength(0.05))
      .on('tick', schedule);
    selected = null;
    focusCache = { n: undefined };
    side.hidden = true;
  }

  function resize() {
    const rect = canvas.getBoundingClientRect();
    W = rect.width; H = rect.height;
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    schedule();
  }

  let focusCache = { n: undefined };
  const neighbours = (n) => {
    if (focusCache.n !== n) focusCache = { n, set: n ? new Set(links.filter((l) => l.source === n || l.target === n).flatMap((l) => [l.source, l.target])) : null };
    return focusCache.set;
  };

  function draw() {
    if (!W) return;
    const k = transform.k;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.translate(W / 2 + transform.x, H / 2 + transform.y);
    ctx.scale(k, k);
    const focus = selected || hover;
    const nb = neighbours(focus);
    // links: dim ones first in one path per style, then the focused ones on top
    const lw = 1 / Math.sqrt(k);
    for (const [kind, style, width] of [['genre', ink.line, lw], ['related', ink.link + '66', 2.2 * lw]]) {
      ctx.globalAlpha = focus ? 0.15 : 1;
      ctx.strokeStyle = style;
      ctx.lineWidth = width;
      ctx.beginPath();
      for (const l of links) if (l.kind === kind) { ctx.moveTo(l.source.x, l.source.y); ctx.lineTo(l.target.x, l.target.y); }
      ctx.stroke();
    }
    if (focus) {
      ctx.globalAlpha = 1;
      ctx.strokeStyle = ink.link;
      for (const l of links) {
        if (l.source !== focus && l.target !== focus) continue;
        ctx.lineWidth = (l.kind === 'related' ? 2.4 : 1.4) * lw;
        ctx.beginPath(); ctx.moveTo(l.source.x, l.source.y); ctx.lineTo(l.target.x, l.target.y); ctx.stroke();
      }
    }
    for (const n of nodes) {
      ctx.globalAlpha = nb && !nb.has(n) ? 0.22 : 1;
      ctx.drawImage(sprite(n), n.x - n.r, n.y - n.r, n.r * 2, n.r * 2);
    }
    ctx.globalAlpha = 1;
    if (focus) {
      ctx.lineWidth = 3 / k;
      ctx.strokeStyle = ink.link;
      ctx.beginPath();
      if (mode === 'albums') ctx.roundRect(focus.x - focus.r - 2 / k, focus.y - focus.r - 2 / k, focus.r * 2 + 4 / k, focus.r * 2 + 4 / k, focus.r * 0.4);
      else ctx.arc(focus.x, focus.y, focus.r + 2 / k, 0, Math.PI * 2);
      ctx.stroke();
    }
    // labels for bigger artists, or the focus and its neighbours
    ctx.font = `600 ${12 / k}px Figtree, system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 3.5 / k;
    ctx.strokeStyle = ink.halo;
    for (const n of nodes) {
      const show = nb ? nb.has(n) : (mode === 'artists' && (n.r > 14 || k > 1.6)) || k > 2.4;
      if (!show) continue;
      const y = n.y + n.r + 14 / k;
      ctx.strokeText(n.label, n.x, y);
      ctx.fillStyle = n === focus ? ink.text : ink.dim;
      ctx.fillText(n.label, n.x, y);
    }
  }

  function nodeAt(px, py) {
    const [x, y] = transform.invert([px - W / 2, py - H / 2]);
    let best = null, bd = Infinity;
    for (const n of nodes) {
      const d = Math.hypot(n.x - x, n.y - y);
      if (d < n.r + 4 / transform.k && d < bd) { best = n; bd = d; }
    }
    return best;
  }

  function showSide(n) {
    selected = n;
    if (!n) { side.hidden = true; schedule(); return; }
    const nb = links.filter((l) => l.source === n || l.target === n).map((l) => ({ o: l.source === n ? l.target : l.source, kind: l.kind }));
    const close = `<button class="icon-btn ghost close" data-close-side aria-label="Close">${icon('x', 16)}</button>`;
    if (mode === 'artists') {
      const a = n.a;
      side.innerHTML = `${close}${a.picture ? `<img class="hero round" src="${esc(a.pictureLarge || a.picture)}" alt="">` : ''}
        <h3>${esc(a.name)}</h3><div class="note" style="margin:0">${esc(FAMILY[a.family].name)} · ${plural(a.records.length, 'record')}</div>
        <ul>${nb.map(({ o, kind }) => `<li><a href="#" data-node="${o.id}">${esc(o.label)}</a> <span class="note">${kind === 'related' ? 'Related artist on Deezer' : esc(a.tags.filter((t) => o.a.tagWeights[t]).slice(0, 2).join(', '))}</span></li>`).join('')}</ul>
        <p><a class="more" href="#/artist/${a.id}">Open ${esc(a.name)}${icon('chevron-right', 14)}</a></p>`;
    } else {
      const x = n.rec;
      side.innerHTML = `${close}${coverImg(x, { cls: 'hero', size: 'sm', lazy: false })}<h3>${esc(x.album)}</h3><div class="note" style="margin:0">${esc(x.artist)}${x.year ? ' · ' + x.year : ''}</div>
        <ul>${nb.map(({ o }) => `<li><a href="#" data-node="${o.id}">${esc(o.label)}</a> <span class="note">${esc(whyLinked(m, x, o.rec).join(' · '))}</span></li>`).join('')}</ul>
        <p><a class="more" href="#/record/${x.id}">Open record${icon('chevron-right', 14)}</a></p>`;
    }
    side.hidden = false;
    schedule();
  }
  side.addEventListener('click', (e) => {
    if (e.target.closest('[data-close-side]')) { showSide(null); return; }
    const a = e.target.closest('[data-node]');
    if (!a) return;
    e.preventDefault();
    const n = nodes.find((x) => x.id === a.dataset.node);
    if (n) { showSide(n); centerOn(n); }
  });
  function centerOn(n) {
    d3.select(canvas).transition().duration(600).call(zoom.transform, d3.zoomIdentity.translate(-n.x * transform.k, -n.y * transform.k).scale(transform.k));
  }

  // zoom + pan + node dragging
  const zoom = d3.zoom().scaleExtent([0.3, 5]).on('zoom', (e) => { transform = e.transform; schedule(); });
  const drag = d3.drag()
    .subject((e) => { const n = nodeAt(e.sourceEvent.offsetX, e.sourceEvent.offsetY); return n ? { ...n, x: 0, y: 0, node: n } : null; })
    .on('start', (e) => { if (!e.active) sim.alphaTarget(0.2).restart(); const [x, y] = transform.invert([e.sourceEvent.offsetX - W / 2, e.sourceEvent.offsetY - H / 2]); e.subject.node.fx = x; e.subject.node.fy = y; })
    .on('drag', (e) => { const [x, y] = transform.invert([e.sourceEvent.offsetX - W / 2, e.sourceEvent.offsetY - H / 2]); e.subject.node.fx = x; e.subject.node.fy = y; })
    .on('end', (e) => { if (!e.active) sim.alphaTarget(0); e.subject.node.fx = null; e.subject.node.fy = null; });
  d3.select(canvas).call(drag).call(zoom);
  canvas.addEventListener('pointermove', (e) => {
    const n = nodeAt(e.offsetX, e.offsetY);
    if (n !== hover) { hover = n; schedule(); }
    canvas.style.cursor = n ? 'pointer' : 'grab';
    if (n) {
      tip.innerHTML = mode === 'artists'
        ? `<b>${esc(n.a.name)}</b><span>${plural(n.a.records.length, 'record')} · ${esc(n.a.tags.slice(0, 3).join(', '))}</span>`
        : `<b>${esc(n.rec.album)}</b><span>${esc(n.rec.artist)} · ${esc(n.rec.tags.slice(0, 2).join(', '))}</span>`;
      tip.style.transform = `translate(${Math.min(e.clientX + 14, innerWidth - 290)}px, ${e.clientY + 14}px)`;
      tip.classList.add('show');
    } else tip.classList.remove('show');
  });
  canvas.addEventListener('pointerleave', () => { hover = null; tip.classList.remove('show'); schedule(); });
  canvas.addEventListener('click', (e) => { showSide(nodeAt(e.offsetX, e.offsetY)); });

  el.addEventListener('click', (e) => {
    const b = e.target.closest('[data-mode]');
    if (b && b.dataset.mode !== mode) {
      mode = b.dataset.mode;
      history.replaceState(history.state, '', `#/connections${mode === 'albums' ? '?by=albums' : ''}`);
      build();
    }
    const f = e.target.closest('[data-fam]');
    if (f) { hidden.has(f.dataset.fam) ? hidden.delete(f.dataset.fam) : hidden.add(f.dataset.fam); build(); }
  });

  const ro = new ResizeObserver(resize);
  ro.observe(canvas);
  const recolour = () => { readColours(); schedule(); };
  darkTheme.addEventListener('change', recolour);
  build();
  resize();
  return () => { sim?.stop(); cancelAnimationFrame(raf); ro.disconnect(); darkTheme.removeEventListener('change', recolour); tip.remove(); };
}
