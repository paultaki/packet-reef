// Guided first dive: a ~20 s one-time onboarding that points the camera at
// the visitor's OWN live traffic and names it in plain English, then hands
// the camera back. Unlike cinema.js (a continuous documentary loop with its
// own exponential-lerp camera chase), the tour is a short, deliberate,
// three-shot sequence: each shot eases with smoothstep from wherever the
// camera was at the start of that shot toward a (possibly live-moving)
// target over a fixed duration, then cuts to the next shot.
//
// Self-contained: owns its own glide math rather than reusing cinema.js, and
// owns its own input listeners (capture-phase, so it always sees a skip
// gesture before cinema.js's or interact.js's bubble-phase listeners do —
// see the skip-input section below for why that ordering matters).

import * as THREE from 'three';
import { SPECIES } from './species.js';

const TOURED_KEY = 'packet-reef-toured';

// Exported so app.js can both check first-visit eligibility and mark the
// tour done in the one path tour.js itself never runs — reduced-motion,
// where app.js skips calling start() entirely (see app.js for why).
export function hasToured() {
  try { return localStorage.getItem(TOURED_KEY) === '1'; } catch { return true; } // private window: fail toured, not intrusive
}
export function markToured() {
  try { localStorage.setItem(TOURED_KEY, '1'); } catch { /* private window — best effort only */ }
}

const SHOT_S = 6;
const FINALE_S = 1.6;
const SKIP_S = 1;
const CAPTION_SWAP_MS = 380; // mirrors cinema.js's cross-fade timing, scaled to a shorter transition

const smoothstep = (k) => k * k * (3 - 2 * k);
const clamp01 = (v) => Math.min(1, Math.max(0, v));

// Fixed establishing pose — roughly the same framing the app opens on,
// which is already the "every creature here" wide populated view.
const WIDE_POS = new THREE.Vector3(0, 5.5, 32);
const WIDE_LOOK = new THREE.Vector3(0, 1.5, -3);

// A whale shark's species swatch (#e8f4ff, species.js) is near-white —
// legible as a 3D material against the dark water, but unreadable as text
// on the caption card. Heavy transfers are also the single most common
// "busiest creature" pick, so this isn't a rare edge case. Tiny lookup
// override rather than any color-math: everything else already has a
// caption-legible def.css.
const CAPTION_COLOR_OVERRIDE = { bigflow: '#7dd3fc' };

