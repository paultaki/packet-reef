// Creature lifecycle + swimming behavior. Each Creature is bound to one
// real network flow (by stable flow id); the Reef keeps the population in
// lockstep with the server's snapshot every second.

import * as THREE from 'three';
import { SPECIES, buildCreature, isGhosted } from './species.js';
import { accessoryFor, headExtent } from './accessories.js';
import { matchesApp } from './app-filter.js';
import { animateSoftCreature } from './soft-creatures.js';
import { animateFish } from './fish-anatomy.js';

const BOUNDS_X = 36;
const Z_RANGE = [-15, 7];
const CAP = 150;
const SCHOOLING = { https: 0.55, dns: 0.5, tcpOther: 0.45, http: 0.3 };
const viewFrustum = new THREE.Frustum();
const viewMatrix = new THREE.Matrix4();
const bodySphere = new THREE.Sphere();

// Shortest signed angular distance from a to b, in (-PI, PI] — shared by
// the heading lerp below and the banking yaw-rate calc in update().
const angleDelta = (a, b) => {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
};
const lerpAngle = (a, b, k) => a + angleDelta(a, b) * k;
const rand = (lo, hi) => lo + Math.random() * (hi - lo);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

const GLYPH_INTERVAL = 2.5; // seconds between accessory particle emits
const _glyphWorld = new THREE.Vector3(); // scratch, reused across creatures

// Browsers are a vehicle, not the story — when we know the service running
// inside one, that's what a person recognizes ("YouTube" beats "Google
// Chrome" as the headline). Everything else keeps proc first, service
// second, since the app itself usually *is* the story (Slack, Spotify...).
const SERVICE_FIRST_PROCS = new Set([
  'Safari', 'Google Chrome', 'Firefox', 'Arc', 'Brave Browser', 'Microsoft Edge', 'Chromium',
]);

// Whale name tag: only bigflow creatures ever call this (see setTag call
// sites below), so it's free to take a richer signature than the plain
// single-string tag a smaller fish would need. Larger type + a rounded-pill
// backdrop keep it readable at cinematic distance; the highlighted segment
// renders in the species color so the more recognizable half reads at a
// glance instead of as one flat string.
function makeTagSprite(proc, service, serviceColor) {
  const canvas = document.createElement('canvas');
  canvas.width = 640; canvas.height = 128;
  const ctx = canvas.getContext('2d');
  const w = canvas.width, h = canvas.height;
  ctx.font = '600 40px "Space Grotesk", system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';

  // "YouTube · Google Chrome" beats "Google Chrome · YouTube" — the
  // service is the story when the process is just the browser it's
  // running in. Everything else keeps proc first.
  const serviceLeads = service && SERVICE_FIRST_PROCS.has(proc);
  const leadText = (serviceLeads ? service : proc).slice(0, 18);
  const sepText = service ? '  ·  ' : '';
  const trailText = service ? (serviceLeads ? proc : service).slice(0, 20) : '';
  const leadW = ctx.measureText(leadText).width;
  const sepW = sepText ? ctx.measureText(sepText).width : 0;
  const trailW = trailText ? ctx.measureText(trailText).width : 0;
  const totalTextW = leadW + sepW + trailW;

  // Rounded-pill backdrop, sized to the text with breathing room.
  const padX = 30, padY = 14;
  const pillW = Math.min(w - 8, totalTextW + padX * 2);
  const pillH = h - padY * 2;
  const pillX = (w - pillW) / 2;
  const pillY = (h - pillH) / 2;
  const r = pillH / 2;
  ctx.fillStyle = 'rgba(4, 24, 38, 0.55)';
  ctx.beginPath();
  ctx.moveTo(pillX + r, pillY);
  ctx.arcTo(pillX + pillW, pillY, pillX + pillW, pillY + pillH, r);
  ctx.arcTo(pillX + pillW, pillY + pillH, pillX, pillY + pillH, r);
  ctx.arcTo(pillX, pillY + pillH, pillX, pillY, r);
  ctx.arcTo(pillX, pillY, pillX + pillW, pillY, r);
  ctx.closePath();
  ctx.fill();

  const PLAIN = 'rgba(232, 246, 255, 0.97)';
  let x = (w - totalTextW) / 2;
  const y = h / 2;
  ctx.shadowColor = 'rgba(2, 20, 32, 0.9)';
  ctx.shadowBlur = 10;
  // The service segment always gets the species color, whichever position
  // it's drawn in — proc stays plain white either way.
  ctx.fillStyle = serviceLeads ? (serviceColor ?? PLAIN) : PLAIN;
  ctx.fillText(leadText, x, y);
  x += leadW;
  if (trailText) {
    ctx.fillStyle = 'rgba(214, 228, 236, 0.85)';
    ctx.fillText(sepText, x, y);
    x += sepW;
    ctx.fillStyle = serviceLeads ? PLAIN : (serviceColor ?? PLAIN);
    ctx.fillText(trailText, x, y);
  }

  const tex = new THREE.CanvasTexture(canvas);
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
  sprite.scale.set(8.5, 1.7, 1);
  return sprite;
}

