import './setup.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseCSV, toCSV, buildModel } from '../assets/js/data.js';
import { applyOps, describeOps } from '../assets/js/github.js';
import { checks } from '../assets/js/views/tidy.js';

const csv = readFileSync('_data/collection.csv', 'utf8');
const site = JSON.parse(readFileSync('data/site.json', 'utf8'));
const row = (Artist, Album, Location = '1') => ({ Artist, Album, Location });
const order = (rows, loc = '1') => rows.filter((r) => r.Location === loc).map((r) => r.Album).join('');
const shelf = [row('Air', 'a'), row('Beck', 'b'), row('Can', 'c'), row('Zao', 'z', '2')];

test('the real spreadsheet survives a round trip', () => {
  const p = parseCSV(csv);
  assert.ok(p.rows.length > 200);
  assert.deepEqual(parseCSV(toCSV(p.head, p.rows)).rows, p.rows);
});
test('every record gets its own id', () => {
  const p = parseCSV(csv);
  const m = buildModel(p.rows, site, p.head);
  assert.equal(new Set(m.records.map((r) => r.id)).size, p.rows.length);
});
test('quotes, commas and line breaks in names', () => {
  const rows = [{ Artist: 'A "B", C', Album: 'x\ny' }];
  assert.deepEqual(parseCSV(toCSV(['Artist', 'Album'], rows)).rows, rows);
});
test('moving files a record by artist name', () => {
  assert.equal(order(applyOps(shelf, [{ t: 'move', key: 'Zao — z', copy: 1, to: '1' }])), 'abcz');
});
test('moving to an exact spot', () => {
  const mv = (place) => order(applyOps(shelf, [{ t: 'move', key: 'Can — c', copy: 1, to: '1', place }]));
  assert.equal(mv('first'), 'cab');
  assert.equal(mv({ key: 'Air — a', copy: 1 }), 'acb');
  assert.equal(mv({ key: 'Gone — g', copy: 1 }), 'abc'); // the neighbour has left: by name instead
});
test('adding to an empty cubby, first', () => {
  assert.equal(order(applyOps(shelf, [{ t: 'move', key: 'Can — c', copy: 1, to: '8', place: 'first' }]), '8'), 'c');
});
test('moving both copies of the same record', () => {
  const two = [row('Air', 'a'), row('Air', 'a'), row('Beck', 'b')];
  const out = applyOps(two, [{ t: 'move', key: 'Air — a', copy: 2, to: '3' }, { t: 'move', key: 'Air — a', copy: 1, to: '3' }]);
  assert.equal(order(out, '3'), 'aa');
});
test('an edit to a record that is gone changes nothing', () => {
  assert.deepEqual(applyOps(shelf, [{ t: 'edit', key: 'No — one', copy: 1, row: { Album: 'q' } }]), shelf);
});
test('commit messages say what happened', () => {
  assert.match(describeOps([{ t: 'move', key: 'Air — a', to: '1', place: 'first', within: true }]), /within cubby 1/);
  assert.match(describeOps([{ t: 'move', key: 'Air — a', to: '2' }]), /to cubby 2/);
});
test('tidy up finds the gaps', () => {
  const m = buildModel([{ ...row('Air', 'a'), Art: '' }, row('Air', 'A!')], {});
  const c = Object.fromEntries(checks(m).map((x) => [x.id, x.recs.length]));
  assert.equal(c.cover, 2); assert.equal(c.double, 2); assert.equal(c.place, 0);
});
