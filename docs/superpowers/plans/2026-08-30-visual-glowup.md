# Packet Reef Visual Glow-Up Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Take the reef to "most amazing UI/UX" quality — upgraded visuals (god rays, caustics, creature realism), instant traffic legibility (the YouTube whale is unmissable), delight features (service accessories, guided dive, day/night, photo card, spatial audio, pause/rewind) — and make the repo distribution-ready (vendored Three.js, LICENSE, npx bin, CI). Hero GIF and demo mode are explicitly deferred until after this plan ships.

**Architecture:** All rendering work stays in the existing module layout (`public/*.js`, one responsibility each). New capability lands as new small modules (`accessories.js`, `daynight.js`, `tour.js`, `capture.js`, `timeline.js`) wired through `app.js`, mirroring how `cinema.js` was added. Server (`server.mjs`, `lib/`) is untouched except packaging. Graphics changes are verified by browser screenshot review (subagent), logic changes by `node --test`.

**Tech Stack:** Vanilla ES modules, Three.js r180 (vendored in this plan), node:test, zero npm runtime deps.

## Global Constraints

- Zero npm runtime dependencies; Three.js is vendored into `public/vendor/`, never fetched from a CDN after Task 1.
- 60 fps target on Apple Silicon at DPR 1.5; every new visual layer must be sheddable by the FPS watchdog in `effects.js` (levels: 0 full, 1 no bloom, 2 DPR 1 — new expensive layers join level 1).
- `prefers-reduced-motion` continues to damp all motion via the existing `motion` multiplier; new animations must respect it.
- All dynamic text (process names, services) rendered via `textContent`, never innerHTML.
- HUD copy stays lowercase-casual ("ocean is quiet"), matching existing voice. No jargon on user surfaces.
- Existing controls keep working: orbit, hover chip, click-to-inspect, legend spotlight/solo, `H` photo mode, `C` cinema, Esc.
- `npm test` green at every commit. Graphics tasks that have no testable logic still must not break existing tests.
- Commit after every task with a conventional-commits message.

## Phase ordering

1. **Phase 0 — Baseline + vendoring** (Tasks 1–2): commit pending work, vendor Three.js + font so all later dev is offline/pinned.
2. **Phase 1 — Visual overhaul** (Tasks 3–6): caustics, god rays, creature realism, water/atmosphere.
3. **Phase 2 — Legibility** (Tasks 7–9): star-of-the-show treatment, hover/selection highlight, pause + rewind.
4. **Phase 3 — Delight** (Tasks 10–14): service accessories (Spotify headphones), guided first dive, day/night, photo card, spatial audio.
5. **Phase 4 — Packaging** (Tasks 15–16): LICENSE + bin + npx + CI + push.

---

### Task 1: Baseline commit + vendor Three.js and the font

**Files:**
- Create: `public/vendor/three.module.js` (from three@0.180.0 build)
- Create: `public/vendor/addons/` (only the addons actually imported: `controls/OrbitControls.js`, `postprocessing/EffectComposer.js`, `RenderPass.js`, `UnrealBloomPass.js`, `OutputPass.js`, plus their internal transitive imports — `Pass.js`, `ShaderPass.js`, `MaskPass.js`, `shaders/CopyShader.js`, `shaders/LuminosityHighPassShader.js`)
- Create: `public/fonts/space-grotesk-500.woff2`, `public/fonts/space-grotesk-700.woff2`
- Modify: `public/index.html` (importmap → `/vendor/`, font `<link>`s → `@font-face` in styles.css)
- Modify: `public/styles.css` (add `@font-face` rules at top)
- Modify: `server.mjs:26-36` (add `'.woff2': 'font/woff2'` to MIME)

**Interfaces:**
- Produces: importmap entries `"three": "/vendor/three.module.js"` and `"three/addons/": "/vendor/addons/"` — every later task's imports keep working unchanged.

- [ ] **Step 1: Commit the pending README change** — `git add README.md && git commit -m "docs: pufferfish ping courier section"`.
- [ ] **Step 2: Download three 0.180.0** — `npm pack three@0.180.0` in a scratch dir; copy `build/three.module.js` to `public/vendor/three.module.js`; copy the addons listed above preserving relative paths under `public/vendor/addons/` (addons import `'three'` via the importmap so they work as-is; check each copied file for further relative imports and copy those too until none are missing).
- [ ] **Step 3: Download the font** — fetch the two Space Grotesk woff2 files from Google Fonts (request the css2 URL with a woff2-capable UA, download the two latin subset files), save under `public/fonts/`.
- [ ] **Step 4: Rewire index.html** — importmap `"three": "/vendor/three.module.js"`, `"three/addons/": "/vendor/addons/"`; delete the two `<link rel="preconnect">` and the fonts.googleapis `<link>`.
- [ ] **Step 5: Add @font-face to styles.css** (top of file):

```css
@font-face {
  font-family: 'Space Grotesk';
  src: url('/fonts/space-grotesk-500.woff2') format('woff2');
  font-weight: 500; font-display: swap;
}
@font-face {
  font-family: 'Space Grotesk';
  src: url('/fonts/space-grotesk-700.woff2') format('woff2');
  font-weight: 700; font-display: swap;
}
```