function sizeFactor(bps) {
  return clamp(0.75 + 0.16 * Math.log10(1 + bps / 400), 0.7, 2.3);
}

class Creature {
  constructor(flow, scene, fx) {
    this.fx = fx;
    this.id = flow.id;
    this.cls = flow.cls;
    this.def = SPECIES[flow.cls] ?? SPECIES.tcpOther;
    this.group = buildCreature(flow.cls, flow.id);
    let seed=2166136261;
    for(const ch of String(flow.id)) seed=Math.imul(seed^ch.charCodeAt(0),16777619)>>>0;
    this.individualSize=.62+(seed%1000)/1000*.72;
    this.cruisePace=.75+((seed>>>10)%1000)/1000*.55;
    this.beatRate=.8+((seed>>>20)%1000)/1000*.45;
    this.phase = Math.random() * Math.PI * 2;
    this.wanderBase = rand(0, Math.PI * 2);
    this.jitter = new THREE.Vector3(rand(-3.5, 3.5), rand(-1.2, 1.2), rand(-3.5, 3.5));
    this.dir = Math.random() < 0.5 ? -1 : 1;
    this.bps = 0;
    this.dying = false;
    this.dead = false;
    this.targetScale = this.def.scale;
    this.accessory = null; // { meshes, headX, glyph, glyphColor, glyphAcc } once identified
    // Hover/selection legibility (interact.js owns these booleans; this
    // Creature owns the lerp/ripple mechanics, same split as the icmp puff).
    this.hovered = false;
    this.hoverK = 0;
    this._wasHovered = false;
    this.selected = false;
    this.selK = 0;
    this.selRippleT = 0;
    // Star-of-the-show entrance: for the first ~1.2s after a bigflow
    // promotion, the scale-in lerp runs hot so the whale snaps into
    // presence instead of just eventually growing like everything else.
    this.heroEntranceT = flow.cls === 'bigflow' ? 0 : null;

    this.group.userData.creature = this; // raycast → creature lookup
    this.updateFromFlow(flow);
    this.yaw = this.dir === 1 ? 0 : Math.PI;
    const [yLo, yHi] = this.def.depth;
    const x = this.dir >= 0 ? rand(-BOUNDS_X, -BOUNDS_X * 0.45) : rand(BOUNDS_X * 0.45, BOUNDS_X);
    this.group.position.set(
      this.dir === 0 ? rand(-22, 22) : x,
      rand(yLo, yHi),
      rand(Z_RANGE[0], Z_RANGE[1])
    );
    this.anchorX = null;
    this.group.scale.setScalar(0.01);

    if (flow.cls === 'bigflow' && flow.proc) {
      this.setTag(flow.proc, flow.service);
    }
    scene.add(this.group);

    if (flow.cls === 'bigflow') {
      // Entrance moment: the promotion to whale shark is an event, not a
      // stat change — a big bubble bloom and a triple ripple pulse so it
      // reads as an arrival even out of the corner of your eye. fx.ripple
      // is instant, so the "triple" is staggered via setTimeout reading
      // the group's live position each time (which also means each pulse
      // lands wherever the whale actually is a beat later, not a fixed
      // offset — free realism from a moving target).
      const pos = this.group.position;
      const hex = this.def.hex;
      fx?.emitBubbles(pos, 20, { spread: 2.2, rise: 2.0, sizeMul: 1.8 });
      fx?.ripple(pos, hex);
      setTimeout(() => { if(!this.dead && this.group.visible) fx?.ripple(pos, hex); }, 150);
      setTimeout(() => { if(!this.dead && this.group.visible) fx?.ripple(pos, hex); }, 300);
    } else {
      // Arrival: a soft ripple in the water where the new flow appeared.
      fx?.ripple(this.group.position, this.def.hex);
      fx?.emitBubbles(this.group.position, 3, { spread: 0.5 });
    }
  }

