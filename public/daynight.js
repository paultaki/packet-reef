// Day/night cycle: the reef's mood follows the viewer's real local clock.
// Four looks — dawn 5-8, day 8-18, dusk 18-21, night 21-5 — crossfade over
// the 20 minutes following each boundary (not centered on it) so the
// transition is a single lerp from the outgoing look toward the incoming
// one, no lookahead required. An override (day/night, cycled by the 🌓
// button, plus dawn/dusk for the sanctioned window.__reef debug surface)
// snaps straight to that look instead — it's a demo/QA convenience, not
// meant to animate.

import * as THREE from 'three';

const CROSSFADE_HOURS = 20 / 60;

// day = the look this scene shipped with, captured verbatim from ocean.js/
// water.js so the cycle is a strict superset of the old fixed scene, not a
// reinterpretation of it.
const PALETTES = {
  day: {
    fogColor: 0x07344c, fogDensity: 0.018,
    deep: 0x041d2c, shallow: 0x177390,
    sunColor: 0xcfeaff, sunIntensity: 1.15,
    hemiIntensity: 0.95, shaftOpacityMul: 1,
    sandTint: 0x4d6c70,
    waterBright: 0xbdf3ff, waterBase: 0x1d7fa3,
    nightGlow: 0,
  },
  dusk: {
    fogColor: 0x0a2438, fogDensity: 0.018,
    deep: 0x041d2c, shallow: 0xb0682f,
    sunColor: 0xffd9b0, sunIntensity: 0.7,
    hemiIntensity: 0.95, shaftOpacityMul: 0.6,
    sandTint: 0x5c4a3a,
    waterBright: 0xffe3c2, waterBase: 0x5a3a2a,
    nightGlow: 0,
  },
  night: {
    fogColor: 0x030d18, fogDensity: 0.018,
    deep: 0x010a12, shallow: 0x0a2a3d,
    sunColor: 0x9fb8d8, sunIntensity: 0.15,
    hemiIntensity: 0.4, shaftOpacityMul: 0.3,
    sandTint: 0x16232a,
    waterBright: 0x6fa8d0, waterBase: 0x0a1f30,
    nightGlow: 1,
  },
  // Dusk mirrored cooler/pink rather than re-derived — dawn and dusk are
  // the same "low sun, long shadows" look, just recolored.
  dawn: {
    fogColor: 0x0a2438, fogDensity: 0.018,
    deep: 0x041d2c, shallow: 0xd98fae,
    sunColor: 0xffb8c8, sunIntensity: 0.7,
    hemiIntensity: 0.95, shaftOpacityMul: 0.6,
    sandTint: 0x5a4650,
    waterBright: 0xffd7e6, waterBase: 0x4a2f42,
    nightGlow: 0,
  },
};

// Ordered so BOUNDARIES[i].from === the period ending at BOUNDARIES[i-1
// (mod length)].to — i.e. walking the array in order walks the day.
const BOUNDARIES = [
  { hour: 5, from: 'night', to: 'dawn' },
  { hour: 8, from: 'dawn', to: 'day' },
  { hour: 18, from: 'day', to: 'dusk' },
  { hour: 21, from: 'dusk', to: 'night' },
];

function basePeriod(hour) {
  if (hour >= 5 && hour < 8) return 'dawn';
  if (hour >= 8 && hour < 18) return 'day';
  if (hour >= 18 && hour < 21) return 'dusk';
  return 'night';
}

const lerpColor = (a, b, t) => new THREE.Color(a).lerp(new THREE.Color(b), t).getHex();
const lerpNum = (a, b, t) => a + (b - a) * t;

function lerpPalette(a, b, t) {
  const out = {};
  for (const key of Object.keys(a)) {
    out[key] = key.endsWith('Color') || key === 'deep' || key === 'shallow' || key.startsWith('sand') || key.startsWith('water')
      ? lerpColor(a[key], b[key], t)
      : lerpNum(a[key], b[key], t);
  }
  return out;
}

// Clock-driven palette for an arbitrary local hour (fractional, 0-24) —
// exported standalone so it's testable without a THREE scene.
export function paletteForHour(hour) {
  for (const b of BOUNDARIES) {
    const sinceBoundary = ((hour - b.hour) % 24 + 24) % 24;
    if (sinceBoundary < CROSSFADE_HOURS) {
      return lerpPalette(PALETTES[b.from], PALETTES[b.to], sinceBoundary / CROSSFADE_HOURS);
    }
  }
  return PALETTES[basePeriod(hour)];
}

export function createDayNight({ ocean, water, setNightGlow }) {
  let override = null; // null = auto (clock-driven); else one of PALETTES' keys

  function apply(palette) {
    ocean.setPalette(palette);
    water.setPalette({ bright: palette.waterBright, base: palette.waterBase });
    setNightGlow(palette.nightGlow);
  }

  function update(nowMs) {
    if (override) { apply(PALETTES[override]); return; }
    const d = new Date(nowMs);
    const hour = d.getHours() + d.getMinutes() / 60 + d.getSeconds() / 3600;
    apply(paletteForHour(hour));
  }

  function setOverride(next) {
    override = next && PALETTES[next] ? next : null;
  }

  function mode() {
    return override;
  }

  return { update, setOverride, mode };
}