- [ ] **Step 6: Verify offline** — `npm start`, load the page, DevTools network tab shows zero requests leaving localhost; scene renders, bloom works (confirms addons resolved).
- [ ] **Step 7: Run `npm test`** — expect 26 pass.
- [ ] **Step 8: Commit** — `feat: vendor three.js r180 + self-hosted font — fully offline, zero CDN`.

### Task 2: FPS watchdog gains a shed hook for new layers

**Files:**
- Modify: `public/effects.js`

**Interfaces:**
- Produces: `createPipeline(...)` return gains `onLevel(fn)` — registers a callback fired with the new level (0/1/2) whenever the watchdog degrades. Later tasks (caustics, god rays, day/night) register to shed their expensive bits at level ≥ 1.

- [ ] **Step 1: Add the hook** — in `createPipeline`, keep `const levelListeners = []`; in `degrade()` after `onDegrade?.(level)` add `for (const fn of levelListeners) fn(level);`. Return `onLevel(fn) { levelListeners.push(fn); }`.
- [ ] **Step 2: Verify** — temporary `pipeline.onLevel(console.log)` in app.js, throttle CPU in DevTools to force degrade, see callback fire; remove the temp line.
- [ ] **Step 3: Commit** — `feat: pipeline level hook so new visual layers can shed under load`.

### Task 3: Shader caustics — animated, on floor AND creatures

Replace the two static scrolling canvas layers with one animated procedural caustics shader on the floor, and project a subtle moving caustic light onto creature bodies so they look genuinely underwater.

**Files:**
- Modify: `public/ocean.js` (floor material, remove causticLayers)
- Modify: `public/species.js` (extend `addRim` shader injection with caustic term)
- Modify: `public/app.js` (pass time uniform through)

**Interfaces:**
- Consumes: `pipeline.onLevel` from Task 2.
- Produces: `buildOcean(scene)` return gains `setCausticsEnabled(bool)`; `species.js` exports `setCreatureTime(t)` called each frame from `app.js` (updates a shared uniform object `{ value: 0 }` referenced by every creature material).

- [ ] **Step 1: Floor caustics shader** — replace the floor's `MeshStandardMaterial` + 2 additive layers in `ocean.js` with a `ShaderMaterial` computing 2-octave animated Voronoi-style caustics (classic `pow(voronoiEdge, k)` brightening) over the sand color, fog-aware (`fog: true`, include fog chunks). Starting fragment core:

```glsl
// vWorld from vertex shader; uTime uniform
vec2 p = vWorld.xz * 0.14;
float c = 0.0;
for (int i = 0; i < 2; i++) {
  float s = i == 0 ? 1.0 : 1.9;
  vec2 q = p * s + vec2(uTime * 0.05 * s, uTime * 0.033 * s);
  vec2 cell = fract(q) - 0.5;         // cheap pseudo-voronoi via layered sin
  float v = sin(q.x * 6.2831 + sin(q.y * 4.0 + uTime * 0.7))
          * sin(q.y * 6.2831 + sin(q.x * 3.0 - uTime * 0.5));
  c += pow(max(0.0, v), 3.0) * (i == 0 ? 0.7 : 0.45);
}
vec3 col = sand + vec3(0.55, 0.78, 0.85) * c * uIntensity;
```

  Tune constants live; keep total brightness near current look but with visible watery motion. `uIntensity` default 0.5; `setCausticsEnabled(false)` sets it 0.
- [ ] **Step 2: Creature caustics** — in `species.js` `addRim`, add a second injected term after the fresnel: sample the same cheap 2-sin caustic function with world position (add `varying vec3 vCausticWorld` written in a small vertex injection at `#include <worldpos_vertex>`), modulated by upward-facing normals only (`max(normal.y, 0.0)`), scaled ~0.18 so it reads as light dancing on backs, not disco. Shared uniform `TIME = { value: 0 }` module-level; export `setCreatureTime(t)` setting it. Call from `app.js` frame loop.
- [ ] **Step 3: Shed under load** — `pipeline.onLevel((lv) => { ocean.setCausticsEnabled(lv < 1); })` in app.js (creature term is 4 ALU ops — keep it at all levels).
- [ ] **Step 4: Screenshot verify** — floor shows moving watery light, creatures' backs shimmer subtly; compare before/after screenshots; fps stays 60.
- [ ] **Step 5: `npm test` + commit** — `feat: animated shader caustics on floor and creature backs`.

### Task 4: Volumetric-feel god rays

Upgrade the 7 static additive planes to a proper light-shaft system: more shafts, soft shader falloff (bright at top, dissolving at bottom, feathered edges), slow rotation drift, camera-facing billboarding, occasional bright "sun flicker" synced with the water surface.

**Files:**
- Modify: `public/ocean.js` (shafts section + update)

**Interfaces:**
- Consumes: `pipeline.onLevel`.
- Produces: shafts internal to ocean.js; `setShaftQuality(level)` internal, driven by same `setCausticsEnabled` wiring — expose one combined `setQuality(lv)` from `buildOcean` replacing `setCausticsEnabled` (`lv < 1` = full).

