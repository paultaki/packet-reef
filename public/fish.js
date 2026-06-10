// Creature lifecycle + swimming behavior. Each Creature is bound to one
// real network flow (by stable flow id); the Reef keeps the population in
// lockstep with the server's snapshot every second.

import * as THREE from 'three';
import { SPECIES, buildCreature } from './species.js';

const BOUNDS_X = 36;
const Z_RANGE = [-15, 7];
const CAP = 150;
const SCHOOLING = { https: 0.55, dns: 0.5, tcpOther: 0.45, http: 0.3 };
const ANCHORED = new Set(['local']);

const lerpAngle = (a, b, k) => {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * k;
};
const rand = (lo, hi) => lo + Math.random() * (hi - lo);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

function makeTagSprite(text) {
  const canvas = document.createElement('canvas');
  canvas.width = 512; canvas.height = 96;
  const ctx = canvas.getContext('2d');
  ctx.font = '600 32px "Space Grotesk", system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.shadowColor = 'rgba(2, 20, 32, 0.9)';
  ctx.shadowBlur = 12;
  ctx.fillStyle = 'rgba(232, 246, 255, 0.95)';
  ctx.fillText(text.slice(0, 26), 256, 48);
  const tex = new THREE.CanvasTexture(canvas);
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
  sprite.scale.set(7, 1.3, 1);
  return sprite;
}

function sizeFactor(bps) {
  return clamp(0.75 + 0.16 * Math.log10(1 + bps / 400), 0.7, 2.3);
}

class Creature {
  constructor(flow, scene) {
    this.id = flow.id;
    this.cls = flow.cls;
    this.def = SPECIES[flow.cls] ?? SPECIES.tcpOther;
    this.group = buildCreature(flow.cls);
    this.phase = Math.random() * Math.PI * 2;
    this.wanderBase = rand(0, Math.PI * 2);
    this.jitter = new THREE.Vector3(rand(-3.5, 3.5), rand(-1.2, 1.2), rand(-3.5, 3.5));
    this.dir = 0;
    this.bps = 0;
    this.yaw = rand(0, Math.PI * 2);
    this.dying = false;
    this.dead = false;
    this.targetScale = this.def.scale;

    this.updateFromFlow(flow);
    const [yLo, yHi] = this.def.depth;
    const x = this.dir >= 0 ? rand(-BOUNDS_X, -BOUNDS_X * 0.45) : rand(BOUNDS_X * 0.45, BOUNDS_X);
    this.group.position.set(
      this.dir === 0 ? rand(-22, 22) : x,
      rand(yLo, yHi),
      rand(Z_RANGE[0], Z_RANGE[1])
    );
    // Anchored species hold station near a kelp column (kelp grows at
    // x = -30 + i*10 in ocean.js; snap to that grid so they look at home).
    this.anchorX = ANCHORED.has(this.cls)
      ? -30 + Math.round(rand(0, 6)) * 10 + rand(-2, 2)
      : null;
    if (this.anchorX != null) this.group.position.x = this.anchorX;
    this.group.scale.setScalar(0.01);

    if (flow.cls === 'bigflow' && flow.proc) {
      this.tag = makeTagSprite(flow.proc);
      this.tag.position.y = 2.6;
      this.group.add(this.tag);
    }
    scene.add(this.group);
  }

  updateFromFlow(flow) {
    this.bps = flow.inBps + flow.outBps;
    // Direction of the creature = dominant direction of the flow right now.
    if (flow.inBps > flow.outBps * 1.3) this.dir = 1;
    else if (flow.outBps > flow.inBps * 1.3) this.dir = -1;
    else this.dir = 0;
    this.targetScale = this.def.scale * sizeFactor(this.bps);
  }

  die() { this.dying = true; }

  // Per-species idle animation; returns a speed multiplier (squid jets).
  animate(dt, t) {
    const a = this.group.userData.anim ?? {};
    const rate = a.rate ?? 1;
    const ph = this.phase;
    const base = (mesh, axis) => {
      const key = `base_${axis}`;
      mesh.userData[key] ??= mesh.rotation[axis];
      return mesh.userData[key];
    };
    switch (a.style) {
      case 'wiggle':
        a.tail.rotation.y = base(a.tail, 'y') + Math.sin(t * 6 * rate + ph) * 0.55;
        this.group.rotation.z = Math.sin(t * 2.2 * rate + ph) * 0.05;
        break;
      case 'undulate':
        for (let i = 0; i < a.segments.length; i++) {
          a.segments[i].position.z = Math.sin(t * 3.6 + ph + i * 0.75) * 0.085 * i;
        }
        break;
      case 'pulse': {
        const p = Math.sin(t * 2 + ph);
        a.dome.scale.y = 0.7 + 0.18 * p;
        for (let i = 0; i < a.tentacles.length; i++) {
          a.tentacles[i].rotation.x = Math.sin(t * 1.4 + ph + i) * 0.18;
        }
        this.group.position.y += p * 0.35 * dt;
        break;
      }
      case 'bob':
        this.group.rotation.z = Math.sin(t * 1.6 + ph) * 0.12;
        a.fin.rotation.y = Math.sin(t * 9 + ph) * 0.5;
        break;
      case 'flap': {
        const f = Math.sin(t * 1.9 + ph) * 0.42;
        a.wings[0].rotation.x = f;
        a.wings[1].rotation.x = -f;
        break;
      }
      case 'paddle':
        for (let i = 0; i < a.flippers.length; i++) {
          a.flippers[i].rotation.z = base(a.flippers[i], 'z') + Math.sin(t * 2.4 + ph + i * 1.6) * 0.35;
        }
        break;
      case 'tangle':
        for (let i = 0; i < a.arms.length; i++) {
          a.arms[i].rotation.x = base(a.arms[i], 'x') + Math.sin(t * 1.3 + ph + i) * 0.22;
        }
        break;
      case 'jet': {
        const j = Math.max(0, Math.sin(t * 2.1 + ph));
        for (const tc of a.tentacles) tc.scale.y = 0.7 + 0.3 * (1 - j);
        return 0.35 + j * j * 1.7;
      }
    }
    return 1;
  }

