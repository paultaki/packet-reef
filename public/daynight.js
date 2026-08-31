// Day/night cycle: the reef's mood follows the viewer's real local clock.
// Four looks — dawn 5-8, day 8-18, dusk 18-21, night 21-5 — crossfade over
// the 20 minutes following each boundary (not centered on it) so the
// transition is a single lerp from the outgoing look toward the incoming
// one, no lookahead required. An override (day/night, cycled by the 🌓
// button, plus dawn/dusk for the sanctioned window.__reef debug surface)
// snaps straight to that look instead — it's a demo/QA convenience, not
// meant to animate.
//
// No THREE import — mirrors timeline.js's precedent (no DOM/THREE globals)
// so the palette math is directly importable by node:test, not just
// exercised through the browser.

const CROSSFADE_HOURS = 20 / 60;

// day = the look this scene shipped with, captured verbatim from ocean.js/
// water.js so the cycle is a strict superset of the old fixed scene, not a
// reinterpretation of it.
export const PALETTES = {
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
    // Fix round 1 (visual QA), three takes: 0xb0682f read as a literal
    // orange sky — "sunset on Mars." The actual mechanism: the backdrop
    // sphere is unfogged (its material sets fog:false) and, given this
    // scene's camera framing, samples close to h=1 (pure `shallow`) across
    // most of the visible dome — so whatever `shallow` is, it fills the
    // upper frame near-uniformly, with a hard seam where scene.fog takes
    // over lower down. Two hue-only desaturation passes (0x8a5a3a, then
    // 0x7a5a52 — raising blue's share of red from 23% to 67%) both still
    // read as a flat, bright, opaque "wall" — the problem was luminance
    // contrast against `deep`'s near-black (0x041d2c, ~6% luma), not hue.
    // Take 3 drops shallow's luma into the ~25% range (close enough to
    // `deep` that the seam stops reading as a hard sky/water line) and
    // flips the channel order to R > B > G (dusty plum-brown rather than
    // R > G > B "sunset orange") — re-reviewed as a genuine fix (moody
    // twilight blend, no more wall), with a note that it undershoots on
    // warmth. Take 4 nudges red up slightly (+8) at the same luma and
    // channel ordering to restore a little glow without reopening the
    // brightness/contrast problem take 3 fixed. `deep` itself stays
    // untouched — oceanic, as required.
    deep: 0x041d2c, shallow: 0x523a3e,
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
    // Same fix as dusk's take 3/4 above, for the same mechanism: the
    // backdrop sphere is unfogged and samples near h=1 (pure `shallow`)
    // across most of the visible dome, so a bright shallow fills the upper
    // frame as a flat "wall" with a hard seam against `deep`'s near-black.
    // 0xd98fae was ~62% luma — even brighter than the orange dusk that
    // problem was first found on. Take 1 dropped it to dusk's ~24%, which
    // killed the wall but read as moody midnight rather than dawn (visual
    // QA in-browser: the rendered sky band sampled near-black indigo, since
    // ACES tone mapping darkens it further). Take 2 keeps the rose-plum
    // channel order (R > B > G) and lands at ~34% — dark enough that the
    // seam against `deep` still doesn't read as a sky/water line, bright
    // enough to read as first light.
    deep: 0x041d2c, shallow: 0x7a4a5e,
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

// Plain per-channel hex RGB lerp — callers (ocean.js/water.js) already take
// hex ints via THREE.Color#set, so there's no THREE.Color needed on this
// side of the boundary either.
function lerpColor(a, b, t) {
  const r = Math.round(((a >> 16) & 0xff) + (((b >> 16) & 0xff) - ((a >> 16) & 0xff)) * t);
  const g = Math.round(((a >> 8) & 0xff) + (((b >> 8) & 0xff) - ((a >> 8) & 0xff)) * t);
  const bl = Math.round((a & 0xff) + ((b & 0xff) - (a & 0xff)) * t);
  return (r << 16) | (g << 8) | bl;
}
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
// exported standalone (and THREE-free per the file header) so it's directly
// testable by node:test.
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