  // Whale name tags refresh when reverse-DNS identifies the service a
  // moment after promotion ("Google Chrome" → "Google Chrome · YouTube").
  setTag(proc, service) {
    const key = service ? `${proc}·${service}` : proc;
    if (key === this.tagText) return;
    this.tagText = key;
    if (this.tag) {
      this.group.remove(this.tag);
      this.tag.material.map?.dispose();
      this.tag.material.dispose();
    }
    this.tag = makeTagSprite(proc, service, this.def.css);
    this.tag.position.y = 2.6;
    this.group.add(this.tag);
  }

  updateFromFlow(flow) {
    if (this.dying) {
      // Revive: the flow reappeared (e.g. rewind-then-resume marked this
      // creature dying because it was absent from a replayed snapshot,
      // then it turned back up once we caught back up to live — the
      // connection never actually closed). `dying` is otherwise a
      // one-way ratchet toward dispose()+respawn, so without this the
      // fish fades out and comes back as a brand-new creature with a
      // fresh entrance animation even though nothing really happened.
      // Sync `scl` to the current (already-shrunk, mid-fade) visual scale
      // first so update()'s grow-back lerp eases up from where the fish
      // visually is right now, not from a stale pre-dying memory — a
      // smooth regrow instead of a pop back to full size. (Doesn't
      // handle reviving into a *different* species — that's the rarer
      // "died, then also changed class before reappearing" case, already
      // covered by the separate class-change swap path in applySnapshot
      // for creatures that are still alive when the class changes.)
      this.dying = false;
      this.dead = false;
      this.scl = this.group.scale.x;
    }
    this.flow = flow; // kept for the inspector
    // Service accessory: attaches once, the first time the flow's service
    // (or friendly proc name — see accessoryFor's doc comment) matches the
    // table. Services don't un-resolve mid-flow, so there's no detach path;
    // dispose() below tears it down along with the rest of the creature.
    if (!this.accessory) {
      const acc = accessoryFor(flow.service, flow.proc);
      if (acc) {
        const headX = headExtent(this.group);
        const meshes = acc.build(this.group, headX, this.def.scale);
        this.accessory = { meshes, headX, glyph: acc.glyph, glyphColor: acc.glyphColor, glyphAcc: 0 };
      }
    }
    if (this.cls === 'bigflow' && flow.proc) {
      this.setTag(flow.proc, flow.service);
    }
    this.bps = flow.inBps + flow.outBps;
    // Direction of the creature = dominant direction of the flow right now.
    if (flow.inBps > flow.outBps * 1.3) this.dir = 1;
    else if (flow.outBps > flow.inBps * 1.3) this.dir = -1;
    // Balanced or idle connections keep their last cruising direction.
    // Echo request/reply are symmetric, which would read as meandering —
    // but a terminal ping should be one purposeful courier crossing the
    // tank, so the pufferfish always swims straight through.
    if (this.cls === 'icmp') this.dir = 1;
    this.targetScale = this.def.scale * sizeFactor(this.bps) * this.individualSize;
  }

