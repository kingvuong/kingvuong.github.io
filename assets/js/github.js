// Saving edits back to the repository through the GitHub API.
//
// Edits are kept as a list of small operations (add, move, edit, delete) in this
// browser until they are saved: automatically a moment after each change when
// auto-save is on (the default once a token is connected), or when you press Save. Saving reads the latest spreadsheet from GitHub,
// replays the operations on it, and commits the spreadsheet plus any new cover
// images in one commit. Replaying (rather than overwriting) means a save never
// undoes a change made somewhere else in the meantime.

const LS_TOKEN = 'rc.githubToken';
const LS_OPS = 'rc.pendingOps';
const LS_AUTO = 'rc.autoSave';
const PRESSING_COLS = ['Barcode', 'Label', 'Catalog#', 'Format', 'Country', 'Pressed', 'Discogs', 'MusicBrainz'];
const QUEUE = 'data/cover-queue.json';
export const REPO = { owner: 'kingvuong', repo: 'kingvuong.github.io', branch: 'main', csv: '_data/collection.csv' };

const listeners = new Set();
export const onOpsChange = (fn) => (listeners.add(fn), () => listeners.delete(fn));
const emit = () => listeners.forEach((fn) => fn(pendingOps()));

export const getToken = () => localStorage.getItem(LS_TOKEN) || '';
export const hasToken = () => !!getToken();
export function setToken(t) { t ? localStorage.setItem(LS_TOKEN, t.trim()) : localStorage.removeItem(LS_TOKEN); }

export function pendingOps() {
  try { return JSON.parse(localStorage.getItem(LS_OPS) || '[]'); } catch { return []; }
}
function setOps(ops) { localStorage.setItem(LS_OPS, JSON.stringify(ops)); emit(); }
export function pushOp(op) { pushOps([op]); }
/** Several changes at once (one reload, one save). */
export function pushOps(list) {
  if (!list.length) return;
  try { setOps([...pendingOps(), ...list.map((op) => ({ ...op, at: Date.now() }))]); }
  catch (e) { throw new Error('This browser ran out of room for unsaved changes. Save what you have first.'); }
}
export const autoSaveOn = () => localStorage.getItem(LS_AUTO) !== 'off';
export function setAutoSave(on) { localStorage.setItem(LS_AUTO, on ? 'on' : 'off'); emit(); }
export function undoOp() { const ops = pendingOps(); ops.pop(); setOps(ops); }
export function clearOps() { setOps([]); }

// ------------------------------------------------------------------ replay
const sortName = (s = '') => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/^the\s+/, '');

function findRow(rows, key, copy = 1) {
  let n = 0;
  for (let i = 0; i < rows.length; i++) {
    if (`${rows[i].Artist} — ${rows[i].Album}` === key && ++n === copy) return i;
  }
  return -1;
}

/**
 * Put a row on the shelf. at: 'first' (far left), { key, copy } (just right of
 * that record), or nothing (next to its alphabetical neighbours in the cubby).
 */
function insertShelved(rows, row, at) {
  if (at === 'first') {
    const i = rows.findIndex((r) => r.Location === row.Location);
    rows.splice(i < 0 ? rows.length : i, 0, row);
    return;
  }
  if (at?.key) {
    const i = findRow(rows, at.key, at.copy);
    if (i >= 0 && rows[i].Location === row.Location) { rows.splice(i + 1, 0, row); return; }
  }
  insertByName(rows, row);
}
function insertByName(rows, row) {
  const same = rows.map((r, i) => [r, i]).filter(([r]) => r.Location === row.Location);
  if (!same.length) { rows.push(row); return; }
  let at = same[0][1];
  let placed = false;
  for (const [r, i] of same) {
    if (sortName(r.Artist) <= sortName(row.Artist)) { at = i + 1; placed = true; }
  }
  if (!placed) at = same[0][1];
  rows.splice(at, 0, row);
}

export function applyOps(rows, ops) {
  rows = rows.map((r) => ({ ...r }));
  for (const op of ops) {
    // A cover the browser couldn't copy (coverUrl) is fetched by the "Fill in album info" workflow.
    const preview = op.image ? { _preview: `data:image/jpeg;base64,${op.image}` } : op.coverUrl ? { _preview: op.coverUrl } : {};
    if (op.t === 'add') insertShelved(rows, { ...op.row, ...preview });
    else {
      const i = findRow(rows, op.key, op.copy);
      if (i < 0) continue;
      if (op.t === 'delete') rows.splice(i, 1);
      else if (op.t === 'move') {
        const [row] = rows.splice(i, 1);
        row.Location = op.to;
        insertShelved(rows, row, op.place);
      } else if (op.t === 'edit') {
        const row = { ...rows[i], ...op.row, ...preview };
        if (row.Location !== rows[i].Location) { rows.splice(i, 1); insertShelved(rows, row); }
        else rows[i] = row;
      }
    }
  }
  return rows;
}