- [ ] **Step 1: Shaft ShaderMaterial** — plane geometry per shaft as now (10 shafts), but material becomes shared ShaderMaterial: vertical gradient `smoothstep(1.0, 0.15, vUv.y)` × horizontal feather `smoothstep(0.0, 0.35, vUv.x) * smoothstep(1.0, 0.65, vUv.x)` × per-shaft `uOpacity` × global `uFlicker`. Additive, depthWrite false, fog false.
- [ ] **Step 2: Motion** — each shaft keeps `base` rotation sway (existing) plus very slow x-drift (`sin(t * 0.05 + ph) * 1.5`); `uFlicker` global = `0.75 + 0.25 * sin(t * 0.23) * sin(t * 0.61)` so the whole ceiling breathes together like passing clouds.
- [ ] **Step 3: Quality shed** — at level ≥ 1, hide every other shaft and halve opacity (cheap: `shaft.visible = i % 2 === 0`).
- [ ] **Step 4: Screenshot verify** — rays read as volumetric light from the surface, no hard plane edges visible from any orbit angle (test three camera angles).
- [ ] **Step 5: `npm test` + commit** — `feat: soft volumetric god rays with global light breathing`.

### Task 5: Creature realism pass

Keep the low-poly art direction but remove the "primitive assembly" tells: smooth shading on bodies, two-tone gradients, articulated tails, better whale shark, propulsion-matched motion.

**Files:**
- Modify: `public/species.js` (builders + materials)
- Modify: `public/fish.js` (animate() styles)

**Interfaces:**
- Produces: same `buildCreature(cls)` contract (Group facing +X, `userData.anim`); new anim style fields documented inline. No consumer changes.

- [ ] **Step 1: Materials** — drop `flatShading` to `false` for organic bodies (keep flat for rocks/coral); raise sphere/capsule segment counts in the geo cache (sphere 9,7 → 16,12; capsule 3,8 → 6,12) — still tiny geometry, shared/cached once. Add a subtle vertical two-tone via `onBeforeCompile` color mix: `color = mix(bellyColor, color, smoothstep(-0.4, 0.3, vObjY))` (belly = color lerped 45% toward 0xdfeef5); wire `vObjY` varying from object-space y. Fish get counter-shading (dark top, light belly) like real ones.
- [ ] **Step 2: Tail articulation** — `wiggle` style becomes body-led: tail rotates as now, but add head-to-tail phase lag by also rotating the body group `rotation.y` ±0.06 in antiphase, and tail amplitude scales with current speed (`0.35 + 0.4 * speedNorm`) so fast fish visibly beat harder. Pass the creature's current `rateBoost` into `animate()` (already computed in `update`; move `animate(dt, t)` call after rateBoost calc and pass it).
- [ ] **Step 3: Whale shark upgrade** — bigger silhouette read: widen the head with one more capsule segment, mouth slit (thin dark box at the front), gill slits (3 thin boxes each side), tail with vertical fluke (two cones), spots texture resolution 128 → 256 with size-varied spots. Keep under ~20 meshes.
- [ ] **Step 4: Banking** — all free swimmers roll into turns: in `update()`, track `yawRate = (this.yaw - prevYaw) / dt` and set `g.rotation.x = clamp(-yawRate * 0.35, -0.5, 0.5)` lerped (fish bank like aircraft; sells the motion instantly).
- [ ] **Step 5: Jellyfish glow** — dome material gets fresnel-driven opacity (edge-on more visible), pulse brightens `emissiveIntensity` in sync with the contraction.
- [ ] **Step 6: Screenshot verify per species** — spawn each species (use real traffic + `window.__reef`), zoom close in photo mode, before/after screenshots; verify smooth shading, counter-shading, banking, no z-fighting.
- [ ] **Step 7: `npm test` + commit** — `feat: creature realism — smooth counter-shaded bodies, banked turns, articulated tails, whale shark detail`.

### Task 5b: Generated textures where they beat procedural (Higgsfield)

