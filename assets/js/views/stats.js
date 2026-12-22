// Stats and taste: what the collection says about the person who owns it.
import { FAMILIES, FAMILY, fmtDuration, artURL, CUBBIES } from '../data.js';
import { esc, coverImg, plural } from '../ui.js';

const ACCENT = '#dcdcdc'; // one-series charts are plain; colour is kept for genre families
const SURFACE = '#131313'; // panel colour, for the gap ring around dots
const COUNTRY = new Intl.DisplayNames(['en'], { type: 'region' });

export function mount(el, app) {
  const d3 = window.d3;
  const m = app.model;
  const R = m.records;
  const uniq = R.filter((x, i) => R.findIndex((y) => y.key === x.key) === i);
  const years = uniq.map((x) => x.year).filter(Boolean);
  const totalSec = uniq.reduce((s, x) => s + (x.durationSec || 0), 0);
  const tracks = uniq.reduce((s, x) => s + (x.trackCount || 0), 0);
  const median = (xs) => { const s = xs.slice().sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : null; };
  const withFans = uniq.filter((x) => x.fans != null);
  const obscure = withFans.slice().sort((a, b) => a.fans - b.fans)[0];
  const popular = withFans.slice().sort((a, b) => b.fans - a.fans)[0];
  const topArtist = m.artists.slice().sort((a, b) => b.records.length - a.records.length)[0];
  const famCounts = FAMILIES.map((f) => ({ f, n: R.filter((x) => x.family === f.id).length })).filter((x) => x.n).sort((a, b) => b.n - a.n);
  const decadeCounts = d3.rollups(years, (v) => v.length, (y) => Math.floor(y / 10) * 10).sort((a, b) => b[1] - a[1]);
  const added = R.filter((x) => x.added).map((x) => x.added).sort();
  const countries = d3.rollups(m.artists.filter((a) => a.country), (v) => v.length, (a) => a.country).sort((a, b) => b[1] - a[1]);
  const longest = uniq.filter((x) => x.durationSec).sort((a, b) => b.durationSec - a.durationSec)[0];
  const coverage = Math.round((uniq.filter((x) => x.matched.itunes || x.matched.deezer || x.matched.mb).length / uniq.length) * 100);

  el.innerHTML = `<div class="page wide">
    <div class="page-head"><h1>Stats & taste</h1>
      <p class="lede">${insight()}</p></div>
    <div class="tiles">
      ${tile('Records', R.length, `${plural(m.artists.length, 'artist')}`)}
      ${tile('Music on the shelf', totalSec ? `${Math.round(totalSec / 3600)} hrs` : '–', tracks ? `${tracks.toLocaleString()} tracks` : '')}
      ${tile('Median release year', median(years) || '–', years.length ? `${Math.min(...years)} to ${Math.max(...years)}` : '')}
      ${tile('Biggest genre family', famCounts[0] ? `${Math.round((famCounts[0].n / R.length) * 100)}%` : '–', famCounts[0]?.f.name || '')}
      ${tile('Most collected', topArtist.records.length, esc(topArtist.name))}
      ${tile('Countries', countries.length || '–', countries[0] ? `most from ${esc(COUNTRY.of(countries[0][0]) || countries[0][0])}` : '')}
    </div>

    <div class="panels">
      ${panel('growth', 'How the collection grew', added.length ? `Records by the date they were added to this site, ${fmtDate(added[0])} to now.` : 'Dates appear once album info has been looked up.', 'full')}
      ${panel('families', 'Genre families', 'Each record counted once, in the family its tags lean toward most. Click a bar to see the records.')}
      ${panel('tags', 'Top genre tags', 'A record can have several tags.')}
      ${panel('years', 'Release years', 'Original release year. Click a bar to see that decade.', 'full')}
      ${panel('artists', 'Most collected artists', '')}
      ${panel('cubbies', 'What lives in each cubby', 'Records per cubby, split by genre family.')}
      ${panel('popularity', 'Mainstream or deep cuts?', 'Each dot is a record: release year against how many people follow it on Deezer (log scale). Higher is more mainstream.', 'full')}
      ${panel('lengths', 'Album lengths', longest ? `Longest: ${esc(longest.album)} at ${fmtDuration(longest.durationSec)}.` : '')}
      ${panel('countries', 'Where the artists are from', 'Artist home country, from MusicBrainz.')}
      ${panel('colors', 'The collection by cover colour', 'Covers arranged by their main colour: hue around the circle, darker covers toward the middle. Greyscale covers sit in the centre.', 'full')}
      ${panel('labels', 'Record labels', 'Labels with two or more records.')}
      ${panel('obscure', 'Hidden gems', 'The records with the fewest Deezer fans.')}
    </div>
    <p class="note">Album info comes from Apple Music, Deezer, MusicBrainz and Wikipedia, matched for ${coverage}% of records${m.generated ? `, last updated ${fmtDate(m.generated.slice(0, 10))}` : ''}. Actual listening history isn't connected yet.</p>
  </div>`;

  const tip = document.createElement('div');
  tip.className = 'viz-tip';
  document.body.appendChild(tip);
  const showTip = (e, html) => { tip.innerHTML = html; tip.style.left = `${Math.min(e.clientX + 14, innerWidth - 270)}px`; tip.style.top = `${e.clientY + 14}px`; tip.classList.add('show'); };
  const hideTip = () => tip.classList.remove('show');
  const $ = (id) => el.querySelector(`[data-chart="${id}"]`);

  // ---------------------------------------------------------------- charts
  function hbar(id, data, { color = () => ACCENT, onClick, label = (d) => d.label, fmt = (d) => d.value, tipHTML, max = 12 } = {}) {
    const node = $(id);
    data = data.slice(0, max);
    if (!data.length) { node.innerHTML = '<p class="note">No data yet.</p>'; return; }
    const rowH = 26, labelW = Math.min(190, Math.max(...data.map((d) => label(d).length)) * 7 + 10);
    const w = 520, h = data.length * rowH;
    const x = d3.scaleLinear().domain([0, d3.max(data, (d) => d.value)]).range([0, w - labelW - 40]);
    const svg = d3.select(node).append('svg').attr('viewBox', `0 0 ${w} ${h}`).attr('role', 'img').attr('aria-label', node.closest('.panel').querySelector('h2').textContent);
    const g = svg.selectAll('g').data(data).join('g').attr('transform', (d, i) => `translate(0,${i * rowH})`).style('cursor', onClick ? 'pointer' : null);
    g.append('rect').attr('x', 0).attr('y', 0).attr('width', w).attr('height', rowH).attr('fill', 'transparent');
    g.append('text').attr('x', labelW - 8).attr('y', rowH / 2).attr('dy', '0.35em').attr('text-anchor', 'end').text((d) => truncate(label(d), 26));
    g.append('path').attr('d', (d) => barPath(labelW, 4, Math.max(2, x(d.value)), rowH - 8)).attr('fill', (d) => color(d));
    g.append('text').attr('x', (d) => labelW + x(d.value) + 6).attr('y', rowH / 2).attr('dy', '0.35em').attr('class', 'lbl-strong').text(fmt);
    g.on('mousemove', (e, d) => tipHTML && showTip(e, tipHTML(d))).on('mouseleave', hideTip);
    if (onClick) g.on('click', (e, d) => onClick(d));
    tableView(node, ['', 'Count'], data.map((d) => [label(d), fmt(d)]));
  }

  // growth over time
  (() => {
    const node = $('growth');
    const pts = R.filter((x) => x.added).map((x) => ({ date: new Date(x.added + 'T12:00'), rec: x })).sort((a, b) => a.date - b.date);
    if (!pts.length) { node.innerHTML = '<p class="note">No dates yet.</p>'; return; }
    const days = d3.rollups(pts, (v) => v.map((p) => p.rec), (p) => +p.date).map(([t, recs]) => ({ date: new Date(t), recs }));
    let c = 0;
    days.forEach((d) => { c += d.recs.length; d.total = c; });
    days.push({ date: new Date(), recs: [], total: c });
    const w = 1000, h = 260, ml = 40, mb = 26;
    const x = d3.scaleTime().domain(d3.extent(days, (d) => d.date)).range([ml, w - 10]);
    const y = d3.scaleLinear().domain([0, c]).nice().range([h - mb, 10]);
    const svg = d3.select(node).append('svg').attr('viewBox', `0 0 ${w} ${h}`).attr('role', 'img').attr('aria-label', 'Collection size over time');
    svg.append('g').attr('class', 'grid').selectAll('line').data(y.ticks(4)).join('line').attr('x1', ml).attr('x2', w - 10).attr('y1', y).attr('y2', y);
    svg.append('g').attr('class', 'axis').attr('transform', `translate(0,${h - mb})`).call(d3.axisBottom(x).ticks(6).tickSizeOuter(0));
    svg.append('g').selectAll('text').data(y.ticks(4)).join('text').attr('x', ml - 6).attr('y', y).attr('dy', '0.35em').attr('text-anchor', 'end').text((d) => d);
    svg.append('path').datum(days).attr('fill', 'rgb(255 255 255 / 0.1)').attr('d', d3.area().curve(d3.curveStepAfter).x((d) => x(d.date)).y0(h - mb).y1((d) => y(d.total)));
    svg.append('path').datum(days).attr('fill', 'none').attr('stroke', ACCENT).attr('stroke-width', 2).attr('d', d3.line().curve(d3.curveStepAfter).x((d) => x(d.date)).y((d) => y(d.total)));
    // Label the biggest days, skipping any that would sit on top of another label
    const big = [];
    for (const d of days.filter((x) => x.recs.length >= 3).sort((a, b) => b.recs.length - a.recs.length)) {
      if (big.length < 4 && big.every((o) => Math.abs(x(o.date) - x(d.date)) > 40)) big.push(d);
    }
    svg.append('g').selectAll('circle').data(days.filter((d) => d.recs.length)).join('circle').attr('cx', (d) => x(d.date)).attr('cy', (d) => y(d.total)).attr('r', 4).attr('fill', ACCENT).attr('stroke', SURFACE).attr('stroke-width', 2);
    // labels near the y axis sit to the right of their point so they don't run into the axis numbers
    svg.append('g').selectAll('text').data(big).join('text')
      .attr('x', (d) => x(d.date) + (x(d.date) - ml < 30 ? 10 : 0)).attr('y', (d) => y(d.total) - (x(d.date) - ml < 30 ? 0 : 10)).attr('dy', (d) => (x(d.date) - ml < 30 ? '0.35em' : 0))
      .attr('text-anchor', (d) => (x(d.date) - ml < 30 ? 'start' : 'middle')).text((d) => `+${d.recs.length}`);
    const cross = svg.append('line').attr('stroke', 'rgb(255 255 255 / 0.3)').attr('y1', 10).attr('y2', h - mb).style('display', 'none');
    svg.append('rect').attr('x', ml).attr('y', 0).attr('width', w - ml).attr('height', h).attr('fill', 'transparent')
      .on('mousemove', (e) => {
        const [mx] = d3.pointer(e);
        const t = x.invert(mx);
        const i = Math.max(0, d3.bisector((d) => d.date).right(days, t) - 1);
        const d = days[i];
        cross.style('display', null).attr('x1', x(d.date)).attr('x2', x(d.date));
        showTip(e, `<b>${fmtDate(d.date.toISOString().slice(0, 10))}</b><span>${d.total} records${d.recs.length ? `, added ${d.recs.slice(0, 4).map((r) => esc(r.album)).join(', ')}${d.recs.length > 4 ? ` and ${d.recs.length - 4} more` : ''}` : ''}</span>`);
      })
      .on('mouseleave', () => { cross.style('display', 'none'); hideTip(); });
    tableView(node, ['Date', 'Added', 'Total'], days.filter((d) => d.recs.length).map((d) => [d.date.toISOString().slice(0, 10), d.recs.length, d.total]));
  })();

  hbar('families', famCounts.map(({ f, n }) => ({ label: f.name, value: n, f })), {
    color: (d) => d.f.color, onClick: (d) => app.go(`#/records?family=${d.f.id}&sort=artist`),
    tipHTML: (d) => `<b>${esc(d.f.name)}</b><span>${d.value} records, ${Math.round((d.value / R.length) * 100)}%</span>`,
  });
  hbar('tags', m.genres.slice(0, 14).map((g) => ({ label: g.name, value: g.records.length, g })), {
    onClick: (d) => app.go(`#/genre/${d.g.id}`), tipHTML: (d) => `<b>${esc(d.label)}</b><span>${d.value} records</span>`, max: 14,
  });
  hbar('artists', m.artists.slice().sort((a, b) => b.records.length - a.records.length || a.name.localeCompare(b.name)).slice(0, 12).map((a) => ({ label: a.name, value: a.records.length, a })), {
    onClick: (d) => app.go(`#/artist/${d.a.id}`),
    tipHTML: (d) => `<b>${esc(d.label)}</b><span>${d.a.records.map((r) => esc(r.album)).join(', ')}</span>`,
  });
  hbar('countries', countries.map(([cc, n]) => ({ label: COUNTRY.of(cc) || cc, value: n, cc })), {
    tipHTML: (d) => `<b>${esc(d.label)}</b><span>${m.artists.filter((a) => a.country === d.cc).map((a) => esc(a.name)).slice(0, 12).join(', ')}</span>`, max: 10,
  });
  const labels = d3.rollups(uniq.filter((x) => x.label), (v) => v, (x) => x.label.replace(/\s*(Records|Recordings|Music|Inc\.?|Ltd\.?|LLC)$/i, '')).filter(([, v]) => v.length > 1).sort((a, b) => b[1].length - a[1].length);
  hbar('labels', labels.map(([l, v]) => ({ label: l, value: v.length, v })), {
    tipHTML: (d) => `<b>${esc(d.label)}</b><span>${d.v.map((r) => esc(r.album)).slice(0, 8).join(', ')}</span>`, max: 10,
  });

  // release years
  (() => {
    const node = $('years');
    const recs = uniq.filter((x) => x.year);
    if (!recs.length) { node.innerHTML = '<p class="note">No release years yet.</p>'; return; }
    const lo = Math.min(...years), hi = Math.max(...years, new Date().getFullYear());
    const bins = d3.range(lo, hi + 1).map((yr) => ({ yr, recs: recs.filter((x) => x.year === yr) }));
    const w = 1000, h = 220, ml = 30, mb = 24;
    const x = d3.scaleBand().domain(bins.map((b) => b.yr)).range([ml, w - 5]).paddingInner(0.15);
    const y = d3.scaleLinear().domain([0, d3.max(bins, (b) => b.recs.length)]).nice().range([h - mb, 8]);
    const svg = d3.select(node).append('svg').attr('viewBox', `0 0 ${w} ${h}`).attr('role', 'img').attr('aria-label', 'Records per release year');
    svg.append('g').attr('class', 'grid').selectAll('line').data(y.ticks(4)).join('line').attr('x1', ml).attr('x2', w).attr('y1', y).attr('y2', y);
    svg.append('g').selectAll('text').data(y.ticks(4)).join('text').attr('x', ml - 6).attr('y', y).attr('dy', '0.35em').attr('text-anchor', 'end').text((d) => d);
    svg.append('g').attr('class', 'axis').attr('transform', `translate(0,${h - mb})`).call(d3.axisBottom(x).tickValues(bins.map((b) => b.yr).filter((yr) => yr % 10 === 0 || yr === lo)).tickSizeOuter(0));
    const g = svg.append('g').selectAll('g').data(bins).join('g').style('cursor', 'pointer');
    g.append('rect').attr('x', (b) => x(b.yr)).attr('width', x.bandwidth()).attr('y', 0).attr('height', h - mb).attr('fill', 'transparent');
    g.append('path').attr('d', (b) => (b.recs.length ? vbarPath(x(b.yr), y(b.recs.length), x.bandwidth(), h - mb - y(b.recs.length)) : '')).attr('fill', ACCENT);
    g.on('mousemove', (e, b) => showTip(e, `<b>${b.yr}</b><span>${plural(b.recs.length, 'record')}${b.recs.length ? ': ' + b.recs.slice(0, 6).map((r) => esc(r.album)).join(', ') + (b.recs.length > 6 ? '…' : '') : ''}</span>`))
      .on('mouseleave', hideTip)
      .on('click', (e, b) => app.go(`#/records?decade=${Math.floor(b.yr / 10) * 10}&sort=oldest`));
    tableView(node, ['Year', 'Records'], bins.filter((b) => b.recs.length).map((b) => [b.yr, b.recs.length]));
  })();

  // cubbies stacked by family
  (() => {
    const node = $('cubbies');
    const fams = FAMILIES.filter((f) => R.some((x) => x.family === f.id));
    const rows = CUBBIES.map((c) => ({ c, recs: R.filter((x) => x.location === c) }));
    const w = 520, rowH = 28, labelW = 70, h = rows.length * rowH;
    const x = d3.scaleLinear().domain([0, d3.max(rows, (r) => r.recs.length)]).range([0, w - labelW - 40]);
    const svg = d3.select(node).append('svg').attr('viewBox', `0 0 ${w} ${h}`).attr('role', 'img').attr('aria-label', 'Records per cubby by genre family');
    rows.forEach((row, i) => {
      const g = svg.append('g').attr('transform', `translate(0,${i * rowH})`);
      g.append('text').attr('x', labelW - 8).attr('y', rowH / 2).attr('dy', '0.35em').attr('text-anchor', 'end').text(`Cubby ${row.c}`);
      let x0 = labelW;
      const segs = fams.map((f) => ({ f, n: row.recs.filter((r) => r.family === f.id).length })).filter((s) => s.n);
      segs.forEach((s, k) => {
        const wd = x(s.n);
        g.append('rect').attr('x', x0).attr('y', 4).attr('width', Math.max(1, wd - 2)).attr('height', rowH - 8).attr('rx', k === segs.length - 1 ? 3 : 0).attr('fill', s.f.color)
          .on('mousemove', (e) => showTip(e, `<b>Cubby ${row.c} · ${esc(s.f.name)}</b><span>${plural(s.n, 'record')}</span>`)).on('mouseleave', hideTip);
        x0 += wd;
      });
      g.append('text').attr('x', x0 + 6).attr('y', rowH / 2).attr('dy', '0.35em').attr('class', 'lbl-strong').text(row.recs.length || 'empty');
      g.style('cursor', row.recs.length ? 'pointer' : null).on('click', () => row.recs.length && app.go(`#/shelf/${row.c}`));
    });
    node.insertAdjacentHTML('beforeend', `<div class="legend">${fams.map((f) => `<span><span class="fam-dot" style="--c:${f.color}"></span>${esc(f.name)}</span>`).join('')}</div>`);
    tableView(node, ['Cubby', ...fams.map((f) => f.name)], rows.map((r) => [r.c, ...fams.map((f) => r.recs.filter((x) => x.family === f.id).length)]));
  })();

  // popularity scatter
  (() => {
    const node = $('popularity');
    const pts = uniq.filter((x) => x.year && x.fans != null && x.fans > 0);
    if (pts.length < 5) { node.innerHTML = '<p class="note">Not enough data yet.</p>'; return; }
    const w = 1000, h = 300, ml = 56, mb = 26;
    const x = d3.scaleLinear().domain(d3.extent(pts, (d) => d.year)).nice().range([ml, w - 10]);
    const y = d3.scaleLog().domain(d3.extent(pts, (d) => d.fans)).nice().range([h - mb, 10]);
    const svg = d3.select(node).append('svg').attr('viewBox', `0 0 ${w} ${h}`).attr('role', 'img').attr('aria-label', 'Release year against Deezer fans');
    svg.append('g').attr('class', 'grid').selectAll('line').data(y.ticks(4)).join('line').attr('x1', ml).attr('x2', w).attr('y1', y).attr('y2', y);
    svg.append('g').selectAll('text').data(y.ticks(4).filter((v) => /^1/.test(String(v)))).join('text').attr('x', ml - 6).attr('y', y).attr('dy', '0.35em').attr('text-anchor', 'end').text(d3.format('~s'));
    svg.append('g').attr('class', 'axis').attr('transform', `translate(0,${h - mb})`).call(d3.axisBottom(x).ticks(8, 'd').tickSizeOuter(0));
    svg.append('g').selectAll('circle').data(pts).join('circle')
      .attr('cx', (d) => x(d.year) + (hash(d.id) - 0.5) * 6).attr('cy', (d) => y(d.fans)).attr('r', 5)
      .attr('fill', (d) => FAMILY[d.family].color).attr('stroke', SURFACE).attr('stroke-width', 2).style('cursor', 'pointer')
      .on('mousemove', (e, d) => showTip(e, `${coverImg(d, { size: 'sm', lazy: false })}<b>${esc(d.album)}</b><span>${esc(d.artist)} · ${d.year}<br>${d.fans.toLocaleString()} fans</span>`))
      .on('mouseleave', hideTip).on('click', (e, d) => app.go(`#/record/${d.id}`));
    const fams = FAMILIES.filter((f) => pts.some((p) => p.family === f.id));
    node.insertAdjacentHTML('beforeend', `<div class="legend">${fams.map((f) => `<span><span class="fam-dot" style="--c:${f.color}"></span>${esc(f.name)}</span>`).join('')}</div>`);
    tableView(node, ['Album', 'Artist', 'Year', 'Fans'], pts.slice().sort((a, b) => b.fans - a.fans).map((d) => [d.album, d.artist, d.year, d.fans.toLocaleString()]));
  })();

  // album lengths
  (() => {
    const node = $('lengths');
    const recs = uniq.filter((x) => x.durationSec);
    if (!recs.length) { node.innerHTML = '<p class="note">No lengths yet.</p>'; return; }
    const mins = recs.map((r) => r.durationSec / 60);
    const binW = 5;
    const hi = Math.min(120, Math.ceil(d3.max(mins) / binW) * binW);
    const bins = d3.range(0, hi, binW).map((lo) => ({ lo, recs: recs.filter((r) => { const v = Math.min(r.durationSec / 60, hi - 0.01); return v >= lo && v < lo + binW; }) }));
    const w = 520, h = 200, ml = 26, mb = 24;
    const x = d3.scaleBand().domain(bins.map((b) => b.lo)).range([ml, w]).paddingInner(0.12);
    const y = d3.scaleLinear().domain([0, d3.max(bins, (b) => b.recs.length)]).nice().range([h - mb, 8]);
    const svg = d3.select(node).append('svg').attr('viewBox', `0 0 ${w} ${h}`).attr('role', 'img').attr('aria-label', 'Album length distribution');
    svg.append('g').attr('class', 'grid').selectAll('line').data(y.ticks(3)).join('line').attr('x1', ml).attr('x2', w).attr('y1', y).attr('y2', y);
    svg.append('g').selectAll('text').data(y.ticks(3)).join('text').attr('x', ml - 6).attr('y', y).attr('dy', '0.35em').attr('text-anchor', 'end').text((d) => d);
    svg.append('g').attr('class', 'axis').attr('transform', `translate(0,${h - mb})`).call(d3.axisBottom(x).tickValues(bins.map((b) => b.lo).filter((v) => v % 20 === 0)).tickFormat((v) => `${v} min`).tickSizeOuter(0));
    const g = svg.append('g').selectAll('g').data(bins).join('g');
    g.append('rect').attr('x', (b) => x(b.lo)).attr('width', x.bandwidth()).attr('height', h - mb).attr('fill', 'transparent');
    g.append('path').attr('d', (b) => (b.recs.length ? vbarPath(x(b.lo), y(b.recs.length), x.bandwidth(), h - mb - y(b.recs.length)) : '')).attr('fill', ACCENT);
    g.on('mousemove', (e, b) => showTip(e, `<b>${b.lo}–${b.lo + binW} min</b><span>${plural(b.recs.length, 'record')}${b.recs.length ? ': ' + b.recs.slice(0, 5).map((r) => esc(r.album)).join(', ') : ''}</span>`)).on('mouseleave', hideTip);
    tableView(node, ['Minutes', 'Records'], bins.filter((b) => b.recs.length).map((b) => [`${b.lo}–${b.lo + binW}`, b.recs.length]));
  })();

  // cover colour wheel
  (() => {
    const node = $('colors');
    const recs = uniq.filter((x) => x.colors);
    if (!recs.length) { node.innerHTML = '<p class="note">No colours yet.</p>'; return; }
    const size = 760, cx = size / 2, cy = size / 2, R0 = 70, R1 = size / 2 - 30;
    const pos = recs.map((r) => {
      const c = r.colors;
      const grey = c.saturation < 0.1;
      const ang = ((c.hue - 90) * Math.PI) / 180;
      const rad = grey ? R0 * 0.6 * hash(r.id) : R0 + (R1 - R0) * Math.min(1, Math.max(0, c.lightness * 1.25 - 0.05));
      const a2 = grey ? hash(r.id + 'a') * Math.PI * 2 : ang;
      return { r, x: cx + Math.cos(a2) * rad, y: cy + Math.sin(a2) * rad };
    });
    // relax overlaps a little
    const sim = d3.forceSimulation(pos).force('x', d3.forceX((d) => d.x).strength(0.3)).force('y', d3.forceY((d) => d.y).strength(0.3)).force('c', d3.forceCollide(15)).stop();
    for (let i = 0; i < 120; i++) sim.tick();
    const svg = d3.select(node).append('svg').attr('viewBox', `0 0 ${size} ${size}`).style('max-width', '760px').style('margin', '0 auto').attr('role', 'img').attr('aria-label', 'Covers arranged by colour');
    const ring = svg.append('g');
    d3.range(0, 360, 6).forEach((hdeg) => {
      const a0 = ((hdeg - 90) * Math.PI) / 180, a1 = ((hdeg + 6 - 90) * Math.PI) / 180;
      ring.append('path').attr('d', d3.arc()({ innerRadius: R1 + 12, outerRadius: R1 + 18, startAngle: a0 + Math.PI / 2, endAngle: a1 + Math.PI / 2 })).attr('transform', `translate(${cx},${cy})`).attr('fill', `hsl(${hdeg} 60% 55%)`);
    });
    svg.append('g').selectAll('image').data(pos).join('image')
      .attr('href', (d) => artURL(d.r.small || d.r.thumb || d.r.art)).attr('x', (d) => d.x - 14).attr('y', (d) => d.y - 14).attr('width', 28).attr('height', 28)
      .style('cursor', 'pointer')
      .on('mousemove', (e, d) => showTip(e, `${coverImg(d.r, { size: 'sm', lazy: false })}<b>${esc(d.r.album)}</b><span>${esc(d.r.artist)}</span>`))
      .on('mouseleave', hideTip).on('click', (e, d) => app.go(`#/record/${d.r.id}`));
    node.insertAdjacentHTML('beforeend', `<p class="note" style="text-align:center"><a class="more" href="#/records?sort=color">See every cover sorted by colour</a></p>`);
  })();

  // hidden gems
  (() => {
    const node = $('obscure');
    const recs = withFans.slice().sort((a, b) => a.fans - b.fans).slice(0, 8);
    node.innerHTML = recs.length ? `<div class="sim">${recs.map((r) => `<a class="sim-item" href="#/record/${r.id}">${coverImg(r, { size: 'sm' })}<div><b>${esc(r.album)}</b><span>${esc(r.artist)}</span><em>${r.fans.toLocaleString()} fans on Deezer</em></div></a>`).join('')}</div>` : '<p class="note">No popularity data yet.</p>';
  })();

  return () => tip.remove();

  // ---------------------------------------------------------------- helpers
  function insight() {
    if (!years.length) return `${R.length} records by ${m.artists.length} artists.`;
    const dec = decadeCounts[0];
    const parts = [`${R.length} records by ${m.artists.length} artists, mostly ${famCounts[0].f.name.toLowerCase()}${famCounts[1] ? ` with a lot of ${famCounts[1].f.name.toLowerCase()}` : ''}.`];
    parts.push(`The ${dec[0]}s are the sweet spot, with ${Math.round((dec[1] / years.length) * 100)}% of the records.`);
    if (obscure && popular) parts.push(`It runs from ${esc(popular.artist)} (${popular.fans.toLocaleString()} fans) to ${esc(obscure.artist)} (${obscure.fans.toLocaleString()}).`);
    return parts.join(' ');
  }
}

