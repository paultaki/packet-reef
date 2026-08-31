// Packet Reef bootstrap: renderer, camera, SSE wiring, animation loop.

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { buildOcean } from './ocean.js';
import { buildWaterSurface } from './water.js';
import { setCreatureTime, setSpotlight, setNightGlow } from './species.js';
import { createPipeline } from './effects.js';
import { createFx } from './fx.js';
import { Reef } from './fish.js';
import { createHud } from './hud.js';
import { createInteraction } from './interact.js';
import { createAudio } from './audio.js';
import { createCinema } from './cinema.js';
import { createTour, hasToured, markToured } from './tour.js';
import { createTimeline } from './timeline.js';
import { createDayNight } from './daynight.js';
import { capturePhoto } from './capture.js';

const mount = document.getElementById('scene');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');

const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
// Bloom renders the scene twice-ish; 1.5 is the sweet spot for retina.
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
renderer.setSize(innerWidth, innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
mount.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(55, innerWidth / innerHeight, 0.1, 220);
camera.position.set(0, 4, 30);

const controls = new OrbitControls(camera, renderer.domElement);
controls.target.set(0, 1.6, -4);
controls.enableDamping = true;
controls.dampingFactor = 0.06;
controls.enablePan = false;
controls.minDistance = 12;
controls.maxDistance = 60;
controls.maxPolarAngle = Math.PI * 0.62;
controls.minPolarAngle = Math.PI * 0.3;

const ocean = buildOcean(scene);
const water = buildWaterSurface(scene);
const fx = createFx(scene);
const reef = new Reef(scene, fx);
const hud = createHud();
const pipeline = createPipeline(renderer, scene, camera, (level) => {
  console.info(`[reef] performance mode ${level} engaged`);
  hud.setPerf(level);
});
// Shed the pricier of the two caustic layers under sustained low FPS; the
// creature term (species.js) is cheap enough to keep at every level.
pipeline.onLevel((level) => ocean.setQuality(level));

// Per-flow rate history for the inspector sparkline (last 60 samples).
const histories = new Map();
const audio = createAudio();

// Project a creature's group position through the camera to a stereo pan
// value: ndc.x is [-1, 1] left-to-right across the viewport; 0.8 keeps the
// extremes short of a full hard-left/hard-right pan.
const panProjector = new THREE.Vector3();
function panFor(creature) {
  if (!creature) return 0;
  panProjector.copy(creature.group.position).project(camera);
  return Math.max(-1, Math.min(1, panProjector.x)) * 0.8;
}

const interact = createInteraction({
  camera, controls, reef, histories, renderer,
  onSelect: (creature) => audio.ping(panFor(creature)),
});

const soundBtn = document.getElementById('sound-toggle');
soundBtn.addEventListener('click', async () => {
  await audio.toggle();
  soundBtn.dataset.on = String(audio.isOn());
  soundBtn.textContent = audio.isOn() ? '🔊' : '🔇';
});

// Day/night cycle: real local clock drives fog/light/water tint plus
// bioluminescent night glow. Re-evaluated every 30 s (ambient, not
// per-frame animation) rather than every frame — see daynight.js.
const DAYNIGHT_KEY = 'packet-reef-daynight-override';
const DAYNIGHT_CYCLE = [null, 'day', 'night']; // 🌓 button's auto → day → night → auto
function loadDayNightOverride() {
  try {
    const v = localStorage.getItem(DAYNIGHT_KEY);
    return v === 'day' || v === 'night' ? v : null;
  } catch { return null; } // private window: fall back to auto
}
function saveDayNightOverride(mode) {
  try {
    if (mode) localStorage.setItem(DAYNIGHT_KEY, mode);
    else localStorage.removeItem(DAYNIGHT_KEY);
  } catch { /* private window — best effort only */ }
}

const daynight = createDayNight({ ocean, water, setNightGlow });
daynight.setOverride(loadDayNightOverride());
daynight.update(Date.now());
setInterval(() => daynight.update(Date.now()), 30_000);

const daynightBtn = document.getElementById('daynight-toggle');
// Fix round 1: the aria-label was only ever updated inside the click
// handler, so a restored-from-localStorage override left the button
// announcing the stale default "auto" until the first click. Shared by
// both the initial restore and every click so they can't drift apart.
function setDayNightBtnState(mode) {
  daynightBtn.dataset.override = mode ?? '';
  daynightBtn.setAttribute('aria-label', `Day and night cycle: ${mode ?? 'auto'}`);
}
setDayNightBtnState(daynight.mode());
daynightBtn.addEventListener('click', () => {
  const next = DAYNIGHT_CYCLE[(DAYNIGHT_CYCLE.indexOf(daynight.mode()) + 1) % DAYNIGHT_CYCLE.length];
  daynight.setOverride(next);
  daynight.update(Date.now());
  saveDayNightOverride(next);
  setDayNightBtnState(next);
});

// Cinema mode (C / 🎬 / 90 s idle): the screensaver tour owns the camera.
const cinema = createCinema({
  camera, controls, reef, reduced,
  onStart: () => interact.clearSelection(),
  onStop: () => hud.refilter(),
});
// Guided first dive (Task 11): a ~20 s one-time onboarding that names the
// visitor's OWN live traffic, then hands the camera back. Reuses cinema's
// camera-ownership convention (disable OrbitControls, drive camera/target
// directly, isDriving() gates the shared render loop) without reusing its
// continuous documentary-loop machinery — tour.js owns a tiny 3-shot glide.
const tour = createTour({
  camera, controls, reef,
  // Cheap and harmless even though the tour never touches spotlight/solo
  // filter state itself — kept for symmetry with cinema's onStop and as a
  // defensive refresh once the camera is handed back.
  onDone: () => hud.refilter(),
});
document.getElementById('cinema-toggle').addEventListener('click', () => {
  // The guided first dive owns the camera the same way cinema does; let a
  // press of the cinema button cancel the tour rather than racing cinema's
  // own start() into fighting the tour for camera.position/controls.target.
  if (tour.isDriving()) { tour.skip(); return; }
  cinema.toggle();
});

// Top-talker ↔ tank linkage: hovering a row in the HUD ghosts the reef
// down to that process's own creatures (across every species it's using —
// setSpotlight ghosts by class, so the "keep vivid" set is every class
// those creatures belong to) and gives each a brief ripple so the eye
// finds them immediately. Leaving restores whatever filter (solo/none)
// the user actually had active, via hud.refilter().
hud.onTopHover((procName) => {
  if (!procName) { hud.refilter(); return; }
  const matchedClasses = new Set();
  for (const c of reef.creatures.values()) {
    if (c.dying || c.flow?.proc !== procName) continue;
    matchedClasses.add(c.cls);
    fx.ripple(c.group.position, c.def.hex);
  }
  // Nothing currently on screen for this proc (e.g. its flow just expired) —
  // ghosting the whole reef down to nothing would be a jarring dead-end,
  // so leave the display as-is rather than blacking it out.
  if (matchedClasses.size) setSpotlight(matchedClasses);
});

// A whale call greets each newly-promoted heavy transfer; a sonar blip
// greets each new ping (the pufferfish announcing itself).
let knownWhales = new Set();
let knownPings = new Set();

let lastInteraction = 0;
controls.addEventListener('start', () => { lastInteraction = performance.now(); });

let lastSnapshot = null;
// What the SCENE is actually showing right now. Identical to lastSnapshot
// while live, but they diverge the moment the visitor pauses or scrubs —
// and anything describing the pixels (the photo caption) has to follow the
// pixels, not the wire.
let displayedSnapshot = null;

// ---- pause + 2-minute rewind ----
//
// The tide chart doubles as a scrubber over the last 120 SSE snapshots.
// The ring buffer (timeline.js) keeps recording in the background even
// while paused, so releasing the scrub at the live edge — or pressing
// space again — snaps straight back to *current* live data rather than
// stale data from the moment pause was pressed.

const timeline = createTimeline({ capacity: 120 });
let paused = false;

// Applies one snapshot (live or replayed) to the reef + HUD stats.
function applySnapshotToScene(snap) {
  displayedSnapshot = snap;
  reef.applySnapshot(snap);
  reef.applyListeners(snap.listeners);
  hud.updateStats(snap);

  // Star of the show: spotlight the single heaviest bigflow, tracking it as
  // it swims. Only one at a time — clear when nothing currently qualifies
  // (demoted, or no whale at all in this snapshot). Lives here, not on the
  // live path, because a scrub swaps the whole population out from under
  // the cone: picking the target from the snapshot the scene is actually
  // showing is the only way the cone can't end up chasing a creature that
  // was disposed two rewinds ago.
  let heaviest = null;
  for (const flow of snap.flows) {
    if (flow.cls !== 'bigflow') continue;
    const bps = flow.inBps + flow.outBps;
    if (!heaviest || bps > heaviest.bps) heaviest = { id: flow.id, bps };
  }
  const heaviestCreature = heaviest && reef.creatures.get(heaviest.id);
  if (heaviestCreature) fx.spotlight(heaviestCreature.group);
  else fx.clearSpotlight();
}

function setPaused(next) {
  paused = next;
  hud.setPaused(paused);
  if (!paused) {
    hud.resumeLive();
    if (lastSnapshot) applySnapshotToScene(lastSnapshot);
  }
}

function togglePause() {
  setPaused(!paused);
}

// Space toggles pause. Guarded to the body (no inputs exist yet, but this
// keeps a future text field from fighting it) and lets cinema mode's own
// keydown handler stop the tour first (any non-'c' key resets its idle
// timer and exits an active tour past the grace period) — space then also
// pauses on top of that.
addEventListener('keydown', (e) => {
  if (e.code !== 'Space' && e.key !== ' ') return;
  if (e.target !== document.body) return;
  e.preventDefault();
  togglePause();
});

// ---- photo card (📷 / P) ----
//
// Grabs the WebGL frame — never the HUD, same "clean shot" idea as the H
// hide-HUD key (interact.js) — and downloads a captioned PNG. Allowed at
// any time, including mid-cinema/tour (a great moment to capture) and
// while paused (the frozen frame is a feature, not a blocker).
const shutterFlash = document.getElementById('shutter-flash');
const photoBtn = document.getElementById('photo-toggle');

async function takePhoto() {
  // displayedSnapshot, not lastSnapshot: while paused or rewound the frame
  // shows an older moment, and a caption reading off live totals would
  // caption a picture that isn't there.
  const saved = await capturePhoto({ renderer, pipeline, snapshot: displayedSnapshot });
  if (!saved) return;
  // audio.ping() already no-ops when sound is off (audio.js gates play()
  // on its own `on` flag), so no isOn() check needed here.
  audio.ping();
  if (reduced.matches) return; // shutter flash is pure motion, skip it
  shutterFlash.classList.add('flash');
  setTimeout(() => shutterFlash.classList.remove('flash'), 120);
}

photoBtn.addEventListener('click', takePhoto);
addEventListener('keydown', (e) => {
  if (e.key !== 'p' && e.key !== 'P') return;
  if (e.target !== document.body) return;
  takePhoto();
});

// ---- live data ----

const events = new EventSource('/events');

// Guided first dive fires once at least the SECOND sample has landed — the
// first sample alone can be a near-empty snapshot right after the server
// starts capturing, so waiting one beat gives the tour real traffic to
// name. `>= 2` rather than `=== 2`: if the visitor is paused right at that
// moment, the trigger below defers rather than firing into a frozen scene,
// so it needs to keep re-checking on every later sample until it's clear.
let sseSamples = 0;

events.addEventListener('sample', (e) => {
  lastSnapshot = JSON.parse(e.data);
  timeline.push(lastSnapshot);
  hud.pushTide(lastSnapshot);

  sseSamples += 1;
  // !paused: don't hijack the camera into a guided tour of a scene the
  // visitor deliberately froze (Task 9's pause/rewind) — defer instead,
  // the `>= 2` above keeps re-offering it on every sample until they
  // unpause. tour.start() is idempotent (no-ops once already driving), so
  // this re-check costs nothing once the tour is actually underway.
  if (sseSamples >= 2 && !hasToured() && !paused && cinema.state() === 'off') {
    if (reduced.matches) {
      // A forced camera tour is hostile under reduced motion — skip it
      // outright rather than degrading its motion, and still mark it done
      // so it never gets attempted again on this browser.
      markToured();
    } else {
      interact.clearSelection(); // avoid interact's follow-camera lerp fighting the tour's own camera writes
      tour.start();
    }
  }

  if (paused) return; // still recording (above); just not driving the scene

  applySnapshotToScene(lastSnapshot);

  const live = new Set();
  for (const flow of lastSnapshot.flows) {
    live.add(flow.id);
    const h = histories.get(flow.id) ?? [];
    h.push({ in: flow.inBps, out: flow.outBps });
    if (h.length > 60) h.shift();
    histories.set(flow.id, h);
  }
  for (const id of histories.keys()) {
    // Keep history while a fading creature is still on screen (inspector
    // linger); drop it once the reef has fully let go.
    if (!live.has(id) && !reef.creatures.has(id)) histories.delete(id);
  }

  const whales = new Set(lastSnapshot.flows.filter((f) => f.cls === 'bigflow').map((f) => f.id));
  for (const id of whales) {
    // applySnapshotToScene already ran this tick, so the newly-promoted
    // flow's creature exists in reef.creatures unless CAP overflow dropped
    // it — panFor(undefined) falls back to center (pan 0) in that case.
    if (!knownWhales.has(id)) { audio.whale(panFor(reef.creatures.get(id))); break; }
  }
  knownWhales = whales;

  const pings = new Set(lastSnapshot.flows.filter((f) => f.cls === 'icmp').map((f) => f.id));
  for (const id of pings) {
    if (!knownPings.has(id)) { audio.ping(panFor(reef.creatures.get(id))); break; }
  }
  knownPings = pings;

  interact.onSample();
});
events.addEventListener('status', (e) => hud.setStatus(JSON.parse(e.data)));
events.onerror = () => hud.setStatus({ state: 'reconnecting' });
events.onopen = () => { if (!lastSnapshot) hud.setStatus({ state: 'connecting' }); };

// Dragging the tide chart scrubs the last 120 snapshots. Every drag tick
// (and every release short of the live edge) auto-pauses and replays that
// frame onto the reef + HUD; releasing at the live edge (fn(null)) resumes.
hud.onScrub((i) => {
  if (i == null) { setPaused(false); return; }
  const snap = timeline.at(i);
  if (!snap) return;
  setPaused(true);
  applySnapshotToScene(snap);
  // Replayed frames don't touch per-flow rate history or the whale/ping
  // cue trackers (knownWhales/knownPings) — those are live-only concerns;
  // scrubbing the past shouldn't spam cues or corrupt the sparkline.
  interact.onSample();
});

// Debug/verification hook (used by automated tests and curious humans).
window.__reef = {
  get snapshot() { return lastSnapshot; },
  population: () => reef.population(),
  creatures: () => reef.creatures.size,
  corals: () => reef.corals?.size ?? 0,
  cinema: () => cinema.state(),
  tour: () => tour.isDriving(),
  // Sanctioned debug surface: the 🌓 button only cycles auto/day/night, so
  // dusk/dawn QA goes through here — e.g.
  // window.__reef.daynight.setOverride('dusk'); window.__reef.daynight.update(Date.now())
  daynight,
};

// ---- loop ----

let last = performance.now();
let t = 0;
// Separate clock for creature caustics (species.js), accumulated by
// dt * motion like ocean.js's floor caustics — reduced-motion should slow
// the shimmer down, not just leave t alone and dim it.
let causticT = 0;
let rafLive = true;

function frame() {
  const now = performance.now();
  const dt = Math.min((now - last) / 1000, 0.1);
  last = now;
  t += dt;
  const motion = reduced.matches ? 0.35 : 1;
  // Paused: creatures hold nearly still (not a hard freeze — a faint drift
  // reads as "alive," not "stuck") regardless of the reduced-motion
  // multiplier, which only applies while actually live.
  reef.motion = paused ? 0.05 : motion;
  causticT += dt * motion;

  ocean.update(dt, t, motion);
  water.update(t, camera, motion);
  reef.update(dt, t);
  fx.update(dt, camera);
  interact.update(dt);
  setCreatureTime(causticT);

  // Cinema's own idle timer (cinema.js) only advances inside its update()
  // call, driven by real input events elsewhere — it has no awareness of
  // the tour. Freezing that call while the tour drives is what stops
  // cinema's 90 s idle screensaver from ever firing mid-tour (the tour
  // itself generates no pointer/keyboard activity for cinema to see), and
  // it's a strictly stronger guarantee than relying on tour duration
  // (~20 s) staying under cinema's idle threshold. It also closes the only
  // other door into cinema mid-tour: the 'c' key can't reach cinema's
  // bubble-phase keydown handler, because tour.js's capture-phase listener
  // on window always runs first and stops propagation. Nothing else starts
  // cinema, so there is no third path to defend against here — and an
  // earlier defensive cinema.stop() in this branch was actively harmful,
  // since stop() only moves cinema into its 'exiting' glide and the
  // update() that would finish that glide is exactly what this branch is
  // freezing.
  if (!tour.isDriving()) cinema.update(dt);
  if (!cinema.isDriving() && !tour.isDriving()) {
    // Gentle cinematic sway when the user isn't driving the camera.
    if (!reduced.matches && !interact.isFollowing() && performance.now() - lastInteraction > 4000) {
      camera.position.x += (Math.sin(t * 0.1) * 2.4 - camera.position.x) * dt * 0.3;
      camera.position.y += (1.5 + Math.sin(t * 0.07) * 1.1 - camera.position.y) * dt * 0.3;
    }
    // OrbitControls.update() clamps the camera to its orbit constraints,
    // which would fight authored shots — skipped while cinema or the tour
    // drives.
    controls.update();
  }
  tour.update(dt);
  pipeline.render(dt);
  if (rafLive) requestAnimationFrame(frame);
}
frame();

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
  pipeline.resize(innerWidth, innerHeight);
});

// Battery + sanity: stop rendering entirely while the tab is hidden.
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    rafLive = false;
  } else if (!rafLive) {
    rafLive = true;
    last = performance.now();
    frame();
  }
});
