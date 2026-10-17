// Reactive effects: a pooled bubble system (wakes, exhales, despawn pops)
// and spawn ripples. The water finally reacts to the creatures in it.

import * as THREE from 'three';

const BUBBLE_POOL = 240;
const RIPPLE_POOL = 10;
const RIPPLE_LIFE = 0.9;
const GLYPH_POOL = 24;
const GLYPH_LIFE = 2; // seconds
const GLYPH_RISE = 1.5; // units, over GLYPH_LIFE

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
      new THREE.RingGeometry(0.97, 1, 48),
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

  function update(dt, camera) {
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
      r.mesh.scale.setScalar(0.4 + k * 2.2);
      r.mesh.material.opacity = 0.20 * (1 - k);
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

  function clear() {
    life.fill(0);
    for(const r of ripples) { r.age=Infinity; r.mesh.visible=false; }
    for(const g of glyphs) { g.age=Infinity; g.sprite.visible=false; }
  }
  return { update, emitBubbles, ripple, emitGlyph, clear };
}
