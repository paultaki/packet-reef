// Reactive effects: a pooled bubble system (wakes, exhales, despawn pops)
// and spawn ripples. The water finally reacts to the creatures in it.

import * as THREE from 'three';

const BUBBLE_POOL = 240;
const RIPPLE_POOL = 10;
const RIPPLE_LIFE = 0.9;
const GLYPH_POOL = 24;
const GLYPH_LIFE = 2; // seconds
const GLYPH_RISE = 1.5; // units, over GLYPH_LIFE

// Whale-shark spotlight: a soft cone from above + a floor pool of light,
// both tracking the promoted flow's creature. FLOOR_Y mirrors ocean.js's
// seafloor constant (kept separate rather than imported — fx.js has no
// other dependency on ocean.js and the value is stable set-dressing, not
// shared state).
const SPOTLIGHT_APEX_Y = 14;
const SPOTLIGHT_HEIGHT = 20;
const SPOTLIGHT_FLOOR_Y = -12 + 0.25;
const SPOTLIGHT_TRACK_RATE = 0.8; // lerp lag, per second — a title, not a snap-to

function bubbleMaterial() {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */ `
      attribute float aLife;
      attribute float aSize;
      varying float vLife;
      void main() {
        vLife = aLife;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = aSize * (130.0 / -mv.z) * (0.5 + 0.5 * aLife);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      varying float vLife;
      void main() {
        vec2 uv = gl_PointCoord * 2.0 - 1.0;
        float d = dot(uv, uv);
        if (d > 1.0 || vLife <= 0.0) discard;
        float ring = smoothstep(1.0, 0.5, d);
        gl_FragColor = vec4(vec3(0.72, 0.9, 1.0), ring * vLife * 0.7);
      }`,
  });
}

// Soft radial falloff for the floor light pool — a canvas gradient is far
// cheaper than a shader for a single static texture reused every frame.
let poolTex = null;
function floorPoolTexture() {
  if (poolTex) return poolTex;
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, 'rgba(255,255,255,0.9)');
  g.addColorStop(0.55, 'rgba(206,232,255,0.4)');
  g.addColorStop(1, 'rgba(206,232,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  poolTex = new THREE.CanvasTexture(c);
  return poolTex;
}

// Glyph sprites (service accessory particles, e.g. Spotify's rising ♪) share
// one canvas texture per char+color pair — cheap to build, so cached forever
// rather than pooled/evicted; the accessory table (accessories.js) only ever
// asks for a handful of distinct char/color combos.
const glyphTexCache = new Map();
function glyphTexture(char, color) {
  const key = `${char}|${color}`;
  let tex = glyphTexCache.get(key);
  if (tex) return tex;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const ctx = c.getContext('2d');
  ctx.font = '600 44px "Space Grotesk", system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.shadowColor = color;
  ctx.shadowBlur = 10;
  ctx.fillStyle = color;
  ctx.fillText(char, 32, 34);
  tex = new THREE.CanvasTexture(c);
  glyphTexCache.set(key, tex);
  return tex;
}