function tile(k, v, s) { return `<div class="tile"><div class="k">${k}</div><div class="v">${v}</div><div class="s">${s}</div></div>`; }
function panel(id, title, sub, cls = '') { return `<section class="panel ${cls}"><h2>${title}</h2>${sub ? `<p class="sub">${sub}</p>` : ''}<div class="chart" data-chart="${id}"></div></section>`; }
function tableView(node, head, rows) {
  node.insertAdjacentHTML('beforeend', `<details class="table-view"><summary>Show as a table</summary><table><thead><tr>${head.map((x) => `<th>${esc(x)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></details>`);
}
function fmtDate(iso) { return new Date(iso + 'T12:00').toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }); }
function truncate(s, n) { return s.length > n ? s.slice(0, n - 1) + '…' : s; }
function hash(s) { let h = 2166136261; for (const ch of s) h = Math.imul(h ^ ch.charCodeAt(0), 16777619); return ((h >>> 0) % 1000) / 1000; }
// Bars with a 4px rounded data end, square at the baseline
function barPath(x, y, w, h) { const r = Math.min(4, w / 2, h / 2); return `M${x},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h - r}Q${x + w},${y + h} ${x + w - r},${y + h}H${x}Z`; }
function vbarPath(x, y, w, h) { const r = Math.min(4, w / 2, h); return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`; }
