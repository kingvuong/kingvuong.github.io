// The "On Discogs" part of a record's page (only with Discogs connected):
// which pressing you own, whether it's in your Discogs collection, and what
// copies sell for right now. Prices are fetched live each time (Discogs' terms
// don't allow keeping them).
import { esc, icon, toast } from '../ui.js';
import { marketStats, inCollection, addToCollection, ATTRIBUTION } from '../discogs.js';
import { pushOp, hasToken } from '../github.js';
import { pickPressing } from '../pressing.js';

const money = (p) => (p?.value != null ? new Intl.NumberFormat(undefined, { style: 'currency', currency: p.currency || 'USD' }).format(p.value) : null);

export async function fill(box, app, rec) {
  const id = /^\d+$/.test(rec.row.Discogs || '') ? rec.row.Discogs : null;
  const editable = hasToken();
  const pickBtn = (label) => (editable ? `<button class="btn small" data-dg-pick>${icon('library-big', 15)}${label}</button>` : '');
  if (!id) {
    box.innerHTML = `<p class="sub">Which pressing is yours? Pick it to link this record to Discogs.</p><div class="dg-rd-actions">${pickBtn('Pick the pressing')}</div>`;
  } else {
    box.innerHTML = `<div class="dg-rd-grid">
        <div><span class="note">Your pressing</span><b>${esc([rec.row.Label, rec.row['Catalog#']].filter(Boolean).join(' · ') || `Release ${id}`)}</b>
          <a class="more" href="https://www.discogs.com/release/${id}" target="_blank" rel="noopener">See it on Discogs${icon('arrow-up-right', 13)}</a></div>
        <div data-coll><span class="note">Your Discogs collection</span><span class="spin" aria-hidden="true"></span></div>
        <div data-market><span class="note">For sale now</span><span class="spin" aria-hidden="true"></span></div>
      </div>
      <div class="dg-rd-actions">${pickBtn('Change pressing')}</div>`;
    inCollection(id).then((yes) => {
      const c = box.querySelector('[data-coll]');
      if (!c) return;
      c.innerHTML = `<span class="note">Your Discogs collection</span>${yes ? `<b class="ok">${icon('check', 14)} In it</b>` : `<button class="btn small" data-dg-add>${icon('plus', 14)}Add it</button>`}`;
    }).catch((e) => { const c = box.querySelector('[data-coll]'); if (c) c.innerHTML = `<span class="note">Your Discogs collection</span><span class="warn">${esc(e.message)}</span>`; });
    marketStats(id).then((m) => {
      const c = box.querySelector('[data-market]');
      if (!c) return;
      c.innerHTML = `<span class="note">For sale now</span>${m.num_for_sale
        ? `<b>${m.num_for_sale} from ${esc(money(m.lowest_price) || '?')}</b><a class="more" href="https://www.discogs.com/sell/release/${id}" target="_blank" rel="noopener">Marketplace${icon('arrow-up-right', 13)}</a>`
        : '<b>None listed</b>'}`;
    }).catch(() => { const c = box.querySelector('[data-market]'); if (c) c.remove(); });
  }
  box.insertAdjacentHTML('beforeend', `<p class="note dg-attr">${ATTRIBUTION}</p>`);

  box.addEventListener('click', async (e) => {
    if (e.target.closest('[data-dg-add]')) {
      const b = e.target.closest('[data-dg-add]');
      b.disabled = true;
      try { await addToCollection(id); b.outerHTML = `<b class="ok">${icon('check', 14)} Added</b>`; } catch (err) { b.disabled = false; toast(err.message, 6000); }
    } else if (e.target.closest('[data-dg-pick]')) {
      const x = await pickPressing({ query: `${rec.artist} ${rec.album}`, mark: { release: id, catno: rec.row['Catalog#'] } });
      if (!x) return;
      // A different pressing: its details replace the old ones (your barcode stays if the release has none).
      const row = {};
      for (const [k, v] of Object.entries(x.details)) if (v && v !== (rec.row[k] || '') && !(k === 'Barcode' && rec.row.Barcode)) row[k] = v;
      if (!Object.keys(row).length) return toast('That pressing is already linked.');
      try { pushOp({ t: 'edit', key: rec.key, copy: rec.copy, row }); toast(`Linked ${rec.album} to that pressing.`); } catch (err) { toast(err.message, 6000); }
    }
  });
}
