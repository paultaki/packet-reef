import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatRate } from '../public/format.js';

// formatRate takes BYTES per second and displays BITS per second, so every
// expectation below is the input times eight.

test('shows raw bits below the kilobit boundary', () => {
  assert.equal(formatRate(0), '0 b/s');
  assert.equal(formatRate(1), '8 b/s');
  assert.equal(formatRate(124), '992 b/s'); // 999 b/s is the last value in this band
});

test('switches to kilobits at 1000 bits, with a decimal only under 10 kb', () => {
  assert.equal(formatRate(125), '1.0 kb/s'); // exactly 1000 b/s
  assert.equal(formatRate(1000), '8.0 kb/s');
  assert.equal(formatRate(2000), '16 kb/s'); // past 10 kb/s the decimal is noise
});

test('switches to megabits at 1000 kb and gigabits at 1000 Mb', () => {
  assert.equal(formatRate(125_000), '1.0 Mb/s');
  assert.equal(formatRate(1_500_000), '12.0 Mb/s');
  assert.equal(formatRate(125_000_000), '1.00 Gb/s');
  assert.equal(formatRate(1_250_000_000), '10.00 Gb/s');
});
