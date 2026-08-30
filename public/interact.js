// Interaction layer: hover identification, click-to-inspect with camera
// follow, and keyboard shortcuts. Turns the aquarium into an instrument —
// every creature can answer "who are you?"

import * as THREE from 'three';
import { SPECIES } from './species.js';
import { formatRate } from './hud.js';

const HOVER_INTERVAL = 0.09;
const CLOSED_LINGER_MS = 3000;

export function createInteraction({ camera, controls, reef, histories, renderer, onSelect }) {
  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  let pointerDirty = false;
  let hoverAcc = 0;
  let hovered = null;
  let selected = null;
  let closedAt = null;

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
    for (const c of reef.creatures.values()) if (!c.dying) roots.push(c.group);
    if (reef.corals) for (const c of reef.corals.values()) roots.push(c.group);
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
    pointerDirty = true;
    if (el.chip && !el.chip.hidden) {
      el.chip.style.transform = `translate(${e.clientX + 14}px, ${e.clientY + 10}px)`;
    }
  });

  function refreshHover() {
    hovered = creatureAt(lastMove.x, lastMove.y);
    renderer.domElement.style.cursor = hovered ? 'pointer' : '';
    if (hovered) {
      const def = SPECIES[hovered.cls] ?? SPECIES.tcpOther;
      const who = hovered.flow?.service ?? hovered.flow?.proc ?? '';
      el.chip.textContent = `${def.creature} · ${who}`;
      el.chip.style.setProperty('--chip-color', def.css);
      el.chip.hidden = false;
      el.chip.style.transform = `translate(${lastMove.x + 14}px, ${lastMove.y + 10}px)`;
    } else {
      el.chip.hidden = true;
    }
  }

  // ---- selection ----

  function select(creature) {
    selected = creature;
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
    el.creature.textContent = def.creature;
    el.cls.textContent = def.label;
    el.proc.textContent = flow.proc ?? '—';
    el.service.textContent = flow.service ?? '—';
    el.remote.textContent = flow.remote ?? 'local broadcast';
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

  // ---- keyboard ----

  addEventListener('keydown', (e) => {
    if (e.key === 'Escape') select(null);
    if (e.key === 'h' || e.key === 'H') {
      document.body.classList.toggle('photo');
    }
  });

  return {
    isFollowing: () => !!selected,
    clearSelection: () => select(null),
    onSample() {
      if (!selected) return;
      if (selected.dying && closedAt == null) closedAt = performance.now();
      if (closedAt && performance.now() - closedAt > CLOSED_LINGER_MS) {
        select(null);
        return;
      }
      renderCard();
    },
    update(dt) {
      hoverAcc += dt;
      if (pointerDirty && hoverAcc >= HOVER_INTERVAL) {
        hoverAcc = 0;
        pointerDirty = false;
        refreshHover();
      }
      if (selected) {
        if (selected.dead) {
          select(null);
        } else {
          controls.target.lerp(selected.group.position, Math.min(1, dt * 2.8));
        }
      }
    },
  };
}
