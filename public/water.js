// The water surface, seen from below: layered moving waves with a bright
// Snell's-window glow that tracks the camera. This is what anchors the
// sense of "up" underwater.

import * as THREE from 'three';

const SURFACE_Y = 15;

// Near-camera particulate: a tiny sprite texture (radial falloff to
// transparent) so PointsMaterial reads as a soft blurry mote instead of
// three.js's default hard square point.
function moteTexture() {
  const size = 32;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const grad = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  return new THREE.CanvasTexture(canvas);
}

// Mirrors ocean.js's pointsCloud pattern (buffer of positions + per-point
// meta driving CPU animation) but kept local to this module rather than
// imported — these points live in camera-relative space, not world space
// like ocean.js's bubbles/snow, so they need their own spawn/wrap logic.
const MOTE_COUNT = 60;
const MOTE_MIN_R = 4;
const MOTE_MAX_R = 20;

function randomInShell() {
  // Uniform direction on the unit sphere...
  const u = Math.random() * 2 - 1;
  const theta = Math.random() * Math.PI * 2;
  const r0 = Math.sqrt(1 - u * u);
  // ...times a cube-root-interpolated radius so the shell's *volume*
  // (not just its radius) is sampled uniformly between the min/max bounds.
  const r = Math.cbrt(MOTE_MIN_R ** 3 + Math.random() * (MOTE_MAX_R ** 3 - MOTE_MIN_R ** 3));
  return { x: r0 * Math.cos(theta) * r, y: u * r, z: r0 * Math.sin(theta) * r };
}

function buildMotes() {
  const positions = new Float32Array(MOTE_COUNT * 3);
  const meta = [];
  for (let i = 0; i < MOTE_COUNT; i++) {
    const p = randomInShell();
    positions.set([p.x, p.y, p.z], i * 3);
    meta.push({
      sink: 0.05 + Math.random() * 0.1,
      swayAmp: 0.05 + Math.random() * 0.08,
      swayFreq: 0.1 + Math.random() * 0.15,
      phase: Math.random() * Math.PI * 2,
    });
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const points = new THREE.Points(geometry, new THREE.PointsMaterial({
    color: 0xbcd8e0,
    map: moteTexture(),
    size: 0.5,
    opacity: 0.08,
    transparent: true,
    depthWrite: false,
    sizeAttenuation: true,
  }));
  return { points, positions, meta, geometry };
}

export function buildWaterSurface(scene) {
  const geometry = new THREE.PlaneGeometry(260, 160, 1, 1);
  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: false,
    uniforms: {
      uTime: { value: 0 },
      uCam: { value: new THREE.Vector3() },
      uBright: { value: new THREE.Color(0xbdf3ff) },
      uBase: { value: new THREE.Color(0x1d7fa3) },
      // Chromatic fringe at the Snell's-window rim — real refraction splits
      // color at a steep angle boundary; a pure white/blue disc reads flat.
      uFringe: { value: new THREE.Color(0x9fffe0) },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorld;
      void main() {
        vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uCam;
      uniform vec3 uBright;
      uniform vec3 uBase;
      uniform vec3 uFringe;
      varying vec3 vWorld;

      float waves(vec2 p, float t) {
        float w = 0.0;
        w += sin(p.x * 0.30 + t * 0.9) * 0.5;
        w += sin((p.x + p.y) * 0.18 - t * 0.6) * 0.35;
        w += sin(p.y * 0.42 + t * 1.3) * 0.3;
        w += sin((p.x - p.y * 1.7) * 0.09 + t * 0.4) * 0.45;
        return w;
      }

      void main() {
        float w = waves(vWorld.xz, uTime);
        float w2 = waves(vWorld.xz * 1.9 + 40.0, uTime * 1.4) * 0.5;
        // Third octave: high-frequency, low-amplitude, fast — small
        // wind-ripple detail riding on top of the two slow swell octaves.
        float w3 = waves(vWorld.xz * 4.3 - 17.0, uTime * 2.6) * 0.18;

        // Snell's window: the bright disc directly above the viewer.
        float dist = length(vWorld.xz - uCam.xz);
        float window = 1.0 - smoothstep(6.0, 46.0, dist);

        float sparkle = smoothstep(0.55, 1.0, w * 0.5 + w2 + w3 + 0.35);
        vec3 col = mix(uBase, uBright, window * 0.75 + sparkle * 0.35);

        // Chromatic edge: smoothstep(46,6,dist)'s steepest falloff — and so
        // the real "edge" of the window, not its flat bright core or dim
        // exterior — sits at the midpoint distance (26, halfway between the
        // 6/46 bounds). Confine the fringe to a ~4-unit ring around that
        // midpoint so it reads as a thin refraction seam, not a color wash
        // over the whole disc.
        float edgeBand = 1.0 - smoothstep(0.0, 2.0, abs(dist - 26.0));
        col = mix(col, uFringe, edgeBand * 0.4);

        float alpha = 0.07 + window * 0.16 + sparkle * 0.09;

        // Fade the far edges so the plane never shows a hard rim.
        alpha *= 1.0 - smoothstep(70.0, 125.0, dist);
        gl_FragColor = vec4(col, alpha);
      }`,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.rotation.x = Math.PI / 2;
  mesh.position.y = SURFACE_Y;
  scene.add(mesh);

  const motes = buildMotes();
  scene.add(motes.points);
  let lastT = 0;
  let waveTime = 0;

  return {
    update(t, camera, motion = 1) {
      material.uniforms.uCam.value.copy(camera.position);

      // t is the app's accumulated clock, not a per-frame delta — derive
      // dt locally so drift can be damped by `motion` the same way
      // ocean.js's dt-driven bubbles/snow are.
      const dt = Math.min(Math.max(t - lastT, 0), 0.1);
      lastT = t;
      // The surface shader's own clock accumulates dt * motion (exactly how
      // ocean.js drives its floor caustics) rather than reading raw t, so
      // reduced motion actually slows the waves down instead of leaving the
      // one part of the scene running at full speed.
      waveTime += dt * motion;
      material.uniforms.uTime.value = waveTime;

      // Keep the cloud centered on the camera every frame; the buffer
      // positions below are offsets within the shell, not world coords.
      motes.points.position.copy(camera.position);
      const pos = motes.positions;
      for (let i = 0; i < motes.meta.length; i++) {
        const m = motes.meta[i];
        pos[i * 3 + 1] -= m.sink * dt * motion;
        pos[i * 3] += Math.sin(t * m.swayFreq + m.phase) * m.swayAmp * dt * motion;
        const ox = pos[i * 3];
        const oy = pos[i * 3 + 1];
        const oz = pos[i * 3 + 2];
        const r2 = ox * ox + oy * oy + oz * oz;
        // Wrap: once a mote drifts past the outer shell (or, in the rare
        // case sink+sway carries it near the camera), respawn it elsewhere
        // in the shell so the cloud always reads as "ever present."
        if (r2 > MOTE_MAX_R * MOTE_MAX_R || r2 < 1) {
          const p = randomInShell();
          pos[i * 3] = p.x;
          pos[i * 3 + 1] = p.y;
          pos[i * 3 + 2] = p.z;
        }
      }
      motes.geometry.attributes.position.needsUpdate = true;
    },

    // Day/night cycle (daynight.js): retints the Snell's-window glow to
    // match the sky mood (warm at dusk, dim cool at night) — same uBright/
    // uBase uniforms the shader always used, just no longer fixed.
    setPalette({ bright, base } = {}) {
      if (bright !== undefined) material.uniforms.uBright.value.set(bright);
      if (base !== undefined) material.uniforms.uBase.value.set(base);
    },
  };
}