  die() {
    if (!this.dying) (this.group.visible ? this.fx : null)?.emitBubbles(this.group.position, 5, { spread: 0.4 });
    this.dying = true;
    this.exitDir = Math.cos(this.yaw) >= 0 ? 1 : -1;
  }

  // Per-species idle animation; returns a speed multiplier (squid jets).
  // speedNorm (0..1, from update()'s rateBoost) scales tail beat amplitude
  // so a fast-moving fish visibly beats harder, not just moves faster.
  animate(dt, t, speedNorm = 0) {
    const a = this.group.userData.anim ?? {};
    if(a.style?.startsWith('soft-')) return animateSoftCreature(a,t,this.phase);
    if(a.style==='spine')return animateFish(a,t,this.phase,speedNorm,this.beatRate);
    const rate = (a.rate ?? 1) * this.beatRate;
    const ph = this.phase;
    const base = (mesh, axis) => {
      const key = `base_${axis}`;
      mesh.userData[key] ??= mesh.rotation[axis];
      return mesh.userData[key];
    };
    switch (a.style) {
      case 'wiggle': {
        const coast = .6 + .4 * Math.pow(Math.sin(t * .85 + ph), 2);
        const amp = (.22 + .26 * speedNorm) * coast;
        a.tail.rotation.y = base(a.tail, 'y') + Math.sin(t * 6 * rate + ph) * amp;
        this.group.rotation.z = Math.sin(t * 2.2 * rate + ph) * 0.05;
        // Head-to-tail phase lag: the body yaws opposite the tail beat so
        // the whole fish reads as one S-curve driving the tail, not a tail
        // bolted onto a rigid hull. Runs after g.rotation.y = this.yaw is
        // set in update() (animate() is called after heading now), so this
        // adds on top of the heading instead of being overwritten by it.
        this.group.rotation.y += Math.sin(t * 6 * rate + ph + Math.PI) * 0.06;
        break;
      }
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
      case 'ray':
        for(const [root,tip,side] of [[1,2,-1],[3,4,1]]) {
          a.bones[root].rotation.x=side*Math.sin(t*1.65+ph)*.30;
          a.bones[tip].rotation.x=side*Math.sin(t*1.65+ph-.65)*.25;
        }
        break;
      case 'flap': {
        const f = Math.sin(t * 1.9 + ph) * 0.42;
        a.wings[0].rotation.x = f;
        a.wings[1].rotation.x = -f;
        break;
      }
      case 'paddle':
        for (let i = 0; i < a.flippers.length; i++) {
          a.flippers[i].rotation.y = base(a.flippers[i], 'y') + Math.sin(t * 1.65 + ph + (i%2)*.7) * (i%2?.10:.34);
          a.flippers[i].rotation.z = base(a.flippers[i], 'z') + Math.cos(t*1.65+ph) * (i%2?.05:.12);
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

  // Boids: blend the truthful direction bias (download/upload) with
  // alignment + separation from same-species flockmates so schools turn
  // together instead of merely clumping. O(n²) per class by design — `mates`
  // is one species' roster and the whole reef is bounded by CAP (150).
  flockYaw(t, mates) {
    const g = this.group;
    const meander = this.wanderBase + Math.sin(t * 0.1 + this.phase) * 1.5;
    let vx = this.dir === 1 ? 2.4 : this.dir === -1 ? -2.4 : Math.cos(meander) * 0.9;
    let vz = this.dir === 0 ? -Math.sin(meander) * 0.9 : 0;

    let ax = 0, az = 0, sx = 0, sz = 0, n = 0;
    for (const o of mates) {
      if (o === this || o.dying) continue;
      const dx = o.group.position.x - g.position.x;
      const dz = o.group.position.z - g.position.z;
      const d2 = dx * dx + dz * dz;
      if (d2 > 30) continue;
      ax += Math.cos(o.yaw);
      az += -Math.sin(o.yaw);
      n++;
      if (d2 < 2.4 && d2 > 1e-4) {
        sx -= dx / d2;
        sz -= dz / d2;
      }
    }
    if (n) {
      vx += (ax / n) * 1.1 + sx * 0.85;
      vz += (az / n) * 1.1 + sz * 0.85;
    }
    const steering = clamp(Math.atan2(-vz, Math.abs(vx)), -.3, .3);
    return this.dir === 1 ? steering : Math.PI - steering;
  }

  update(dt, t, motion, mates, frustum) {
    const g = this.group;

    // Base scale is tracked separately so the sonar puff below can layer a
    // multiplier on top without feeding back into the lerp. Hero entrance
    // runs the lerp hot for its first ~1.2s (see constructor) so the whale
    // reaches full size fast instead of drifting up like everything else.
    const scaleRate = this.heroEntranceT != null && this.heroEntranceT < 1.2 ? 4.2 : 2.5;
    if (this.heroEntranceT != null) {
      this.heroEntranceT += dt;
      if (this.heroEntranceT >= 1.2) this.heroEntranceT = null;
    }
    this.scl = THREE.MathUtils.lerp(this.scl ?? g.scale.x, this.targetScale, dt * scaleRate);
    let scl = this.scl;

    // Sonar puff: the pufferfish inflates once per echo cadence and rings
    // the water — every visible pulse is (about) one ping round-trip.
    if (this.cls === 'icmp') {
      this.echoT = (this.echoT ?? Math.random()) + dt;
      if (this.echoT >= 1.4) {
        this.echoT = 0;
        this.puffK = 1;
        (this.group.visible ? this.fx : null)?.ripple(g.position, this.def.hex);
      }
      if (this.puffK > 0) {
        scl *= 1 + 0.35 * Math.sin(Math.PI * this.puffK);
        this.puffK = Math.max(0, this.puffK - dt * 1.6);
      }
    }

    // Hover lift: +8% scale while hovered (lerped in/out), plus one soft
    // ripple the instant hover starts — not a continuous effect.
    if (this.hovered && !this._wasHovered) (this.group.visible ? this.fx : null)?.ripple(g.position, this.def.hex);
    this._wasHovered = this.hovered;
    this.hoverK = THREE.MathUtils.lerp(this.hoverK, this.hovered ? 1 : 0, dt * 6);
    scl *= 1 + 0.08 * this.hoverK;

    // Selection cue: while inspected, a persistent gentle ripple every 2s
    // plus a slight steady scale lift, so the fish the card describes never
    // gets lost in a crowd or behind the camera orbit.
    this.selK = THREE.MathUtils.lerp(this.selK, this.selected ? 1 : 0, dt * 6);
    scl *= 1 + 0.06 * this.selK;
    if (this.selected) {
      this.selRippleT += dt;
      if (this.selRippleT >= 2) {
        this.selRippleT = 0;
        (this.group.visible ? this.fx : null)?.ripple(g.position, this.def.hex);
      }
    } else {
      this.selRippleT = 0;
    }

    g.scale.setScalar(Math.max(0.01, scl));
    if (this.tag) this.tag.visible = this.hovered || this.selected;

    // Heading: downloads → +x, uploads → -x, balanced flows meander —
    // schooling species also flock (alignment + separation).
    const schools = SCHOOLING[this.cls] && mates && mates.length > 1;
    const targetYaw = this.dying ? (this.exitDir === 1 ? 0 : Math.PI) : schools ? this.flockYaw(t, mates)
      : this.dir === 1 ? 0
      : this.dir === -1 ? Math.PI
      : this.wanderBase + Math.sin(t * 0.1 + this.phase) * 1.5;
    const prevYaw = this.yaw;
    this.yaw = lerpAngle(this.yaw, targetYaw, dt * (schools ? 1.5 : 1.1));
    g.rotation.y = this.yaw;

    // Banking: free swimmers roll into turns like aircraft (rotation.x is
    // roll about the +X facing axis — untouched by the wiggle/bob styles'
    // rotation.z sway or the pulse style's position.y bob, so it composes
    // cleanly with all of them). Anchored species (seahorse), the pulse
    // (jellyfish), tangle (octopus), and coral styles are exempt — they
    // either can't yaw meaningfully or the roll reads as jitter — and so
    // is the ICMP courier, which swims a fixed straight line.
    const style = g.userData.anim?.style;
    if (this.anchorX == null && this.cls !== 'icmp' && style !== 'pulse' && style !== 'tangle' && style !== 'coral' && !style?.startsWith('soft-')) {
      const yawRate = dt > 1e-4 ? angleDelta(prevYaw, this.yaw) / dt : 0;
      const bankTarget = clamp(-yawRate * 0.35, -0.5, 0.5);
      this.bank = THREE.MathUtils.lerp(this.bank ?? 0, bankTarget, dt * 3);
      g.rotation.x = this.bank;
    }

    // Activity makes a creature visibly faster (capped at ~2x). Pings are
    // tiny by nature; exempt the courier so it actually crosses the tank.
    const rateBoost = this.cls === 'icmp'
      ? 1.25
      : 0.7 + Math.min(this.bps / 250_000, 1) * 1.3;
    // animate() runs after rateBoost so tail-beat amplitude (wiggle style)
    // can scale with how active the flow actually is right now.
    const speedNorm = clamp((rateBoost - 0.7) / 1.3, 0, 1);
    const speedMul = this.animate(dt, t, speedNorm);
    const speed = Math.max(this.dying ? 5 : 1.2, this.def.speed * speedMul * rateBoost * this.cruisePace * (.88 + .12 * Math.sin(t * .85 + this.phase))) * motion;
    g.position.x += Math.cos(this.yaw) * speed * dt;
    g.position.z += -Math.sin(this.yaw) * speed * 0.55 * dt;

    // Wake bubbles behind heavy movers (and always behind the whale).
    if (this.cls === 'bigflow' || this.bps > 150_000) {
      this.wakeAcc = (this.wakeAcc ?? 0) + dt;
      if (this.wakeAcc > 0.14) {
        this.wakeAcc = 0;
        const back = 1.1 * g.scale.x;
        (this.group.visible ? this.fx : null)?.emitBubbles({
          x: g.position.x - Math.cos(this.yaw) * back,
          y: g.position.y + 0.2,
          z: g.position.z + Math.sin(this.yaw) * back,
        }, 1, { spread: 0.18, rise: 1.1, sizeMul: this.cls === 'bigflow' ? 1.6 : 0.8 });
      }
    }

    // Accessory: hide in step with the body when the legend ghosts this
    // species (accessory materials deliberately don't join SPECIES_MATS —
    // see accessories.js — so without this they'd stay fully opaque and
    // float there next to an almost-invisible fish, which reads worse than
    // just disappearing with it). Particles are damped by the reduced-
    // motion multiplier same as everything else, and skipped outright below
    // 0.5 (covers both reduced-motion's fixed 0.35 and the near-freeze 0.05
    // used while paused) — ambient particles have no business animating
    // when the reef itself has been told to hold still, or emitting from an
    // accessory that's currently hidden.
    if (this.accessory) {
      const ghosted = isGhosted(this.cls);
      for (const mo of this.accessory.meshes) mo.visible = !ghosted;
      if (this.accessory.glyph) {
        this.accessory.glyphAcc += dt * motion;
        if (!ghosted && motion >= 0.5 && this.accessory.glyphAcc >= GLYPH_INTERVAL) {
          this.accessory.glyphAcc = 0;
          g.updateMatrixWorld();
          _glyphWorld.set(this.accessory.headX, 0.4, 0);
          g.localToWorld(_glyphWorld);
          (this.group.visible ? this.fx : null)?.emitGlyph(_glyphWorld, this.accessory.glyph, this.accessory.glyphColor);
        }
      }
    }

    // Sea turtles surface for air now and then (NTP keeps time; turtles
    // keep breathing schedules).
    if (this.cls === 'ntp') {
      this.breath = (this.breath ?? rand(20, 50)) - dt;
      if (this.breath <= 0) this.surfacing = true;
      if (this.surfacing) {
        g.position.y += (13.4 - g.position.y) * dt * 0.5;
        if (g.position.y > 12.6) {
          (this.group.visible ? this.fx : null)?.emitBubbles(g.position, 8, { rise: 2.4, spread: 0.6 });
          this.surfacing = false;
          this.breath = rand(45, 90);
        }
      }
    }

    // Depth band + gentle bob.
    const [yLo, yHi] = this.def.depth;
    g.position.y += Math.sin(t * .42 + this.phase) * .20 * this.cruisePace * dt;
    if (!this.surfacing && (g.position.y < yLo || g.position.y > yHi)) {
      g.position.y = THREE.MathUtils.lerp(g.position.y, (yLo + yHi) / 2, dt * 0.8);
    }
    g.position.z = clamp(g.position.z, Z_RANGE[0], Z_RANGE[1]);

    // Only recycle beyond the tank AND outside the camera, including a
    // generous body radius. Closed flows cruise out at full size.
    bodySphere.center.copy(g.position);
    bodySphere.radius = Math.max(4, g.scale.x * 9);
    const outside = !frustum || !frustum.intersectsSphere(bodySphere);
    if (Math.abs(g.position.x) > BOUNDS_X && g.position.x * Math.cos(this.yaw) > 0 && outside) {
      if (this.dying) this.dead = true;
      else {
        // Re-enter from the opposite edge, beyond the current view as well.
        g.position.x = g.position.x > 0 ? -BOUNDS_X : BOUNDS_X;
        while (frustum && frustum.intersectsSphere(bodySphere.set(g.position, Math.max(4, g.scale.x * 9)))) {
          g.position.x += g.position.x < 0 ? -8 : 8;
        }
      }
    }
  }

  dispose(scene) {
    scene.remove(this.group);
    const seen = new Set();
    this.group.traverse((o) => {
      if (o.isSkinnedMesh && !seen.has(o.skeleton)) { o.skeleton.dispose(); seen.add(o.skeleton); }
      if (o.isSprite) {
        o.material.map?.dispose();
        o.material.dispose();
        return;
      }
      if (!o.isMesh) return;
      if (o.geometry?.attributes && o.userData.ownGeo && !seen.has(o.geometry)) {
        // Only dispose per-creature geometry (manta wings); shared unit
        // primitives in the species cache must survive.
        o.geometry.dispose();
        seen.add(o.geometry);
      }
      // Accessory meshes (accessories.js) build their own per-instance
      // material but share module-level unit geometry across every
      // accessory — so only the material needs disposing here.
      if (o.userData.accessoryOwned) o.material.dispose();
    });
  }
}

export class Reef {
  constructor(scene, fx) {
    this.scene = scene;
    this.fx = fx;
    this.creatures = new Map();
    this.flocks = new Map();
    this.appFilter = null;
    this.motion = 1; // reduced-motion sets this to ~0.35
  }

  setAppFilter(name, snapshot) {
    this.appFilter = name;
    this.fx?.clear?.();
    for(const [id,c] of this.creatures) {
      if(!matchesApp(c.flow,name)) { c.dead=true; c.dispose(this.scene); this.creatures.delete(id); }
    }
    this.applySnapshot(snapshot);
  }

  applySnapshot(snap) {
    const present = new Set();
    // This is a bounded visual sample: up to 150 active + 150 departures.
    // Reclaim only offscreen departures; never pop a visible fish to admit
    // another one. New flows retry on the next snapshot if all slots are full.
    for (const [id, c] of this.creatures) {
      bodySphere.set(c.group.position, Math.max(4, c.group.scale.x * 9));
      if (c.dying && this.hasCamera && !viewFrustum.intersectsSphere(bodySphere)) {
        c.dead = true;
        c.dispose(this.scene);
        this.creatures.delete(id);
      }
    }
    let alive = 0;
    for (const c of this.creatures.values()) if (!c.dying) alive++;

    for (const flow of snap.flows) {
      present.add(flow.id);
      const existing = this.creatures.get(flow.id);
      if (existing && existing.cls !== flow.cls) {
        // Class changed (whale-shark promotion/demotion): swap the body.
        // This also runs for a DYING creature whose flow reappears under a
        // new class (rewind past its dropout, then forward again).
        // updateFromFlow's revive path can only bring a fish back as its
        // original species, so reviving in place there would leave, e.g.,
        // an HTTPS reef tang carrying whale-shark stats and no name tag.
        if (!existing.dying) alive--;
        existing.die();
        this.creatures.set(flow.id + ':old' + Math.random(), existing);
        this.creatures.delete(flow.id);
      }
      const current = this.creatures.get(flow.id);
      if (current) {
        if (current.dying) alive++; // updateFromFlow revives it on the next line
        current.updateFromFlow(flow);
      } else if (alive < CAP && this.creatures.size < CAP * 2 && matchesApp(flow,this.appFilter)) {
        this.creatures.set(flow.id, new Creature(flow, this.scene, this.fx));
        alive++;
      }
    }
    for (const [id, c] of this.creatures) {
      if (!present.has(id) && !c.dying) c.die();
    }
  }

  update(dt, t, camera) {
    if (camera) {
      this.hasCamera = true;
      camera.updateMatrixWorld();
      viewMatrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      viewFrustum.setFromProjectionMatrix(viewMatrix);
    }
    // Local flock rosters. No global attraction that stalls lateral travel.
    this.flocks.clear();
    for (const c of this.creatures.values()) {
      if (c.dying || !(c.cls in SCHOOLING)) continue;
      if (!this.flocks.has(c.cls)) this.flocks.set(c.cls, []);
      this.flocks.get(c.cls).push(c);
    }
    const dead = [];
    for (const [id, c] of this.creatures) {
      c.update(dt, t, this.motion, this.flocks.get(c.cls), camera ? viewFrustum : null);
      if (c.dead) dead.push(id);
    }
    for (const id of dead) {
      this.creatures.get(id).dispose(this.scene);
      this.creatures.delete(id);
    }

    // Coral breathes gently.
    if (this.corals) {
      for (const coral of this.corals.values()) {
        coral.group.scale.setScalar(1 + Math.sin(t * 0.9 + coral.group.position.x) * 0.025);
      }
    }
  }

  // Listening ports become coral rooted to the floor. Position is a stable
  // hash of (proc, port) so each server always grows in the same spot.
  applyListeners(listeners = []) {
    if (!this.corals) this.corals = new Map();
    const present = new Set();
    for (const l of listeners) {
      const key = `${l.proc}|${l.port}`;
      present.add(key);
      if (this.corals.has(key)) continue;
      let h = 0;
      for (const ch of key) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
      const group = buildCreature('listener');
      group.position.set(
        -32 + (h % 64) + ((h >> 8) % 5) * 0.4,
        -12,
        -13.5 + ((h >> 6) % 70) / 10
      );
      group.rotation.y = (h % 628) / 100;
      // Minimal creature-shaped record so the inspector can identify it.
      const pseudo = {
        id: `listen-${h.toString(36)}`,
        cls: 'listener',
        flow: { proc: l.proc, remote: `port ${l.port} · waiting for connections`, inBps: 0, outBps: 0 },
        group,
        dying: false,
        dead: false,
      };
      group.userData.creature = pseudo;
      this.scene.add(group);
      this.corals.set(key, pseudo);
      group.visible = matchesApp(pseudo.flow, this.appFilter);
      if(group.visible) this.fx?.emitBubbles(group.position, 2, { spread: 0.4, rise: 0.8 });
    }
    for (const [key, coral] of this.corals) {
      if (!present.has(key)) {
        // Mark it dead before detaching: the inspector's camera-follow
        // lerps toward `selected.group.position` every frame and only
        // releases on `selected.dead`, so a selected coral that vanishes
        // (a rewind to before its listener existed, a server shutting down)
        // would otherwise leave the camera tracking a detached group
        // forever.
        coral.dead = true;
        this.scene.remove(coral.group);
        this.corals.delete(key);
      }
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
