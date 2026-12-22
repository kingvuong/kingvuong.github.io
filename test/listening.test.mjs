import './setup.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildModel } from '../assets/js/data.js';
import * as D from '../assets/js/diary.js';
import { splitSides, guessSides, sidesFromDiscogs, trackAt } from '../assets/js/sides.js';
import { summarise, stylusHours } from '../assets/js/views/listening.js';
import { elapsed, pauseSpin, resumeSpin, cueSpin } from '../assets/js/spinning.js';

const tr = (...mins) => mins.map((m, i) => ({ t: `t${i + 1}`, ms: m * 60000 }));

test('merging two devices keeps everything, newest wins, and order is irrelevant', () => {
  const a = { ...D.emptyDiary(), plays: { p1: { k: 'A', at: 1, u: 1 }, p2: { gone: true, u: 9 } } };
  const b = { ...D.emptyDiary(), plays: { p2: { k: 'B', at: 2, u: 2 }, p3: { k: 'C', at: 3, u: 3 } }, favs: { A: { u: 1 } } };
  const ab = D.merge(a, b);
  assert.equal(D.serialise(ab), D.serialise(D.merge(b, a)));
  assert.equal(D.serialise(ab), D.serialise(D.merge(ab, b)));
  assert.deepEqual(Object.keys(ab.plays).sort(), ['p1', 'p2', 'p3']);
  assert.equal(ab.plays.p2.gone, true); // a deleted play stays deleted
});
test('junk in storage becomes an empty diary', () => {
  assert.deepEqual(D.normalise(null), D.emptyDiary());
  assert.deepEqual(D.normalise({ plays: { x: 'nope' } }), D.emptyDiary());
});
test('plays, favourites and a rename', () => {
  localStorage.clear();
  const id = D.logPlay('Air — a', 1000);
  D.logPlay('Air — a', 2000);
  D.setFav('Air — a', true);
  assert.deepEqual(D.playCounts().get('Air — a'), { n: 2, last: 2000 });
  D.renameKey('Air — a', 'Air — b');
  assert.equal(D.playCounts().get('Air — b').n, 2);
  assert.equal(D.isFav('Air — a'), false); assert.equal(D.isFav('Air — b'), true);
  D.removePlay(id);
  assert.equal(D.plays().length, 1);
});
test('the wishlist ignores spelling differences', () => {
  D.addWant({ artist: 'The Cure', album: 'Wish' });
  assert.ok(D.isWanted('cure', 'WISH!'));
  D.removeWant(D.wantId('Cure', 'wish'));
  assert.equal(D.wants().length, 0);
});
test('sides are split in order and evenly', () => {
  const s = splitSides(tr(5, 5, 5, 5, 10, 10), 2).sides;
  assert.deepEqual(s.map((x) => x.tracks.length), [4, 2]);
  assert.deepEqual(splitSides(tr(3), 2).sides.map((x) => x.name), ['A']);
});
test('how many sides', () => {
  assert.equal(guessSides(tr(20, 20)), 2);
  assert.equal(guessSides(tr(40, 40)), 4);
  assert.equal(guessSides(tr(20), { format: '2×Vinyl (Deep Red)' }), 4);
  assert.equal(guessSides(tr(4, 4), { seven: true }), 2);
});
test('sides from Discogs', () => {
  const s = sidesFromDiscogs([{ position: '', type_: 'heading', title: 'x' }, { position: 'A1', title: 't1', duration: '3:30' }, { position: 'A2', title: 'T2', duration: '' }, { position: 'B', title: 'z', duration: '1:00:00' }], tr(1, 2));
  assert.deepEqual(s.sides.map((x) => [x.name, x.sec]), [['A', 330], ['B', 3600]]);
  assert.equal(sidesFromDiscogs([{ position: '1', title: 'cd' }]), null);
});
test('which track the needle is on', () => {
  const [side] = splitSides(tr(1, 2), 1).sides;
  assert.equal(trackAt(side, 0), 0); assert.equal(trackAt(side, 61), 1); assert.equal(trackAt(side, 999), 1);
});
test('the side timer across a pause', () => {
  let s = cueSpin({}, 1, 30, 100000);
  assert.equal(elapsed(s, 110000), 40);
  s = pauseSpin(s, 110000);
  assert.equal(elapsed(s, 500000), 40);
  s = resumeSpin(s, 500000);
  assert.equal(elapsed(s, 501000), 41);
});
test('the recap and the stylus', () => {
  const m = buildModel([{ Artist: 'Air', Album: 'a', Location: '1' }]);
  m.records[0].durationSec = 3600;
  const day = (d) => new Date(2026, 2, d, 20).getTime();
  const list = [{ k: 'Air — a', at: day(9) }, { k: 'Air — a', at: day(8) }, { k: 'Gone — x', at: day(7) }, { k: 'Air — a', at: day(1) }];
  const s = summarise(list, m);
  assert.equal(s.plays, 4); assert.equal(s.sec, 3 * 3600); assert.equal(s.streak, 3); assert.equal(s.records[0].n, 3);
  assert.equal(stylusHours({ since: day(8), before: 10 }, list, m), 12);
});