export function createTour({ camera, controls, reef, onDone }) {
  const captionEl = document.getElementById('tour-caption');
  const legendEl = document.getElementById('apps-toggle');

  const saved = { pos: new THREE.Vector3(), look: new THREE.Vector3() };
  const shotFrom = { pos: new THREE.Vector3(), look: new THREE.Vector3() };
  const exitFrom = { pos: new THREE.Vector3(), look: new THREE.Vector3() };
  const live = { pos: new THREE.Vector3(), look: new THREE.Vector3() };
  const lookPoint = new THREE.Vector3();

  let state = 'off'; // off | shot | exiting
  let shotIndex = -1;
  let shot = null;
  let shotT = 0;
  let exitT = 0;
  let exitDuration = FINALE_S;

  // ---- captions: DOM built via textContent, never innerHTML, so nothing
  // in a process/service/remote name (however unlikely to be hostile) can
  // ever be interpreted as markup. ----

  function renderFragments(frags) {
    return frags.map((f) => {
      if (!f.color) return document.createTextNode(f.text);
      const span = document.createElement('span');
      span.className = 'tour-species';
      span.style.color = f.color;
      span.textContent = f.text;
      return span;
    });
  }

  let captionTimer = null;
  function setCaption(frags) {
    clearTimeout(captionTimer);
    captionEl.classList.remove('show');
    if (!frags) return;
    captionTimer = setTimeout(() => {
      if (state === 'off') return; // tour ended before the swap fired
      captionEl.replaceChildren(...renderFragments(frags));
      captionEl.classList.add('show');
    }, CAPTION_SWAP_MS);
  }

  // ---- shot targets ----
  //
  // Each builder is called right as its shot BEGINS, not once up front at
  // start() — flows churn fast (a busy connection can close within a few
  // seconds), so a target picked ~6-12s early is often already gone by the
  // time its shot would play. Picking live keeps candidates fresh; the
  // tick() death-check below still covers a target that dies mid-shot,
  // after having been picked alive.

  const alive = () => [...reef.creatures.values()].filter((c) => !c.dying && !c.dead);

  function creatureCamPos(out, creature) {
    const p = creature.group.position;
    // Whale-scale note: a busy creature's LIVE scale (group.scale.x) can
    // grow well past its species base def.scale, so frame off the live
    // scale or a big transfer swallows the camera.
    const s = creature.group.scale.x || 1;
    out.pos.set(p.x + 4 * s, p.y + 1.5 * s, p.z + 6 * s);
    out.look.copy(p);
  }

  function wideShot() {
    return {
      duration: SHOT_S,
      caption: [{ text: 'every swimmer comes from a real connection; closed connections swim out of view' }],
      tick() {
        live.pos.copy(WIDE_POS);
        live.look.copy(WIDE_LOOK);
        return true;
      },
    };
  }

  function busiestShot() {
    const candidates = alive().filter((c) => c.bps > 0);
    if (!candidates.length) return null;
    const c = candidates.reduce((a, b) => (b.bps > a.bps ? b : a));
    const def = SPECIES[c.cls] ?? SPECIES.tcpOther;
    const flow = c.flow ?? {};
    const who = flow.proc ?? 'an app';
    const talkingTo = flow.service ?? flow.remote ?? 'the network';
    // Balanced traffic (dir === 0, fish.js) doesn't lean download or
    // upload — calling that "downloading" would just be wrong, so it gets
    // its own honest phrasing instead of defaulting to one side.
    const tail = c.dir > 0 ? 'watch it swim right = downloading'
      : c.dir < 0 ? 'watch it swim left = uploading'
      : "it's chatting both ways — watch it wander";
    return {
      duration: SHOT_S,
      caption: [
        { text: 'this ' },
        { text: def.creature, color: CAPTION_COLOR_OVERRIDE[c.cls] ?? def.css },
        { text: ` is ${who} talking to ${talkingTo} — ${tail}` },
      ],
      tick() {
        if (c.dead || c.dying) return false; // subject died mid-shot — cut it short
        creatureCamPos(live, c);
        return true;
      },
    };
  }

  function coralShot() {
    if (!reef.corals?.size) return null;
    const [key, coral] = [...reef.corals][0];
    const port = key.slice(key.lastIndexOf('|') + 1);
    return {
      duration: SHOT_S,
      caption: [{ text: `coral is a server on your Mac, listening on port ${port}` }],
      tick() {
        if (!reef.corals.has(key)) return false; // server stopped listening mid-shot
        creatureCamPos(live, coral);
        return true;
      },
    };
  }

  function legendShot() {
    return {
      duration: SHOT_S,
      caption: [{ text: 'open Explore apps to follow one app through the reef' }],
      enter() { legendEl?.classList.add('tour-point'); },
      exit() { legendEl?.classList.remove('tour-point'); },
      tick() {
        live.pos.copy(WIDE_POS);
        live.look.copy(WIDE_LOOK);
        return true;
      },
    };
  }

  // ---- lifecycle ----

  // Resolved lazily (see the note above) — busiestShot can legitimately
  // come back null right now even though it wouldn't have a shot ago;
  // advance() treats that exactly like "no candidate" and moves on.
  const SHOT_BUILDERS = [wideShot, busiestShot, () => coralShot() ?? legendShot()];

  function beginShot(next) {
    shot?.exit?.();
    shot = next;
    shotT = 0;
    shotFrom.pos.copy(camera.position);
    shotFrom.look.copy(lookPoint);
    const ok = shot.tick(0); // seed `live` so the very first frame has a valid target
    shot.enter?.();
    setCaption(shot.caption);
    // Defensive: a target that somehow died in the instant between being
    // picked and this seed tick — skip straight past it rather than frame
    // a stale/dead target for even one frame.
    if (ok === false) advance();
  }

  function advance() {
    shotIndex += 1;
    if (shotIndex >= SHOT_BUILDERS.length) {
      beginExit([{ text: 'drag to explore · click any creature to identify it' }], FINALE_S);
      return;
    }
    const next = SHOT_BUILDERS[shotIndex]();
    if (!next) { advance(); return; } // no candidate for this shot right now — skip it
    beginShot(next);
  }

  function beginExit(caption, duration) {
    shot?.exit?.();
    shot = null;
    state = 'exiting';
    exitT = 0;
    exitDuration = duration;
    exitFrom.pos.copy(camera.position);
    exitFrom.look.copy(lookPoint);
    setCaption(caption);
  }

  function finish() {
    state = 'off';
    controls.enabled = true;
    captionEl.classList.remove('show');
    document.body.classList.remove('touring');
    detachSkipListeners();
    markToured();
    onDone?.();
  }

  function start() {
    if (state !== 'off') return;
    shotIndex = -1;
    saved.pos.copy(camera.position);
    saved.look.copy(controls.target);
    lookPoint.copy(controls.target);
    controls.enabled = false;
    state = 'shot';
    document.body.classList.add('touring');
    attachSkipListeners();
    advance();
  }

  function skip() {
    if (state === 'off') return;
    if (state === 'exiting') {
      // Already wrapping up (natural finale or an earlier skip) — just cut
      // the remaining glide short instead of restarting it, so a second
      // skip gesture during the handback still feels instant.
      exitDuration = Math.min(exitDuration, exitT + 0.3);
      return;
    }
    beginExit(null, SKIP_S);
  }

  function update(dt) {
    if (state === 'shot') {
      shotT += dt;
      const ok = shot.tick(shotT / shot.duration);
      const k = smoothstep(clamp01(shotT / shot.duration));
      camera.position.lerpVectors(shotFrom.pos, live.pos, k);
      lookPoint.lerpVectors(shotFrom.look, live.look, k);
      camera.lookAt(lookPoint);
      controls.target.copy(lookPoint); // keep controls in sync for a snap-free handoff
      if (ok === false || shotT >= shot.duration) advance();
    } else if (state === 'exiting') {
      exitT += dt;
      const k = smoothstep(clamp01(exitT / exitDuration));
      camera.position.lerpVectors(exitFrom.pos, saved.pos, k);
      lookPoint.lerpVectors(exitFrom.look, saved.look, k);
      camera.lookAt(lookPoint);
      controls.target.copy(lookPoint);
      if (exitT >= exitDuration) finish();
    }
  }

  // ---- skip input: capture-phase + stopPropagation so a skip gesture is
  // consumed before it ever reaches cinema.js's or interact.js's bubble-
  // phase listeners on the same targets. This is what stops, e.g., the 'c'
  // key from racing cinema.js's own keydown handler into starting cinema
  // mode while the tour is still driving the camera (two systems fighting
  // over camera.position/controls.target) — capture-phase listeners on
  // window always run before window's own bubble-phase listeners, for any
  // event whose target is a descendant (canvas, buttons, body), regardless
  // of registration order. Also covers 'click' explicitly, since a
  // pointerdown stopped this way does not stop the browser's own
  // synthesized click that follows it (interact.js's canvas click-to-select
  // would otherwise still fire).
  //
  // Attached only while a tour is actually running (start()) and torn down
  // in finish() — both the natural-completion and skip paths end in
  // finish(), so neither leaves these on window for the rest of the page's
  // life.
  // Photo capture is the one interaction deliberately allowed to run
  // mid-tour — app.js and the README both promise it, and a guided dive is
  // one of the better moments to grab. Swallowing the 📷 click and the P
  // key here made that promise false, so let those two through untouched:
  // no skip, no stopPropagation, so the event reaches app.js's own handlers
  // and the tour keeps driving. Everything else still skips.
  function isPhotoInput(e) {
    if (e.type === 'keydown') return e.key === 'p' || e.key === 'P';
    return !!e.target?.closest?.('#photo-toggle');
  }

  function onSkipInput(e) {
    if (state === 'off') return;
    if (isPhotoInput(e)) return;
    skip();
    e.stopPropagation();
  }
  function attachSkipListeners() {
    addEventListener('pointerdown', onSkipInput, { capture: true });
    addEventListener('keydown', onSkipInput, { capture: true });
    addEventListener('wheel', onSkipInput, { capture: true, passive: true });
    addEventListener('click', onSkipInput, { capture: true });
  }
  function detachSkipListeners() {
    removeEventListener('pointerdown', onSkipInput, { capture: true });
    removeEventListener('keydown', onSkipInput, { capture: true });
    removeEventListener('wheel', onSkipInput, { capture: true });
    removeEventListener('click', onSkipInput, { capture: true });
  }

  return {
    start,
    skip,
    update,
    isDriving: () => state !== 'off',
  };
}