Use generated imagery only where a real texture clearly outperforms procedural: seamless sand for the floor (feeds the Task 3 caustics shader's base color as a map), rock surface detail, optional kelp blade alpha texture. Follow the `video-stack` skill for generation + file locations (drafts in `~/Development/.media/`, then copy final into `public/textures/`). Keep each texture ≤ 512×512, compressed; total added payload budget ≤ 400 KB. If a generated texture doesn't visibly improve the scene at normal orbit distance, drop it — no texture for texture's sake. Screenshot before/after; commit `feat: sand/rock textures` only if kept.

### Task 6: Water column atmosphere

**Files:**
- Modify: `public/water.js` (surface detail)
- Modify: `public/ocean.js` (depth particles, fog tune)

- [ ] **Step 1: Surface waves octave** — add a third high-frequency wave octave and a subtle chromatic edge on the Snell's window rim (`mix` toward 0x9fffe0 in a 4-unit band at the window edge).
- [ ] **Step 2: Near-camera particulate** — add a 60-point `pointsCloud` of large (size 0.5, opacity 0.08) blurry motes that follow the camera (`points.position.copy(camera.position)` each frame, offsets in a 20-unit shell) — instant depth cue when orbiting.
- [ ] **Step 3: Fog tune** — verify the deeper look still hides the floor seam at all orbit distances (min 12 → max 60); adjust FogExp2 density ±10% only if a seam shows.
- [ ] **Step 4: Screenshot verify + commit** — `feat: water atmosphere — richer surface, near-camera motes`.

### Task 7: Star of the show — the heavy flow is unmissable

When someone starts a YouTube video, the promotion to whale shark must be an *event*: an entrance moment, a persistent spotlight treatment, and top-talker linkage so "largest = most noticeable" is always true.

**Files:**
- Modify: `public/fish.js` (whale entrance + presence)
- Modify: `public/fx.js` (spotlight cone + entrance burst)
- Modify: `public/hud.js` (top-talker row ↔ creature linkage)
- Modify: `public/app.js` (wiring)

**Interfaces:**
- Consumes: existing `audio.whale()` cue (already fires on promotion in app.js).
- Produces: `fx.spotlight(group)` — attaches a soft volumetric cone + floor pool of light that tracks one group; `fx.clearSpotlight()`. `hud.onTopHover(fn)` — callback with `procName|null` when a top-talker row is hovered.

- [ ] **Step 1: Entrance moment** — in `Creature.updateFromFlow`, when cls transitions to `bigflow` (the Reef swap path creates a new Creature — detect in constructor via `flow.cls === 'bigflow'`): spawn with `fx.emitBubbles(pos, 20, { spread: 2.2, rise: 2.0, sizeMul: 1.8 })`, a triple ripple, and scale-in over ~1.2 s (already lerped; boost by starting targetScale immediately).
- [ ] **Step 2: Whale spotlight** — `fx.spotlight(group)`: additive cone (ConeGeometry, apex at y=14, following the whale x/z with 0.8 lerp lag, opacity 0.10) + a soft radial-gradient sprite on the floor beneath. In app.js: spotlight the single flow with the highest `inBps + outBps` **if** it's a bigflow; clear when none. One spotlight max — it's a title, not a decoration.
- [ ] **Step 3: Name tag glow-up** — whale tag sprite gains the service favicon-free treatment: larger type (40px), service in the species color, subtle pill backdrop (rounded rect on the canvas, `rgba(4, 24, 38, 0.55)`) — readable from any distance.
- [ ] **Step 4: Top-talker ↔ tank linkage** — hovering a "top talkers" row spotlights (existing `setSpotlight` ghosting) every creature whose `flow.proc` matches, and the matched creatures get a brief ripple; leaving restores. Requires `hud.onTopHover` events wired in app.js to iterate `reef.creatures`.
- [ ] **Step 5: Verify with real traffic** — start a YouTube video; within ~10 s the whale enters with bubbles + cone light + readable tag; pause the video; whale demotes gracefully. Screenshot the moment.
- [ ] **Step 6: `npm test` + commit** — `feat: heavy-transfer star treatment — entrance burst, tracking spotlight, top-talker hover linkage`.

### Task 8: Hover + selection legibility

**Files:**
- Modify: `public/interact.js`
- Modify: `public/species.js` (per-creature emissive boost helper)
- Modify: `public/styles.css` (chip polish)

**Interfaces:**
- Produces: `setHighlight(creature|null)` in interact.js internal — hovered/selected creature gets a brightness lift + the rest of its info at a glance.

- [ ] **Step 1: Hover lift** — because materials are shared per species, highlight per-creature by scaling: hovered creature gets `group.scale` +8% (lerped, on top of scl) and a one-time soft ripple. Store `this.hoverK` on creature, applied in `update()` like `puffK`.
- [ ] **Step 2: Richer hover chip** — chip shows two lines: creature+species color dot, second line `proc → remote` with live rate (`formatRate`), via chip innerText building (textContent with `\n` + `white-space: pre-line`). Rates update while hovering (refreshHover already re-runs every 90 ms — also refresh chip text when `!pointerDirty` but hovered).
- [ ] **Step 3: Selection tether** — while inspecting, draw a thin line (THREE.Line, additive, species color, opacity 0.35) from the creature to a point just under the inspector card's world-projected anchor... **Simpler, ship this instead:** selected creature keeps a persistent gentle ripple every 2 s + slight scale lift, so you never lose which fish the card describes.
- [ ] **Step 4: Verify** — hover several species: chip readable, lift visible, no jitter; select and orbit: selected fish stays obvious. Screenshot.
- [ ] **Step 5: `npm test` + commit** — `feat: hover lift + live-rate chip + persistent selection cue`.

### Task 9: Pause + 2-minute rewind (the "wait, what was that?" button)

Space pauses the reef; the tide chart becomes a scrubber over the last 120 snapshots. No server changes — client keeps the ring buffer.

**Files:**
- Create: `public/timeline.js`
- Modify: `public/app.js` (buffer + pause wiring)
- Modify: `public/hud.js` (tide canvas pointer events, playhead)
- Modify: `public/index.html` (pause hint in footer)
- Test: `test/timeline.test.mjs`

**Interfaces:**
- Produces: `createTimeline({ capacity: 120 })` → `{ push(snap), at(i), length, live }`. `app.js`: spacebar toggles `paused`; while paused, SSE samples still `push()` (buffer stays live) but the reef stops applying them; scrubbing calls `reef.applySnapshot(timeline.at(i))` + `hud.update(...)` with creature motion frozen (`reef.motion = 0` while paused at a scrub position, resumed on play).
- Consumes: existing `reef.applySnapshot` idempotency (creatures keyed by flow id — replaying an older snapshot revives/despawns correctly via the existing lifecycle).

- [ ] **Step 1: Write failing tests** — `test/timeline.test.mjs`:

```js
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
```

  (`timeline.js` must be dependency-free so node:test can import it — no THREE/DOM.)
- [ ] **Step 2: Run tests, verify fail** — `npm test` → new file fails (module not found).
- [ ] **Step 3: Implement `timeline.js`** — plain ring buffer (array + head index), `push`, `at(i)` clamped, `length`, `live` getter (true when playhead at end).
- [ ] **Step 4: Run tests, verify pass.**
- [ ] **Step 5: Wire pause** — app.js: `let paused = false; let scrubIndex = null;` Space toggles (ignore when typing in inputs — none exist, but guard `e.target === document.body`). While paused: skip `reef.applySnapshot`/`hud.update` in the SSE handler (still `timeline.push`), set `reef.motion = 0.05` (fish hold nearly still), status chip shows `· paused` (hud.setPerf-style flag). On resume: apply latest snapshot, restore motion.
- [ ] **Step 6: Scrubber** — hud.js: pointerdown/move on the tide canvas maps x → index, calls `hud.onScrub?.(i)`; app.js applies `timeline.at(i)` to reef+hud and auto-pauses. Playhead: vertical 1px line drawn in `drawTide` at the scrub position; a `live` badge dot returns when scrubbed to the end. Footer hint: `<kbd>space</kbd> pause · drag the tide to rewind`.
- [ ] **Step 7: Verify live** — play traffic, pause, drag tide back: population visibly rewinds (whale un-promotes, dead fish return); release at right edge resumes live. Screenshot.
- [ ] **Step 8: `npm test` + commit** — `feat: pause + tide-chart scrubbing over the last 2 minutes`.

### Task 9b: Plain-language names everywhere

Raw process names are jargon ("com.apple.WebKit.Networking", "mDNSResponder"). Every user surface shows a friendly name; the technical name stays available in the inspector's remote/detail line. (House rule: no jargon on user surfaces.)

**Files:**
- Create: `lib/friendly.mjs`
- Modify: `lib/services.mjs` (apply during enrichment), `public/hud.js` (status copy), `README.md` (nothing — README voice is fine)
- Test: `test/friendly.test.mjs`

**Interfaces:**
- Produces: `friendlyName(proc)` → plain-English name. Server enrichment sets `flow.procRaw = proc` and `flow.proc = friendlyName(proc)` so every existing surface (chip, inspector, top talkers, whale tag) gets plain names with zero frontend changes; inspector's `app` row shows friendly name with `title={procRaw}` tooltip — wire `procRaw` through `enrichSnapshot`.

- [ ] **Step 1: Write failing tests** — `test/friendly.test.mjs`:

```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { friendlyName } from '../lib/friendly.mjs';

test('maps known helpers to plain names', () => {
  assert.equal(friendlyName('com.apple.WebKit.Networking'), 'Safari');
  assert.equal(friendlyName('mDNSResponder'), 'Apple device discovery');
  assert.equal(friendlyName('com.docker.backend'), 'Docker');
  assert.equal(friendlyName('Spotify Helper'), 'Spotify');
});

test('passes unknown names through unchanged', () => {
  assert.equal(friendlyName('mysteryd'), 'mysteryd');
});

test('strips noisy suffixes as a fallback', () => {
  assert.equal(friendlyName('Slack Helper (Renderer)'), 'Slack');
});
```

- [ ] **Step 2: Run tests, verify fail.**
- [ ] **Step 3: Implement** — ordered rule list: exact/regex map for the well-known set (Safari/WebKit helpers, Chrome/Chromium helpers, mDNSResponder, apsd → 'Apple push notifications', nsurlsessiond → 'Apple system downloads', trustd/cloudd → 'iCloud', Claude/claude → 'Claude Code', 'Media Sharing'/AppleTV patterns → 'Apple TV', node/bun/python → keep but title-case? NO — keep dev tools as-is), then generic cleanup fallback: strip ` Helper`, ` Helper (Renderer)`, ` (GPU)`, `.app` remnants; else pass through. Keep the table honest — only names verifiably better in plain English.
- [ ] **Step 4: Wire through `enrichSnapshot`** in `lib/services.mjs`; keep `procRaw`. Update `hud.js` status text: `live · nettop` → `live` (eco flag unchanged); update inspector `app` dd tooltip to `procRaw` in interact.js `renderCard`.
- [ ] **Step 5: `npm test` (all suites) + verify in browser** — top talkers reads "Safari · Spotify · Claude Code", not helper soup.
- [ ] **Step 6: Commit** — `feat: plain-language app names on every surface`.

### Task 10: Service accessories — the Spotify headphones

Recognizable services dress their creature. Small, funny, legible; max one accessory + one particle emitter per creature.

**Files:**
- Create: `public/accessories.js`
- Modify: `public/fish.js` (attach/detach on service identification)
- Modify: `public/fx.js` (glyph sprite particles: ♪ etc.)

**Interfaces:**
- Consumes: `flow.service` (already set by `lib/services.mjs` enrichment: 'Spotify', 'YouTube', 'Netflix', 'Twitch', 'GitHub', 'Tailscale', …), `m()`-style primitives via its own local helpers.
- Produces: `accessoryFor(service)` → `{ build(group, scale), glyph?: '♪', glyphColor?: css }` or null. `fx.emitGlyph(pos, char, cssColor)` — floating character sprite that rises and fades (pooled, 24 sprites, canvas-per-char cached).

**Accessory set (keep it to exactly these five — the joke dies if every fish wears a costume):**
| Service match | Accessory | Particles |
|---|---|---|
| Spotify / Apple Music / SoundCloud | headphone band: torus arc over the head + 2 spheres | ♪ notes rising, every ~2.5 s |
| YouTube / Netflix / Twitch / Disney+ | tiny retro 3D glasses (2 boxes: 1 red, 1 cyan lens + bridge) | none (whale treatment already owns video) |
| GitHub | tiny gray octocat-ish beanie (dome + pompom sphere) | none |
| Zoom / Meet / Teams / FaceTime | headset: half-torus + mic stalk (cyl + sphere tip) | none |
| Steam / PlayStation / Xbox / Epic | game-controller bowtie under the chin (rounded box + 2 sphere buttons) | none |

- [ ] **Step 1: Build `accessories.js`** — export `accessoryFor(service)` doing case-insensitive substring match against the table; each `build(group, headX, scaleRef)` adds 2–4 small meshes positioned relative to the group's head (+X end), sized ~0.25 of body, own tiny material (not species-cached — accessories shouldn't ghost with spotlight; use `MeshStandardMaterial` matte). Return the array of meshes for disposal.
- [ ] **Step 2: `fx.emitGlyph`** — pool of 24 `THREE.Sprite`s; canvas cache keyed by char+color (64×64, 44px char, glow shadow); emitted glyph rises 1.5 u over 2 s, fades, slight x sway. Reuse the ripple update loop pattern.
- [ ] **Step 3: Wire into fish.js** — in `updateFromFlow`, when `flow.service` first becomes truthy and `accessoryFor` matches and no accessory attached yet: attach; store `this.accessory = { meshes, glyph, glyphColor }`. In `update()`, if `this.accessory?.glyph`, every 2.5 s (accumulator like wakeAcc) `fx.emitGlyph` at `head position + 0.4 y`. In `dispose`, dispose accessory materials/geometries (`ownGeo` marking not needed — accessories always own their geometry; mark and dispose all accessory meshes).
- [ ] **Step 4: Verify with real traffic** — play Spotify: tang/jelly wearing headphones with rising notes within ~5 s of service identification. Open GitHub, join a Meet: check each accessory reads at normal zoom. Screenshot each.
- [ ] **Step 5: `npm test` + commit** — `feat: service accessories — the Spotify fish wears headphones`.