export function createFx(scene) {
  // ---- bubbles ----
  const positions = new Float32Array(BUBBLE_POOL * 3);
  const life = new Float32Array(BUBBLE_POOL);
  const size = new Float32Array(BUBBLE_POOL);
  const vel = new Float32Array(BUBBLE_POOL * 3);
  const decay = new Float32Array(BUBBLE_POOL);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('aLife', new THREE.BufferAttribute(life, 1));
  geometry.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
  const points = new THREE.Points(geometry, bubbleMaterial());
  points.frustumCulled = false;
  scene.add(points);
  let cursor = 0;

  function emitBubbles(pos, count, { spread = 0.25, rise = 1.6, sizeMul = 1 } = {}) {
    for (let n = 0; n < count; n++) {
      const i = cursor;
      cursor = (cursor + 1) % BUBBLE_POOL;
      positions[i * 3] = pos.x + (Math.random() - 0.5) * spread;
      positions[i * 3 + 1] = pos.y + (Math.random() - 0.5) * spread;
      positions[i * 3 + 2] = pos.z + (Math.random() - 0.5) * spread;
      vel[i * 3] = (Math.random() - 0.5) * 0.4;
      vel[i * 3 + 1] = rise * (0.7 + Math.random() * 0.6);
      vel[i * 3 + 2] = (Math.random() - 0.5) * 0.4;
      life[i] = 1;
      decay[i] = 0.55 + Math.random() * 0.5;
      size[i] = (0.7 + Math.random() * 0.9) * sizeMul;
    }
  }

  // ---- ripples ----
  const ripples = [];
  for (let i = 0; i < RIPPLE_POOL; i++) {
    const mesh = new THREE.Mesh(
      new THREE.RingGeometry(0.82, 1, 28),
      new THREE.MeshBasicMaterial({
        color: 0xffffff, transparent: true, opacity: 0,
        blending: THREE.AdditiveBlending, depthWrite: false,
        side: THREE.DoubleSide,
      })
    );
    mesh.visible = false;
    scene.add(mesh);
    ripples.push({ mesh, age: Infinity });
  }
  let rippleCursor = 0;

  function ripple(pos, colorHex = 0xbfe9ff) {
    const r = ripples[rippleCursor];
    rippleCursor = (rippleCursor + 1) % RIPPLE_POOL;
    r.age = 0;
    r.mesh.visible = true;
    r.mesh.position.copy(pos);
    r.mesh.material.color.setHex(colorHex);
  }

  // ---- glyphs (service accessory particles: ♪ notes, etc.) ----
  const glyphs = [];
  for (let i = 0; i < GLYPH_POOL; i++) {
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true, depthWrite: false, opacity: 0 }));
    sprite.scale.set(0.55, 0.55, 1);
    sprite.visible = false;
    scene.add(sprite);
    glyphs.push({ sprite, age: Infinity, baseX: 0, baseY: 0, baseZ: 0, swayPhase: 0 });
  }
  let glyphCursor = 0;

  function emitGlyph(pos, char, cssColor) {
    const g = glyphs[glyphCursor];
    glyphCursor = (glyphCursor + 1) % GLYPH_POOL;
    g.age = 0;
    g.baseX = pos.x; g.baseY = pos.y; g.baseZ = pos.z;
    g.swayPhase = Math.random() * Math.PI * 2;
    // glyphTexture caches by (char, color), so a pooled slot re-emitting the
    // same glyph gets the identical texture back — only flag needsUpdate
    // when the map actually changed, since it forces a shader recompile.
    const tex = glyphTexture(char, cssColor);
    if (g.sprite.material.map !== tex) {
      g.sprite.material.map = tex;
      g.sprite.material.needsUpdate = true;
    }
    g.sprite.material.opacity = 1;
    g.sprite.position.set(pos.x, pos.y, pos.z);
    g.sprite.visible = true;
  }

  // ---- spotlight (one at a time — it's a title, not a decoration) ----
  let spotCone = null;
  let spotPool = null;
  let spotTarget = null; // the tracked THREE.Group, or null when cleared
  let trackX = 0;
  let trackZ = 0;

  function buildSpotlightMeshes() {
    const coneMat = new THREE.MeshBasicMaterial({
      color: 0xdcefff, transparent: true, opacity: 0.10,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
    });
    const cone = new THREE.Mesh(new THREE.ConeGeometry(6, SPOTLIGHT_HEIGHT, 28, 1, true), coneMat);
    // ConeGeometry apex sits at local +height/2 — offset so world apex = SPOTLIGHT_APEX_Y.
    cone.position.y = SPOTLIGHT_APEX_Y - SPOTLIGHT_HEIGHT / 2;

    const poolMat = new THREE.MeshBasicMaterial({
      map: floorPoolTexture(), transparent: true, opacity: 0.55,
      blending: THREE.AdditiveBlending, depthWrite: false,
    });
    const pool = new THREE.Mesh(new THREE.CircleGeometry(6.5, 32), poolMat);
    pool.rotation.x = -Math.PI / 2;
    pool.position.y = SPOTLIGHT_FLOOR_Y;

    scene.add(cone, pool);
    return { cone, pool };
  }

  function spotlight(group) {
    if (!spotCone) ({ cone: spotCone, pool: spotPool } = buildSpotlightMeshes());
    if (spotTarget !== group) {
      // Snap to the new target instead of sweeping across the whole tank
      // from wherever the old one was.
      trackX = group.position.x;
      trackZ = group.position.z;
    }
    spotTarget = group;
    spotCone.visible = true;
    spotPool.visible = true;
  }

  function clearSpotlight() {
    spotTarget = null;
    if (spotCone) { spotCone.visible = false; spotPool.visible = false; }
  }

  function update(dt, camera) {
    // A rewind can dispose the creature the cone is tracking (fish.js
    // removes its group from the scene), which would leave the cone lerping
    // toward a detached group's last position forever. `parent` going null
    // is the disposal tell; the dying/dead flags catch the beat before it.
    if (spotTarget) {
      const tracked = spotTarget.userData.creature;
      if (!spotTarget.parent || tracked?.dead || tracked?.dying) clearSpotlight();
    }
    if (spotTarget) {
      const k = Math.min(1, dt * SPOTLIGHT_TRACK_RATE);
      trackX += (spotTarget.position.x - trackX) * k;
      trackZ += (spotTarget.position.z - trackZ) * k;
      spotCone.position.x = trackX; spotCone.position.z = trackZ;
      spotPool.position.x = trackX; spotPool.position.z = trackZ;
    }

    for (let i = 0; i < BUBBLE_POOL; i++) {
      if (life[i] <= 0) continue;
      life[i] = Math.max(0, life[i] - decay[i] * dt);
      positions[i * 3] += vel[i * 3] * dt;
      positions[i * 3 + 1] += vel[i * 3 + 1] * dt;
      positions[i * 3 + 2] += vel[i * 3 + 2] * dt;
    }
    geometry.attributes.position.needsUpdate = true;
    geometry.attributes.aLife.needsUpdate = true;

    for (const r of ripples) {
      if (r.age > RIPPLE_LIFE) continue;
      r.age += dt;
      const k = r.age / RIPPLE_LIFE;
      if (k >= 1) {
        r.mesh.visible = false;
        continue;
      }
      r.mesh.scale.setScalar(0.6 + k * 3.4);
      r.mesh.material.opacity = 0.45 * (1 - k);
      r.mesh.lookAt(camera.position);
    }

    for (const g of glyphs) {
      if (g.age > GLYPH_LIFE) continue;
      g.age += dt;
      const k = g.age / GLYPH_LIFE;
      if (k >= 1) {
        g.sprite.visible = false;
        continue;
      }
      g.sprite.position.set(
        g.baseX + Math.sin(g.swayPhase + k * Math.PI * 2) * 0.12,
        g.baseY + GLYPH_RISE * k,
        g.baseZ
      );
      g.sprite.material.opacity = 1 - k;
    }
  }

  return { update, emitBubbles, ripple, spotlight, clearSpotlight, emitGlyph };
}