// ------------------------------------------------------------------ API
export async function api(path, opts = {}) {
  const res = await fetch(`https://api.github.com/repos/${REPO.owner}/${REPO.repo}${path}`, {
    ...opts,
    headers: {
      Authorization: `Bearer ${getToken()}`,
      Accept: opts.accept || 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      ...(opts.body ? { 'Content-Type': 'application/json' } : {}),
    },
  });
  if (!res.ok) {
    let msg = `${res.status}`;
    try { msg = (await res.json()).message || msg; } catch {}
    const err = new Error(res.status === 401 ? 'GitHub did not accept the token. Check it in Edit settings.' :
      res.status === 403 || res.status === 404 ? `GitHub refused (${msg}). The token needs "Contents: Read and write" on ${REPO.repo}.` : msg);
    err.status = res.status;
    throw err;
  }
  return opts.accept === 'application/vnd.github.raw' ? res.text() : res.json();
}

export async function checkToken() {
  const repo = await api('');
  if (!repo.permissions?.push) throw new Error('This token can read the repository but not write to it.');
  return repo;
}

export const readCSVFromGitHub = () =>
  api(`/contents/${encodeURI(REPO.csv)}?ref=${REPO.branch}&t=${Date.now()}`, { accept: 'application/vnd.github.raw' });

const b64 = (str) => btoa(unescape(encodeURIComponent(str)));

export async function saveOps(parseCSV, toCSV, onStep = () => {}) {
  const ops = pendingOps();
  if (!ops.length) return null;
  for (let attempt = 0; attempt < 3; attempt++) {
    onStep('Reading the latest spreadsheet');
    const ref = await api(`/git/ref/heads/${REPO.branch}`);
    const base = await api(`/git/commits/${ref.object.sha}`);
    const csv = await api(`/contents/${encodeURI(REPO.csv)}?ref=${ref.object.sha}`, { accept: 'application/vnd.github.raw' });
    const parsed = parseCSV(csv);
    const rows = applyOps(parsed.rows, ops);
    // New columns (pressing details) join the header at the end.
    const head = [...parsed.head];
    for (const r of rows) for (const k of Object.keys(r)) if (!k.startsWith('_') && !head.includes(k)) head.push(k);
    const text = toCSV(head, rows);

    const tree = [{ path: REPO.csv, mode: '100644', type: 'blob', content: text }];
    const images = ops.filter((o) => o.image && o.row?.Art);
    for (const [i, op] of images.entries()) {
      onStep(`Uploading cover ${i + 1} of ${images.length}`);
      const blob = await api('/git/blobs', { method: 'POST', body: JSON.stringify({ content: op.image, encoding: 'base64' }) });
      tree.push({ path: op.row.Art.replace(/^\//, ''), mode: '100644', type: 'blob', sha: blob.sha });
    }
    // Covers this browser wasn't allowed to copy: the workflow downloads them.
    const remote = ops.filter((o) => o.coverUrl && !o.image && o.row?.Art);
    if (remote.length) {
      let queue = {};
      try { queue = JSON.parse(await api(`/contents/${QUEUE}?ref=${ref.object.sha}`, { accept: 'application/vnd.github.raw' })); } catch { /* none yet */ }
      for (const o of remote) queue[o.row.Art] = o.coverUrl;
      tree.push({ path: QUEUE, mode: '100644', type: 'blob', content: JSON.stringify(queue, null, 2) + '\n' });
    }
    onStep('Committing');
    const newTree = await api('/git/trees', { method: 'POST', body: JSON.stringify({ base_tree: base.tree.sha, tree }) });
    const message = describeOps(ops);
    const commit = await api('/git/commits', {
      method: 'POST',
      body: JSON.stringify({ message, tree: newTree.sha, parents: [ref.object.sha] }),
    });
    try {
      await api(`/git/refs/heads/${REPO.branch}`, { method: 'PATCH', body: JSON.stringify({ sha: commit.sha }) });
    } catch (e) {
      if (e.status === 422 && attempt < 2) continue; // someone pushed in between; replay on the new head
      throw e;
    }
    // Only drop what was saved: changes made while saving stay queued.
    setOps(pendingOps().slice(ops.length));
    return { commit, csv: text, saved: ops.length };
  }
}

export function describeOps(ops) {
  const lines = ops.map((o) =>
    o.t === 'add' ? `Add ${o.row.Artist} — ${o.row.Album} (cubby ${o.row.Location})`
      : o.t === 'move' ? `Move ${o.key} ${o.place && o.within ? 'within' : 'to'} cubby ${o.to}`
      : o.t === 'delete' ? `Remove ${o.key}`
      : o.t === 'edit' && Object.keys(o.row || {}).every((k) => PRESSING_COLS.includes(k)) ? `Add pressing details to ${o.key}`
      : `Edit ${o.key}`);
  const title = ops.length === 1 ? lines[0] : `Update collection (${ops.length} changes)`;
  return ops.length === 1 ? `${title}\n\nEdited from the site.` : `${title}\n\n${lines.map((l) => `- ${l}`).join('\n')}\n\nEdited from the site.`;
}