### Task 11: Guided first dive

20-second one-time onboarding that names the visitor's own traffic, reusing cinema.js camera-drive machinery.

**Files:**
- Create: `public/tour.js`
- Modify: `public/app.js` (first-visit trigger + skip)
- Modify: `public/styles.css` (caption card variant)

**Interfaces:**
- Consumes: `createCinema`-style camera driving — extract/reuse: cinema.js exposes its `flyTo`/caption internals? **Decision: tour.js gets its own tiny glide** (lerp camera toward a target pose + lookAt, 3 shots max) rather than refactoring cinema.js; they already coexist via `cinema.isDriving()`-style gating — tour sets the same guard through a shared `cameraBusy` flag owned by app.js: `tour.isDriving() || cinema.isDriving()` gates `controls.update()`.
- Produces: `createTour({ camera, controls, reef, onDone })` → `{ start(), skip(), isDriving() }`. localStorage key `packet-reef-toured` = '1' after completion/skip.

**Script (3 shots, each ~6 s, all from live population — pick targets at start, skip a shot if no candidate):**
1. Widest populated view: "every creature here is a real connection your Mac has open right now" (caption card, bottom center).
2. Glide to the busiest creature (`max inBps+outBps`, not listener): "this ⟨species⟩ is ⟨proc⟩ talking to ⟨service ?? remote⟩ — watch it swim ⟨right = downloading / left = uploading⟩".
3. Glide to a coral (if any): "coral is a server on your Mac, listening on port ⟨port⟩" — else to the legend: caption "the legend filters the water — hover it".
Then: "drag to explore · click any creature to identify it" and hand back the camera.

