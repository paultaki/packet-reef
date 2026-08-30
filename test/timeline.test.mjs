import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTimeline } from '../public/timeline.js';

test('ring buffer keeps the last N snapshots in order', () => {
  const tl = createTimeline({ capacity: 3 });
  for (let i = 1; i <= 5; i++) tl.push({ n: i });
  assert.equal(tl.length, 3);
  assert.deepEqual([tl.at(0).n, tl.at(2).n], [3, 5]);
});

test('at() clamps out-of-range indices', () => {
  const tl = createTimeline({ capacity: 3 });
  tl.push({ n: 1 });
  assert.equal(tl.at(-5).n, 1);
  assert.equal(tl.at(99).n, 1);
});

test('length grows up to capacity as snapshots are pushed', () => {
  const tl = createTimeline({ capacity: 5 });
  assert.equal(tl.length, 0);
  tl.push({ n: 1 });
  assert.equal(tl.length, 1);
  tl.push({ n: 2 });
  assert.equal(tl.length, 2);
});

test('at() returns undefined when nothing has been pushed', () => {
  const tl = createTimeline({ capacity: 3 });
  assert.equal(tl.at(0), undefined);
});

test('is dependency-free and importable by node:test with no THREE/DOM globals', () => {
  const tl = createTimeline({ capacity: 3 });
  assert.equal(typeof tl.push, 'function');
  assert.equal(typeof tl.at, 'function');
  assert.equal(typeof tl.length, 'number');
});
