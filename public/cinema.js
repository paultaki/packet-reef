// Cinema mode: an idle screensaver that tours the reef like a nature
// documentary. Shots are authored as moving (position, look-at) targets;
// the camera continuously eases toward them, so even hard cuts between
// shots become smooth glides. Any real input hands the camera back.

import * as THREE from 'three';
import { SPECIES, setSpotlight } from './species.js';
import { formatRate } from './format.js';

const IDLE_START_MS = 90_000;
const START_GRACE_MS = 700; // the click that starts the tour must not stop it
const EXIT_S = 1.2;
const POS_EASE = 1.4;
const LOOK_EASE = 2.2;
const MOVE_PX = 9; // cumulative pointer travel that counts as "user is back"

const ease = (k) => k * k * (3 - 2 * k);
const rand = (lo, hi) => lo + Math.random() * (hi - lo);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export function createCinema({ camera, controls, reef, reduced, onStart, onStop }) {
  const captionEl = document.getElementById('cine-caption');
  const desired = { pos: new THREE.Vector3(), look: new THREE.Vector3() };
  const lookPoint = new THREE.Vector3();
  const saved = { pos: new THREE.Vector3(), look: new THREE.Vector3() };
  const exitFrom = { pos: new THREE.Vector3(), look: new THREE.Vector3() };

  let state = 'off'; // off | touring | exiting
  let shot = null;
  let shotT = 0;
  let exitT = 0;
  let idleMs = 0;
  let startedAt = 0;
  let lastType = null;

  const alive = () => [...reef.creatures.values()].filter((c) => !c.dying && !c.dead && c.group.visible);

  // ---- shots: each returns {duration, caption, tick(k)} or null ----
  // tick() writes `desired` and may return false to cut early (subject gone).

  function wideDrift() {
    const fromX = Math.random() < 0.5 ? -26 : 26;
    const y0 = rand(0.5, 5);
    const y1 = rand(2, 8);
    return {
      duration: 24,
      caption: null,
      tick(k) {
        const e = ease(k);
        desired.pos.set(fromX * (1 - 1.7 * e), y0 + (y1 - y0) * e, 30 - e * 6);
        desired.look.set(0, 1.5, -5);
      },
    };
  }

  function followShot(subject, caption) {
    if (!subject) return null;
    const angle0 = rand(0, Math.PI * 2);
    return {
      duration: 16,
      caption,
      tick(k) {
        if (subject.dead || subject.dying || !subject.group.visible) return false;
        // Frame from the creature's LIVE scale — a busy whale shark grows
        // far past its species base size and would swallow the camera.
        const dist = 8 + subject.group.scale.x * 7;
        const a = angle0 + k * 1.1;
        const p = subject.group.position;
        desired.pos.set(
          p.x + Math.cos(a) * dist,
          p.y + 2.2,
          p.z + 4 + Math.abs(Math.sin(a)) * dist
        );
        desired.look.copy(p);
      },
    };
  }

  function captionFor(c) {
    const flow = c.flow ?? {};
    const who = flow.service ?? flow.proc ?? '';
    const rate = formatRate((flow.inBps ?? 0) + (flow.outBps ?? 0));
    return `${c.def.creature} — ${who} · ${rate}`;
  }

  function whaleShot() {
    const whale = alive().find((c) => c.cls === 'bigflow');
    return whale ? followShot(whale, captionFor(whale)) : null;
  }

  function busiestShot() {
    const swimmers = alive().filter((c) => c.cls !== 'bigflow' && c.bps > 0);
    if (!swimmers.length) return null;
    const c = swimmers.reduce((a, b) => (b.bps > a.bps ? b : a));
    return followShot(c, captionFor(c));
  }

  function speciesShot() {
    const groups = new Map();
    for (const c of alive()) {
      if (c.cls === 'bigflow') continue;
      if (!groups.has(c.cls)) groups.set(c.cls, []);
      groups.get(c.cls).push(c);
    }
    if (!groups.size) return null;
    const entries = [...groups.entries()];
    const [cls, members] = entries[Math.floor(Math.random() * entries.length)];
    const def = SPECIES[cls];
    const angle0 = rand(0, Math.PI * 2);
    setSpotlight(new Set([cls])); // museum-tour vibe: dim everyone else
    return {
      duration: 18,
      caption: `${def.creature} — ${def.label} · ${members.length} swimming`,
      cleanup: () => setSpotlight(null),
      tick(k) {
        const live = members.filter((c) => !c.dead && !c.dying);
        if (!live.length) return false;
        const ctr = new THREE.Vector3();
        for (const c of live) ctr.add(c.group.position);
        ctr.divideScalar(live.length);
        const a = angle0 + k * 0.7;
        const dist = Math.min(22, 11 + live.length * 0.5);
        desired.pos.set(
          ctr.x + Math.cos(a) * dist,
          ctr.y + 3,
          ctr.z + 6 + Math.abs(Math.sin(a)) * dist
        );
        desired.look.copy(ctr);
      },
    };
  }

  function coralShot() {
    const n = [...(reef.corals?.values() ?? [])].filter(c=>c.group.visible).length;
    if (!n) return null;
    const dir = Math.random() < 0.5 ? 1 : -1;
    return {
      duration: 20,
      caption: `Living beacons — ${n} listening port${n === 1 ? '' : 's'}`,
      tick(k) {
        const e = ease(k);
        const x = dir * (-20 + 40 * e);
        desired.pos.set(x, -7.5, 10);
        desired.look.set(x + dir * 8, -10.5, -6);
      },
    };
  }

  // Weighted pool; never the same shot type twice in a row.
  const SHOT_POOL = [
    ['wide', wideDrift, 1.1],
    ['whale', whaleShot, 1.7],
    ['busiest', busiestShot, 1.0],
    ['species', speciesShot, 1.5],
    ['coral', coralShot, 0.8],
  ];

  function advance() {
    shot?.cleanup?.();
    shot = null;
    shotT = 0;
    const order = SHOT_POOL
      .filter(([name]) => name !== lastType)
      .map(([name, build, w]) => ({ name, build, key: Math.random() * w }))
      .sort((a, b) => b.key - a.key);
    for (const { name, build } of order) {
      const next = build();
      if (next) {
        shot = next;
        lastType = name;
        break;
      }
    }
    shot ??= wideDrift();
    setCaption(shot.caption);
  }

  function setCaption(text) {
    captionEl.classList.remove('show');
    if (!text) return;
    setTimeout(() => {
      if (state !== 'touring') return;
      captionEl.textContent = text;
      captionEl.classList.add('show');
    }, 650);
  }

  // ---- lifecycle ----

  function start() {
    if (state !== 'off') return;
    state = 'touring';
    startedAt = performance.now();
    moveAnchor = null;
    saved.pos.copy(camera.position);
    saved.look.copy(controls.target);
    lookPoint.copy(controls.target);
    desired.pos.copy(camera.position);
    desired.look.copy(controls.target);
    controls.enabled = false;
    document.body.classList.add('cinema');
    lastType = null;
    onStart?.();
    advance();
  }

  function stop() {
    if (state !== 'touring') return;
    shot?.cleanup?.();
    shot = null;
    state = 'exiting';
    exitT = 0;
    exitFrom.pos.copy(camera.position);
    exitFrom.look.copy(lookPoint);
    captionEl.classList.remove('show');
    document.body.classList.remove('cinema');
    onStop?.();
  }

  function update(dt) {
    if (state === 'touring') {
      shotT += dt;
      const k = Math.min(1, shotT / shot.duration);
      const ok = shot.tick(k);
      if (ok === false || k >= 1) advance();
      desired.pos.set(
        clamp(desired.pos.x, -33, 33),
        clamp(desired.pos.y, -9, 11.5),
        clamp(desired.pos.z, -10, 38)
      );
      camera.position.lerp(desired.pos, 1 - Math.exp(-dt * POS_EASE));
      lookPoint.lerp(desired.look, 1 - Math.exp(-dt * LOOK_EASE));
      camera.lookAt(lookPoint);
      // Keep controls.target in sync so the eventual handoff has no jump.
      controls.target.copy(lookPoint);
    } else if (state === 'exiting') {
      // Glide back to the exact pre-tour pose (it already satisfied the
      // orbit-controls constraints, so re-enabling causes no snap).
      exitT += dt;
      const k = ease(Math.min(1, exitT / EXIT_S));
      camera.position.lerpVectors(exitFrom.pos, saved.pos, k);
      lookPoint.lerpVectors(exitFrom.look, saved.look, k);
      camera.lookAt(lookPoint);
      controls.target.copy(lookPoint);
      if (k >= 1) {
        state = 'off';
        controls.enabled = true;
      }
    } else {
      idleMs += dt * 1000;
      if (idleMs > IDLE_START_MS && !document.hidden && !reduced.matches) start();
    }
  }

  // ---- input: any real activity exits the tour ----

  function onInput() {
    idleMs = 0;
    if (state === 'touring' && performance.now() - startedAt > START_GRACE_MS) stop();
  }

  let moveAnchor = null;
  addEventListener('pointerdown', onInput);
  addEventListener('wheel', onInput, { passive: true });
  addEventListener('touchstart', onInput, { passive: true });
  addEventListener('pointermove', (e) => {
    idleMs = 0;
    // Per-event deltas are tiny; measure travel from an anchor so a bumped
    // desk doesn't kill the tour but a real reach for the mouse does.
    moveAnchor ??= { x: e.clientX, y: e.clientY };
    if (Math.hypot(e.clientX - moveAnchor.x, e.clientY - moveAnchor.y) > MOVE_PX) {
      moveAnchor = { x: e.clientX, y: e.clientY };
      onInput();
    }
  });
  addEventListener('keydown', (e) => {
    if (e.key === 'c' || e.key === 'C') {
      state === 'off' ? start() : stop();
      return;
    }
    onInput();
  });

  return {
    update,
    toggle: () => (state === 'off' ? start() : stop()),
    /** True while cinema owns the camera (touring or gliding back). */
    isDriving: () => state !== 'off',
    state: () => state,
  };
}