- [ ] **Step 1: Build tour.js** — camera glide: store start pose, ease `smoothstep` over shot duration toward target position/lookAt (target = creature position + offset `(4, 1.5, 6)` scaled by creature scale); captions via a dedicated `#tour-caption` div (styles: same glass card as HUD, bottom center, fade in/out). Any pointerdown/keydown → `skip()` (fade caption, glide back over 1 s, mark toured).
- [ ] **Step 2: Wire first-visit** — app.js: after the **second** SSE sample (population exists), if `!localStorage.getItem('packet-reef-toured')` and cinema idle: `tour.start()`. Gate the 90 s cinema idle-start while tour is driving.
- [ ] **Step 3: Template captions safely** — all dynamic text via textContent-composed spans; species name colored with `def.css`.
- [ ] **Step 4: Verify** — clear localStorage, reload: tour runs, names real traffic, hands back camera; reload again: no tour. Esc/click skips cleanly mid-glide. Screenshot shot 2.
- [ ] **Step 5: `npm test` + commit** — `feat: guided first dive — 20 s tour that names your own traffic`.

### Task 12: Day/night cycle

Real local clock drives four looks (dawn/day/dusk/night); night goes bioluminescent.

**Files:**
- Create: `public/daynight.js`
- Modify: `public/ocean.js` (expose tunables), `public/water.js` (tint uniforms), `public/app.js` (wiring), `public/index.html` (moon toggle 🌓 in status chip)

