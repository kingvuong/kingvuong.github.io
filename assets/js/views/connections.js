// A map of how everything connects: artists (or albums) pulled together by
// shared genre tags and by Deezer's "related artists".
import { FAMILIES, FAMILY, artURL, recordSimilarity, whyLinked } from '../data.js';
import { esc, coverImg, plural } from '../ui.js';

export function mount(el, app, r) {
  const m = app.model;
  const d3 = window.d3;
  let mode = r.params.get('by') === 'albums' ? 'albums' : 'artists';
  const hidden = new Set();

  el.innerHTML = `<div class="page wide">
    <div class="page-head"><h1>Connections</h1>
      <p class="lede">Every ${mode === 'albums' ? 'album' : 'artist'} in the collection, linked to the ones it sounds most like. Thick lines are artists Deezer lists as related; thin lines are shared genre tags. Clusters show the corners of your taste.</p></div>
    <div class="toolbar">
      <div class="seg" role="group" aria-label="Show"><button data-mode="artists">Artists</button><button data-mode="albums">Albums</button></div>
      <div class="legend" data-legend></div>
    </div>
    <div class="conn-wrap"><canvas aria-label="Connection map. Use the Artists and Records pages for a text version."></canvas><div class="conn-side" data-side hidden></div></div>
    <p class="note">Drag to pan, scroll or pinch to zoom, click a circle for details. Circle size is the number of records.</p>
  </div>`;
  const canvas = el.querySelector('canvas');
  const side = el.querySelector('[data-side]');
  const ctx = canvas.getContext('2d');
  const tip = document.createElement('div');
  tip.className = 'viz-tip';
  document.body.appendChild(tip);

  const imgCache = new Map();
  const img = (src) => {
    if (!src) return null;
    if (!imgCache.has(src)) { const i = new Image(); i.src = src; i.onload = () => draw(); imgCache.set(src, i); }
    const i = imgCache.get(src);
    return i.complete && i.naturalWidth ? i : null;
  };

  let nodes = [], links = [], sim = null, transform = d3.zoomIdentity, hover = null, selected = null;
  let W = 0, H = 0;
  const dpr = Math.min(devicePixelRatio, 2);

  function build() {
    el.querySelectorAll('[data-mode]').forEach((b) => b.classList.toggle('on', b.dataset.mode === mode));
    el.querySelector('.lede').textContent = `Every ${mode === 'albums' ? 'album' : 'artist'} in the collection, linked to the ones it sounds most like. Thick lines are artists Deezer lists as related; thin lines are shared genre tags. Clusters show the corners of your taste.`;
    const fams = FAMILIES.filter((f) => m.records.some((x) => x.family === f.id));
    el.querySelector('[data-legend]').innerHTML = fams.map((f) => `<button aria-pressed="${!hidden.has(f.id)}" data-fam="${f.id}"><span class="fam-dot" style="--c:${f.color}"></span>${esc(f.name)}</button>`).join('');

    if (mode === 'artists') {
      nodes = m.artists.filter((a) => !hidden.has(a.family)).map((a) => ({ id: a.id, a, label: a.name, fam: a.family, r: 7 + Math.sqrt(a.records.length) * 5, pic: a.picture || artURL(a.records[0].thumb) }));
      const byId = new Map(nodes.map((n) => [n.a, n]));
      const seen = new Set();
      links = [];
      const addLink = (s, t, w, kind) => {
        const k = [s.id, t.id].sort().join('|');
        if (seen.has(k)) return;
        seen.add(k);
        links.push({ source: s, target: t, w, kind });
      };
      for (const n of nodes) {
        for (const b of n.a.relatedOwned) if (byId.has(b)) addLink(n, byId.get(b), 1, 'related');
        nodes.filter((o) => o !== n).map((o) => ({ o, s: m.artistSimilarity(n.a, o.a) })).sort((x, y) => y.s - x.s).slice(0, 3)
          .filter((x) => x.s > 0.12).forEach(({ o, s }) => addLink(n, o, s, 'genre'));
      }
    } else {
      nodes = m.records.filter((x) => !hidden.has(x.family)).filter((x, i, arr) => arr.findIndex((y) => y.key === x.key) === i)
        .map((x) => ({ id: x.id, rec: x, label: x.album, fam: x.family, r: 9, pic: artURL(x.thumb || x.art) }));
      const seen = new Set();
      links = [];
      for (const n of nodes) {
        nodes.filter((o) => o !== n).map((o) => ({ o, s: recordSimilarity(m, n.rec, o.rec) })).sort((x, y) => y.s - x.s).slice(0, 3)
          .filter((x) => x.s > 0.15).forEach(({ o, s }) => {
            const k = [n.id, o.id].sort().join('|');
            if (seen.has(k)) return;
            seen.add(k);
            links.push({ source: n, target: o, w: s, kind: n.rec.artist === o.rec.artist ? 'related' : 'genre' });
          });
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
      .on('tick', draw);
    selected = null;
    side.hidden = true;
  }

  function resize() {
    const rect = canvas.getBoundingClientRect();
    W = rect.width; H = rect.height;
    canvas.width = W * dpr; canvas.height = H * dpr;
    draw();
  }

  const neighbors = (n) => new Set(links.filter((l) => l.source === n || l.target === n).flatMap((l) => [l.source, l.target]));

  function draw() {
    if (!W) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.translate(W / 2 + transform.x, H / 2 + transform.y);
    ctx.scale(transform.k, transform.k);
    const focus = selected || hover;
    const nb = focus ? neighbors(focus) : null;
    for (const l of links) {
      const on = !focus || l.source === focus || l.target === focus;
      ctx.strokeStyle = on && focus ? '#e9b872' : l.kind === 'related' ? 'rgba(233,184,114,0.35)' : 'rgba(255,255,255,0.12)';
      ctx.globalAlpha = on ? 1 : 0.15;
      ctx.lineWidth = (l.kind === 'related' ? 2.2 : 1) / Math.sqrt(transform.k);
      ctx.beginPath(); ctx.moveTo(l.source.x, l.source.y); ctx.lineTo(l.target.x, l.target.y); ctx.stroke();
    }
    ctx.globalAlpha = 1;
    for (const n of nodes) {
      const dim = nb && !nb.has(n);
      ctx.globalAlpha = dim ? 0.2 : 1;
      const i = img(n.pic);
      ctx.save();
      ctx.beginPath();
      if (mode === 'albums') ctx.rect(n.x - n.r, n.y - n.r, n.r * 2, n.r * 2); else ctx.arc(n.x, n.y, n.r, 0, Math.PI * 2);
      ctx.fillStyle = FAMILY[n.fam].color;
      ctx.fill();
      if (i) { ctx.clip(); ctx.drawImage(i, n.x - n.r, n.y - n.r, n.r * 2, n.r * 2); }
      ctx.restore();
      // ring in the genre-family colour; 2px surface gap first so overlaps read
      ctx.lineWidth = 2.5 / transform.k;
      ctx.strokeStyle = n === focus ? '#fff' : FAMILY[n.fam].color;
      ctx.beginPath();
      if (mode === 'albums') ctx.rect(n.x - n.r, n.y - n.r, n.r * 2, n.r * 2); else ctx.arc(n.x, n.y, n.r, 0, Math.PI * 2);
      ctx.stroke();
    }
    // labels for bigger artists, or the focus and its neighbours
    ctx.font = `${12 / transform.k}px Inter, sans-serif`;
    ctx.textAlign = 'center';
    for (const n of nodes) {
      const show = nb ? nb.has(n) : (mode === 'artists' && (n.r > 14 || transform.k > 1.6)) || transform.k > 2.4;
      if (!show) continue;
      ctx.globalAlpha = 1;
      const y = n.y + n.r + 13 / transform.k;
      ctx.lineWidth = 3 / transform.k;
      ctx.strokeStyle = '#1e1915';
      ctx.strokeText(n.label, n.x, y);
      ctx.fillStyle = n === focus ? '#fff' : '#d8cbbd';
      ctx.fillText(n.label, n.x, y);
    }
    ctx.globalAlpha = 1;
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
    if (!n) { side.hidden = true; draw(); return; }
    const nb = links.filter((l) => l.source === n || l.target === n).map((l) => ({ o: l.source === n ? l.target : l.source, kind: l.kind }));
    if (mode === 'artists') {
      const a = n.a;
      side.innerHTML = `${a.picture ? `<img class="hero" src="${esc(a.picture)}" alt="">` : ''}
        <h3>${esc(a.name)}</h3><div class="note" style="margin:0">${esc(FAMILY[a.family].name)} · ${plural(a.records.length, 'record')}</div>
        <ul>${nb.map(({ o, kind }) => `<li>${kind === 'related' ? '◆' : '·'} <a href="#" data-node="${o.id}">${esc(o.label)}</a> <span class="note">${kind === 'related' ? 'related artist' : esc(a.tags.filter((t) => o.a.tagWeights[t]).slice(0, 2).join(', '))}</span></li>`).join('')}</ul>
        <p><a class="more" href="#/artist/${a.id}">Open ${esc(a.name)}</a></p>`;
    } else {
      const x = n.rec;
      side.innerHTML = `${coverImg(x, { cls: 'hero' })}<h3>${esc(x.album)}</h3><div class="note" style="margin:0">${esc(x.artist)}${x.year ? ' · ' + x.year : ''}</div>
        <ul>${nb.map(({ o }) => `<li><a href="#" data-node="${o.id}">${esc(o.label)}</a> <span class="note">${esc(whyLinked(m, x, o.rec).join(' · '))}</span></li>`).join('')}</ul>
        <p><a class="more" href="#/record/${x.id}">Open record</a></p>`;
    }
    side.hidden = false;
    draw();
  }
  side.addEventListener('click', (e) => {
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
  const zoom = d3.zoom().scaleExtent([0.3, 5]).on('zoom', (e) => { transform = e.transform; draw(); });
  const drag = d3.drag()
    .subject((e) => { const n = nodeAt(e.sourceEvent.offsetX, e.sourceEvent.offsetY); return n ? { ...n, x: 0, y: 0, node: n } : null; })
    .on('start', (e) => { if (!e.active) sim.alphaTarget(0.2).restart(); const [x, y] = transform.invert([e.sourceEvent.offsetX - W / 2, e.sourceEvent.offsetY - H / 2]); e.subject.node.fx = x; e.subject.node.fy = y; })
    .on('drag', (e) => { const [x, y] = transform.invert([e.sourceEvent.offsetX - W / 2, e.sourceEvent.offsetY - H / 2]); e.subject.node.fx = x; e.subject.node.fy = y; })
    .on('end', (e) => { if (!e.active) sim.alphaTarget(0); e.subject.node.fx = null; e.subject.node.fy = null; });
  d3.select(canvas).call(drag).call(zoom);
  canvas.addEventListener('pointermove', (e) => {
    const n = nodeAt(e.offsetX, e.offsetY);
    if (n !== hover) { hover = n; draw(); }
    canvas.style.cursor = n ? 'pointer' : 'grab';
    if (n) {
      tip.innerHTML = mode === 'artists'
        ? `<b>${esc(n.a.name)}</b><span>${plural(n.a.records.length, 'record')} · ${esc(n.a.tags.slice(0, 3).join(', '))}</span>`
        : `<b>${esc(n.rec.album)}</b><span>${esc(n.rec.artist)} · ${esc(n.rec.tags.slice(0, 2).join(', '))}</span>`;
      tip.style.left = `${Math.min(e.clientX + 14, innerWidth - 270)}px`;
      tip.style.top = `${e.clientY + 14}px`;
      tip.classList.add('show');
    } else tip.classList.remove('show');
  });
  canvas.addEventListener('pointerleave', () => { hover = null; tip.classList.remove('show'); draw(); });
  canvas.addEventListener('click', (e) => { showSide(nodeAt(e.offsetX, e.offsetY)); });

  el.addEventListener('click', (e) => {
    const b = e.target.closest('[data-mode]');
    if (b && b.dataset.mode !== mode) {
      mode = b.dataset.mode;
      history.replaceState(null, '', `#/connections${mode === 'albums' ? '?by=albums' : ''}`);
      build();
    }
    const f = e.target.closest('[data-fam]');
    if (f) { hidden.has(f.dataset.fam) ? hidden.delete(f.dataset.fam) : hidden.add(f.dataset.fam); build(); }
  });

  const ro = new ResizeObserver(resize);
  ro.observe(canvas);
  build();
  resize();
  return () => { sim?.stop(); ro.disconnect(); tip.remove(); };
}