  update(dt, t, centroid, motion) {
    const g = this.group;

    if (this.dying) {
      const s = g.scale.x * (1 - dt * 3.2);
      g.scale.setScalar(s);
      if (s < 0.02) this.dead = true;
      return;
    }

    const speedMul = this.animate(dt, t) * motion;
    const scl = THREE.MathUtils.lerp(g.scale.x, this.targetScale, dt * 2.5);
    g.scale.setScalar(Math.max(0.01, scl));

    // Heading: downloads → +x, uploads → -x, balanced flows meander.
    const targetYaw = this.dir === 1 ? 0
      : this.dir === -1 ? Math.PI
      : this.wanderBase + Math.sin(t * 0.1 + this.phase) * 1.5;
    this.yaw = lerpAngle(this.yaw, targetYaw, dt * 1.6);
    g.rotation.y = this.yaw;

    // Activity makes a creature visibly faster (capped at ~2x).
    const rateBoost = 0.7 + Math.min(this.bps / 250_000, 1) * 1.3;
    const speed = this.def.speed * speedMul * rateBoost * motion;
    g.position.x += Math.cos(this.yaw) * speed * dt;
    g.position.z += -Math.sin(this.yaw) * speed * 0.55 * dt;

    // Depth band + gentle bob.
    const [yLo, yHi] = this.def.depth;
    g.position.y += Math.sin(t * 0.7 + this.phase) * 0.25 * dt;
    if (g.position.y < yLo || g.position.y > yHi) {
      g.position.y = THREE.MathUtils.lerp(g.position.y, (yLo + yHi) / 2, dt * 0.8);
    }
    g.position.z = clamp(g.position.z, Z_RANGE[0], Z_RANGE[1]);

    // Schooling pull toward class centroid (offset per fish so they shoal).
    const s = SCHOOLING[this.cls];
    if (s && centroid) {
      g.position.x += (centroid.x + this.jitter.x - g.position.x) * s * 0.35 * dt;
      g.position.z += (centroid.z + this.jitter.z - g.position.z) * s * 0.35 * dt;
      g.position.y += (centroid.y + this.jitter.y - g.position.y) * s * 0.2 * dt;
    }

    // Seahorses hold station near their kelp.
    if (this.anchorX != null) {
      g.position.x = THREE.MathUtils.lerp(g.position.x, this.anchorX, dt * 1.2);
    }

    // Wrap at the fog line.
    if (g.position.x > BOUNDS_X) g.position.x = -BOUNDS_X + 0.5;
    if (g.position.x < -BOUNDS_X) g.position.x = BOUNDS_X - 0.5;
  }

  dispose(scene) {
    scene.remove(this.group);
    const seen = new Set();
    this.group.traverse((o) => {
      if (o.isSprite) {
        o.material.map?.dispose();
        o.material.dispose();
      } else if (o.isMesh && o.geometry?.attributes && !seen.has(o.geometry)) {
        // Only dispose per-creature geometry (manta wings); shared unit
        // primitives in the species cache must survive.
        if (o.userData.ownGeo) { o.geometry.dispose(); seen.add(o.geometry); }
      }
    });
  }
}

export class Reef {
  constructor(scene) {
    this.scene = scene;
    this.creatures = new Map();
    this.centroids = new Map();
    this.motion = 1; // reduced-motion sets this to ~0.35
  }

  applySnapshot(snap) {
    const present = new Set();
    for (const flow of snap.flows) {
      present.add(flow.id);
      const existing = this.creatures.get(flow.id);
      if (existing && !existing.dying && existing.cls !== flow.cls) {
        // Class changed (whale-shark promotion/demotion): swap the body.
        existing.die();
        this.creatures.set(flow.id + ':old' + Math.random(), existing);
        this.creatures.delete(flow.id);
      }
      const current = this.creatures.get(flow.id);
      if (current) {
        current.updateFromFlow(flow);
      } else if (this.creatures.size < CAP) {
        this.creatures.set(flow.id, new Creature(flow, this.scene));
      }
    }
    for (const [id, c] of this.creatures) {
      if (!present.has(id) && !c.dying) c.die();
    }
  }

  update(dt, t) {
    // Class centroids for schooling.
    const sums = new Map();
    for (const c of this.creatures.values()) {
      if (c.dying || !(c.cls in SCHOOLING)) continue;
      const e = sums.get(c.cls) ?? { x: 0, y: 0, z: 0, n: 0 };
      e.x += c.group.position.x; e.y += c.group.position.y; e.z += c.group.position.z; e.n++;
      sums.set(c.cls, e);
    }
    this.centroids.clear();
    for (const [cls, e] of sums) {
      this.centroids.set(cls, { x: e.x / e.n, y: e.y / e.n, z: e.z / e.n });
    }

    const dead = [];
    for (const [id, c] of this.creatures) {
      c.update(dt, t, this.centroids.get(c.cls), this.motion);
      if (c.dead) dead.push(id);
    }
    for (const id of dead) {
      this.creatures.get(id).dispose(this.scene);
      this.creatures.delete(id);
    }
  }

  population() {
    const counts = {};
    for (const c of this.creatures.values()) {
      if (!c.dying) counts[c.cls] = (counts[c.cls] ?? 0) + 1;
    }
    return counts;
  }
}