**Interfaces:**
- Consumes: `buildOcean` return — extend with `setPalette({ fogColor, deep, shallow, sunIntensity, hemiIntensity, shaftOpacityMul })`; `water` return gains `setPalette({ bright, base })`; species emissive boost via existing shared-material registry: `species.js` exports `setNightGlow(k)` (0–1) multiplying `emissiveIntensity` of registered materials (store base intensity alongside base opacity in SPECIES_MATS entries).
- Produces: `createDayNight({ ocean, water, setNightGlow })` → `{ update(nowMs), setOverride(mode|null), mode() }`. Palettes keyed by local hour: dawn 5–8, day 8–18, dusk 18–21, night 21–5; smooth 20-min crossfades (lerp palettes by fractional position).

- [ ] **Step 1: Refactor tunables** — ocean.js: hoist fog color/density, light intensities, shaft base opacity into a `palette` object mutated by `setPalette` (lights are live THREE objects — just set `.intensity`/`.color`); water.js: uniforms already exist (`uBright`, `uBase`) — add setter.
- [ ] **Step 2: Palettes** — day = current look verbatim. dusk = fog 0x0a2438, shallow 0xb0682f-tinted sky gradient top, sun 0.7 warm 0xffd9b0. night = fog 0x030d18, deep 0x010a12, sun 0.15 cool, hemi 0.4, shafts ×0.3 (moonlight), `setNightGlow(1)` → creatures' emissive ×2.2 (bioluminescence: tetras/jellies become lanterns). dawn = mirror of dusk with cooler pink 0xffb8c8.
- [ ] **Step 3: Wire + toggle** — app.js updates daynight every 30 s with `Date.now()`; 🌓 button cycles override (auto → day → night → auto) for people demoing at noon, title tooltip "day/night follows your clock".
- [ ] **Step 4: Verify all four** — use override to screenshot day/dusk/night/dawn; night must remain legible (HUD unchanged, creatures glow). Check reduced-motion unaffected.
- [ ] **Step 5: `npm test` + commit** — `feat: day/night cycle on the local clock — bioluminescent nights`.

### Task 13: Photo share card

**Files:**
- Create: `public/capture.js`
- Modify: `public/index.html` (📷 button in status chip), `public/app.js` (wiring)

**Interfaces:**
- Consumes: `pipeline` render + `renderer.domElement`; `lastSnapshot` totals; `formatRate` from hud.js.
- Produces: `capturePhoto({ renderer, pipeline, snapshot })` → triggers PNG download `packet-reef-YYYYMMDD-HHMMSS.png`.

- [ ] **Step 1: Implement capture** — render one frame (`pipeline.render(0)` — composer draws to the default framebuffer with `preserveDrawingBuffer` false, so: call `pipeline.render(0)` then immediately `renderer.domElement.toBlob` in the same task; verify this works with EffectComposer — if blank, re-render with a temporary `preserveDrawingBuffer` workaround: draw the canvas into a 2D canvas via `drawImage` immediately after a composer render in the same rAF). Composite in 2D: the frame + bottom caption strip (56px, `rgba(4, 24, 38, 0.82)`): left "Packet Reef" wordmark text, right `⟨n⟩ connections · ▼⟨rate⟩ ▲⟨rate⟩ · ⟨local date/time⟩` in Space Grotesk.
- [ ] **Step 2: Button + shortcut** — 📷 in status chip, and `P` key; flash a white overlay 120 ms (shutter) + play `audio.ping()`.
- [ ] **Step 3: Verify** — capture in day and night modes; PNG opens with correct caption; HUD elements are NOT in the PNG (it's the WebGL canvas only — that's the point: clean shot even with HUD up).
- [ ] **Step 4: `npm test` + commit** — `feat: photo card — one-tap PNG with caption strip`.

