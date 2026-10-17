// Interaction layer: hover identification, click-to-inspect with camera
// follow, and keyboard shortcuts. Turns the aquarium into an instrument —
// every creature can answer "who are you?"

import * as THREE from 'three';
import { SPECIES } from './species.js';
import { formatRate } from './format.js';

const HOVER_INTERVAL = 0.09;
const CLOSED_LINGER_MS = 3000;
// A cursor parked near a creature's silhouette edge flickers raycast hit/miss
// at the 90ms poll cadence during camera orbit. Only clear the hover flag
// once this many ms have passed since the *last actual hit* — a flicker
// keeps refreshing that timestamp on every hit, so it never accumulates
// enough elapsed time to clear, but a genuine flick-away-then-freeze does
// (within roughly 2-3 poll intervals). This also fixes a real hover-away
// staying stuck: the raycast now runs on this interval unconditionally
// (not gated on pointer movement — see update()), so staleness is always
// caught even with a perfectly still mouse.
const HOVER_CLEAR_MS = 200;

export function createInteraction({ camera, controls, reef, histories, renderer, onSelect }) {
  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  let hoverAcc = 0;
  let hovered = null;
  let lastHitAt = 0;
  let selected = null;
  let closedAt = null;
  const followOffset = new THREE.Vector3();
  const followPosition = new THREE.Vector3();
  const savedPosition = new THREE.Vector3(), savedTarget = new THREE.Vector3();
  let restoring = false;

  const el = {
    card: document.getElementById('inspector'),
    swatch: document.getElementById('insp-swatch'),
    creature: document.getElementById('insp-creature'),
    cls: document.getElementById('insp-class'),
    proc: document.getElementById('insp-proc'),
    service: document.getElementById('insp-service'),
    remote: document.getElementById('insp-remote'),
    spark: document.getElementById('insp-spark'),
    rateIn: document.getElementById('insp-in'),
    rateOut: document.getElementById('insp-out'),
    state: document.getElementById('insp-state'),
    close: document.getElementById('insp-close'),
    chip: document.getElementById('hover-chip'),
  };

  function creatureAt(clientX, clientY) {
    pointer.x = (clientX / innerWidth) * 2 - 1;
    pointer.y = -(clientY / innerHeight) * 2 + 1;
    raycaster.setFromCamera(pointer, camera);
    const roots = [];
    for (const c of reef.creatures.values()) if (!c.dying && c.group.visible) roots.push(c.group);
    if (reef.corals) for (const c of reef.corals.values()) if(c.group.visible) roots.push(c.group);
    const hit = raycaster.intersectObjects(roots, true)[0];
    if (!hit) return null;
    let node = hit.object;
    while (node && !node.userData.creature) node = node.parent;
    return node?.userData.creature ?? null;
  }

  // ---- hover ----

  let lastMove = { x: 0, y: 0 };
  addEventListener('pointermove', (e) => {
    lastMove = { x: e.clientX, y: e.clientY };
    if (el.chip && !el.chip.hidden) {
      el.chip.style.transform = `translate(${e.clientX + 14}px, ${e.clientY + 10}px)`;
    }
  });

  // Two lines: creature (species), then "proc → remote" with the live
  // rate — built via textContent + '\n', styled with white-space: pre-line.
  // A resolved PTR record can run far longer than the chip's 240px — the
  // whale name tag already truncates for the same reason, and the chip
  // needs it more, since it floats free next to the cursor.
  const REMOTE_MAX = 48;
  function shortRemote(remote) {
    if (!remote) return 'unknown destination';
    return remote.length > REMOTE_MAX ? `${remote.slice(0, REMOTE_MAX - 1)}…` : remote;
  }

  function chipText(creature) {
    const def = SPECIES[creature.cls] ?? SPECIES.tcpOther;
    const flow = creature.flow ?? {};
    const rate = formatRate((flow.inBps ?? 0) + (flow.outBps ?? 0));
    const line1 = `${creature.group.userData.specimen ?? def.creature} (${def.label})`;
    const line2 = `${flow.proc ?? '—'} → ${shortRemote(flow.remote)} · ${rate}`;
    return `${line1}\n${line2}`;
  }

  function setHovered(creature) {
    if (creature === hovered) return;
    if (hovered) hovered.hovered = false; // fish.js owns the lift/ripple mechanics
    hovered = creature;
    if (hovered) hovered.hovered = true;
  }

  function refreshHover() {
    const hit = creatureAt(lastMove.x, lastMove.y);
    if (hit) {
      lastHitAt = performance.now();
      setHovered(hit); // instant on any real hit, including a direct A→B switch
    } else if (hovered && performance.now() - lastHitAt > HOVER_CLEAR_MS) {
      setHovered(null);
    }
    // Chip visibility tracks the raw hit instantly (visual honesty — it
    // should never lag or lie about what's under the cursor right now),
    // independent of the debounced hover flag that drives the ripple/lift.
    renderer.domElement.style.cursor = hit ? 'pointer' : '';
    if (hit) {
      const def = SPECIES[hit.cls] ?? SPECIES.tcpOther;
      el.chip.textContent = chipText(hit);
      el.chip.style.setProperty('--chip-color', def.css);
      el.chip.hidden = false;
      el.chip.style.transform = `translate(${lastMove.x + 14}px, ${lastMove.y + 10}px)`;
    } else {
      el.chip.hidden = true;
    }
  }

  // ---- selection ----

  function select(creature) {
    if(creature && !selected && !restoring) { savedPosition.copy(camera.position); savedTarget.copy(controls.target); }
    if(!creature && selected) restoring=true;
    if(creature) restoring=false;
    if (selected) selected.selected = false; // fish.js owns the lift/ripple mechanics
    selected = creature;
    if (selected) {
      selected.selected = true;
      const distance = Math.max(8, Math.max(selected.group.scale.x,selected.targetScale??0) * (selected.cls === 'bigflow' ? 13 : 7));
      followOffset.set(0, distance * .65, distance);
    }
    closedAt = null;
    el.card.hidden = !creature;
    if (creature) {
      renderCard();
      onSelect?.(creature);
    }
  }

  function renderCard() {
    if (!selected) return;
    const def = SPECIES[selected.cls] ?? SPECIES.tcpOther;
    const flow = selected.flow ?? {};
    el.swatch.style.color = def.css;
    el.creature.textContent = selected.group.userData.specimen ?? def.creature;
    el.cls.textContent = def.label;
    el.proc.textContent = flow.proc ?? '—';
    el.proc.title = flow.procRaw && flow.procRaw !== flow.proc ? flow.procRaw : '';
    el.service.textContent = flow.service ?? '—';
    el.remote.textContent = flow.remote ?? 'unknown destination';
    el.rateIn.textContent = formatRate(flow.inBps ?? 0);
    el.rateOut.textContent = formatRate(flow.outBps ?? 0);
    el.state.textContent = selected.cls === 'listener' ? 'listening'
      : selected.dying ? 'connection closed' : 'live';
    el.state.dataset.live = selected.dying ? 'closed' : 'live';
    drawSpark();
  }

  function drawSpark() {
    const ctx = el.spark.getContext('2d');
    const { width: w, height: h } = el.spark;
    ctx.clearRect(0, 0, w, h);
    const hist = histories.get(selected?.id) ?? [];
    if (hist.length < 2) return;
    const peak = Math.max(...hist.map((p) => p.in + p.out), 1);
    const def = SPECIES[selected.cls] ?? SPECIES.tcpOther;
    ctx.beginPath();
    hist.forEach((p, i) => {
      const x = (i / (hist.length - 1)) * (w - 2) + 1;
      const y = h - 2 - ((p.in + p.out) / peak) * (h - 6);
      i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
    });
    ctx.strokeStyle = def.css;
    ctx.lineWidth = 1.6;
    ctx.stroke();
    ctx.lineTo(w - 1, h - 1);
    ctx.lineTo(1, h - 1);
    ctx.closePath();
    ctx.fillStyle = def.css + '22';
    ctx.fill();
  }

  renderer.domElement.addEventListener('click', (e) => {
    const hit = creatureAt(e.clientX, e.clientY);
    select(hit); // clicking open water deselects
  });
  el.close?.addEventListener('click', () => select(null));

  controls.addEventListener('start', () => {
    if(selected) select(null);
    restoring=false;
  });

  // ---- keyboard ----

  addEventListener('keydown', (e) => {
    // Same body guard the Space and P shortcuts use in app.js — a future
    // text field (or the focused legend rows today) shouldn't have its
    // keystrokes stolen by a global shortcut.
    if (e.target !== document.body) return;
    if (e.key === 'Escape') select(null);
    if (e.key === 'h' || e.key === 'H') {
      document.body.classList.toggle('photo');
    }
  });

  return {
    selectFlow: (id) => { const c = reef.creatures.get(id); if(c && !c.dying && c.group.visible) select(c); },
    isFollowing: () => !!selected || restoring,
    clearSelection: () => select(null),
    onSample() {
      if (!selected) return;
      if (!selected.group.visible) { select(null); return; }
      // A creature can come back from dying (fish.js's revive path: rewind
      // past a dropout, then catch back up to live). Without clearing the
      // timestamp, the card would still auto-close three seconds after the
      // ORIGINAL dropout even though the connection is demonstrably open.
      if (!selected.dying) closedAt = null;
      if (selected.dying && closedAt == null) closedAt = performance.now();
      if (closedAt && performance.now() - closedAt > CLOSED_LINGER_MS) {
        select(null);
        return;
      }
      renderCard();
    },
    update(dt) {
      // A hovered creature that starts dying drops out of raycasting
      // (creatureAt filters !c.dying), but without this it would keep its
      // stale hovered flag — and the lift/ripple/chip with it — until the
      // clear timer catches up. Catch it every frame instead.
      if (hovered?.dying) {
        setHovered(null);
        el.chip.hidden = true;
      }
      // Poll the raycast on this cadence unconditionally — NOT gated on
      // pointer movement. A gate here was the round-1 bug: with the mouse
      // frozen (whether genuinely still hovering, or having just flicked
      // off to open water), no further raycasts ever ran, so a stale
      // `hovered` — and its lift/ripple — could stick indefinitely. Running
      // this every ~90ms regardless keeps `hovered` (and the chip's live
      // rate, which refreshHover() also rebuilds on every hit) honest
      // whether or not the cursor is moving, and it's cheap enough (one
      // raycast against the creature roots) to run continuously.
      hoverAcc += dt;
      if (hoverAcc >= HOVER_INTERVAL) {
        hoverAcc = 0;
        refreshHover();
      }
      if(restoring) {
        const k=1-Math.exp(-dt*3);
        camera.position.lerp(savedPosition,k);controls.target.lerp(savedTarget,k);
        if(camera.position.distanceTo(savedPosition)<.02 && controls.target.distanceTo(savedTarget)<.02) restoring=false;
      }
      if (selected) {
        if (selected.dead) {
          select(null);
        } else {
          const k = 1 - Math.exp(-dt * 3);
          controls.target.lerp(selected.group.position, k);
          followPosition.copy(selected.group.position).add(followOffset);
          camera.position.lerp(followPosition, k);
        }
      }
    },
  };
}
