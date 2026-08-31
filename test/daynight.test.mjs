import { test } from 'node:test';
import assert from 'node:assert/strict';
import { paletteForHour, PALETTES } from '../public/daynight.js';

// Fix round 1: daynight.js previously imported 'three', which only resolves
// via the browser import map — untestable under node:test. This file's mere
// existence (and a clean run) proves that's fixed; the assertions below
// cover the actual boundary/crossfade/wrap math.

function channels(hex) {
  return [(hex >> 16) & 0xff, (hex >> 8) & 0xff, hex & 0xff];
}

test('each hour band returns its own base palette outside any crossfade window', () => {
  assert.deepEqual(paletteForHour(6.5), PALETTES.dawn); // dawn 5-8
  assert.deepEqual(paletteForHour(13), PALETTES.day); // day 8-18
  assert.deepEqual(paletteForHour(19.5), PALETTES.dusk); // dusk 18-21
  assert.deepEqual(paletteForHour(23), PALETTES.night); // night 21-24
  assert.deepEqual(paletteForHour(2), PALETTES.night); // night 0-5
});

test('crossfade 10 minutes after a boundary is a genuine midpoint', () => {
  const got = paletteForHour(18 + 10 / 60); // day -> dusk boundary at 18
  const expectedSun = (PALETTES.day.sunIntensity + PALETTES.dusk.sunIntensity) / 2;
  assert.ok(Math.abs(got.sunIntensity - expectedSun) < 1e-9, 'numeric field halfway');

  const [ar, ag, ab] = channels(PALETTES.day.shallow);
  const [br, bg, bb] = channels(PALETTES.dusk.shallow);
  const [gr, gg, gb] = channels(got.shallow);
  // Rounding on each channel can land the result at most half a step off
  // true center.
  assert.ok(Math.abs(gr - (ar + br) / 2) <= 1, 'red channel halfway');
  assert.ok(Math.abs(gg - (ag + bg) / 2) <= 1, 'green channel halfway');
  assert.ok(Math.abs(gb - (ab + bb) / 2) <= 1, 'blue channel halfway');
});

test('boundary instant matches the outgoing palette exactly (t=0)', () => {
  assert.deepEqual(paletteForHour(18), PALETTES.day); // day -> dusk starts here
  assert.deepEqual(paletteForHour(21), PALETTES.dusk); // dusk -> night starts here
  assert.deepEqual(paletteForHour(5), PALETTES.night); // night -> dawn starts here
  assert.deepEqual(paletteForHour(8), PALETTES.dawn); // dawn -> day starts here
});

test('21:00 and 05:00 boundaries interpolate correctly across the midnight wrap', () => {
  // 21:00 -> dusk fading into night; still readable a moment before/after.
  const justBefore21 = paletteForHour(20.99);
  assert.deepEqual(justBefore21, PALETTES.dusk, 'crossfade has not started yet');
  const justAfter21 = paletteForHour(21 + 1 / 60);
  assert.notDeepEqual(justAfter21, PALETTES.dusk, 'crossfade has begun');

  // 05:00 -> night fading into dawn, on the far side of midnight from 21:00.
  const justBefore5 = paletteForHour(4.99);
  assert.deepEqual(justBefore5, PALETTES.night, 'crossfade has not started yet');
  const justAfter5 = paletteForHour(5 + 1 / 60);
  assert.notDeepEqual(justAfter5, PALETTES.night, 'crossfade has begun');

  // A time deep in the night period on either side of midnight resolves to
  // the same palette without special-casing the wrap.
  assert.deepEqual(paletteForHour(0.5), PALETTES.night);
  assert.deepEqual(paletteForHour(23.5), PALETTES.night);
});

test('nightGlow ramps 0 -> 1 across the dusk -> night crossfade', () => {
  const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} ~= ${expected}`);
  close(paletteForHour(21).nightGlow, 0);
  close(paletteForHour(21 + 10 / 60).nightGlow, 0.5);
  close(paletteForHour(21 + 20 / 60).nightGlow, 1);
  close(paletteForHour(22).nightGlow, 1);
});