### Task 14: Spatial audio

**Files:**
- Modify: `public/audio.js`, `public/app.js` (pass positions)

**Interfaces:**
- Produces: `audio.whale(pan = 0)`, `audio.ping(pan = 0)` — pan ∈ [-1, 1]; app.js computes pan from the triggering creature's screen-space x (`worldToScreen` via `camera`: project group.position, `pan = clamp(ndc.x, -1, 1) * 0.8`).

- [ ] **Step 1: Add StereoPannerNode** — in `play(name, level, pan = 0)`: `src → gain → panner → master`. Whale calls also get a lowpass sweep (BiquadFilter 400→1200 Hz over 1.5 s) for distance feel.
- [ ] **Step 2: Wire positions** — app.js already finds the new whale/ping flow ids; look up the creature in `reef.creatures` and compute pan (helper in app.js). Ambience stays center.
- [ ] **Step 3: Verify with headphones** — whale entering on the left of screen sounds left. `npm test` + commit — `feat: positional audio — events pan to where the creature is`.

### Task 15: LICENSE + package metadata + bin

**Files:**
- Create: `LICENSE` (MIT, "Copyright (c) 2026 Paul Takisaki")
- Create: `bin/packet-reef.mjs`
- Modify: `package.json`, `README.md` (requirements + install section), `.gitignore` (add `*.tgz`)

**Interfaces:**
- Produces: `npx packet-reef` runs the server and opens the browser.

- [ ] **Step 1: bin script** —

```js
#!/usr/bin/env node
// npx packet-reef — start the reef and open the browser.
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { platform } from 'node:os';

if (platform() !== 'darwin') {
  console.error('Packet Reef needs macOS (it reads traffic via the built-in nettop).');
  console.error('A cross-platform demo mode is planned — watch the repo.');
  process.exit(1);
}
const server = fileURLToPath(new URL('../server.mjs', import.meta.url));
const child = spawn(process.execPath, [server], { stdio: 'inherit' });
const port = process.env.PORT ?? 7333;
setTimeout(() => spawn('open', [`http://localhost:${port}`]), 1500);
child.on('exit', (code) => process.exit(code ?? 0));
```

- [ ] **Step 2: package.json** — remove `"private": true`; add `"bin": { "packet-reef": "bin/packet-reef.mjs" }`, `"files": ["server.mjs", "lib", "public", "bin", "README.md", "LICENSE"]`, `"license": "MIT"`, `"repository"`, `"keywords"` (network, visualization, three.js, macos, aquarium, nettop), `"version": "1.1.0"`.
- [ ] **Step 3: Verify** — `npm pack --dry-run` lists expected files; `node bin/packet-reef.mjs` starts + opens browser. **Do NOT `npm publish`** — leave that for Paul (needs his npm login/OTP); note the command in the session summary.
- [ ] **Step 4: README** — add Requirements (macOS, Node ≥ 20), install via `npx packet-reef` / clone, License section. Keep voice.
- [ ] **Step 5: `npm test` + commit** — `feat: MIT license, npx bin, publishable package metadata`.

### Task 16: CI + GitHub push

**Files:**
- Create: `.github/workflows/test.yml`

- [ ] **Step 1: Workflow** —

```yaml
name: test
on: [push, pull_request]
jobs:
  test:
    runs-on: macos-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: 20 }
      - run: npm test
```

  (macos-latest so the nettop/ps paths in tests stay honest; tests don't spawn nettop but the platform match is free.)
- [ ] **Step 2: Create repo + push** — `gh repo create paultaki/packet-reef --public --source . --push` (Paul asked for GitHub distribution; hero GIF lands later on top). Add repo topics: `gh repo edit --add-topic network,visualization,threejs,macos,aquarium`.
- [ ] **Step 3: Fleet check-in** — repo now has a paultaki remote: append AGENT-NOTES.md entry per the fleet contract, commit, push; post the hub-log line.
- [ ] **Step 4: Verify** — Actions run green on GitHub. Commit — `ci: node test workflow`.

---

## Self-Review

- **Coverage:** Paul's picks map: #3→Task 1, #4→Tasks 15–16, #5→Tasks 3–4, realism→Tasks 5–6, legibility/whale→Tasks 7–8, pause/short-rewind→Task 9, humor→Task 10, #6→Task 11, #7→Task 12, #8→Task 13, #9→Task 14. Deferred by request: hero GIF, demo mode.
- **Consistency:** `pipeline.onLevel` (Task 2) consumed by Tasks 3, 4, 12 quality shedding; `setNightGlow` name matches between Task 12 interface and species.js registry extension; `fx.emitGlyph` defined Task 10 where consumed.
- **Graphics tasks** carry screenshot-verify gates instead of unit tests (no DOM/GL in node:test); logic modules (`timeline.js`) are dependency-free and tested. This is the deliberate testing split for this codebase.
