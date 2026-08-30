// Environment: water-column gradient, light shafts, caustic floor shimmer,
// bubbles, marine snow, kelp, rocks. Pure scenery — no traffic data here.

import * as THREE from 'three';

const FLOOR_Y = -12;
// Fix round 1 (visual QA): 0.5 read as "textured dark teal" at normal camera
// distance, not "sunlight dancing on sand." Bumped once; ceiling is still
// no visible disco/strobe floor.
const FLOOR_CAUSTIC_INTENSITY = 0.65;

function backdrop() {
  const geometry = new THREE.SphereGeometry(95, 24, 16);
  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    fog: false,
    depthWrite: false,
    uniforms: {
      deep: { value: new THREE.Color(0x041d2c) },
      shallow: { value: new THREE.Color(0x177390) },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorld;
      void main() {
        vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 deep; uniform vec3 shallow;
      varying vec3 vWorld;
      void main() {
        float h = clamp((vWorld.y + 40.0) / 95.0, 0.0, 1.0);
        gl_FragColor = vec4(mix(deep, shallow, pow(h, 1.5)), 1.0);
      }`,
  });
  return new THREE.Mesh(geometry, material);
}

// Floor: 2-octave layered-sine pseudo-voronoi caustics, animated in the
// fragment shader instead of scrolling a canvas texture. No texture fetch,
// fixed 2-iteration loop, and it respects scene fog manually (fog chunks
// are only auto-included for the built-in materials, not a bare
// ShaderMaterial) so the floor still melts into the backdrop at distance
// instead of drawing a hard horizon seam.
//
// Task 5b: the flat uSand color is now the base UNDER a generated sand
// photo (uSandMap), sampled from world-space xz so it reads as a real
// seafloor instead of a solid tint — the caustic shimmer above still does
// all the animated work. MirroredRepeatWrapping on the texture hides the
// generated image's imperfect tiling seams (mirroring means a seam only
// has to match itself, not wrap around). uSandMap is mixed only 45% in
// (mix(tex, uSand, 0.55)) so the flat tone still dominates and the
// caustics keep reading clearly on top, per the "dark-moody, not a bright
// beach" mandate.
function floorMaterial(sandTexture) {
  sandTexture.wrapS = THREE.MirroredRepeatWrapping;
  sandTexture.wrapT = THREE.MirroredRepeatWrapping;
  sandTexture.colorSpace = THREE.SRGBColorSpace;
  return new THREE.ShaderMaterial({
    fog: true,
    uniforms: {
      uTime: { value: 0 },
      uIntensity: { value: FLOOR_CAUSTIC_INTENSITY },
      // Sand tone tuned to read like the old MeshStandardMaterial(0x32474a)
      // under this scene's hemi/directional/ambient rig — brighter than the
      // raw hex because this shader owns lighting outright, there's no PBR
      // pass behind it.
      uSand: { value: new THREE.Color(0x4d6c70) },
      uSandMap: { value: sandTexture },
      // ~7 tile repeats across the floor's 320-unit width (320 * 0.022 ≈ 7).
      uSandScale: { value: 0.022 },
      // fog:true only gets the FOG_EXP2 #define and the fog_* GLSL chunks
      // for free — three.js still expects these entries to already exist
      // on material.uniforms so its per-frame refresh can write into them.
      fogColor: { value: new THREE.Color() },
      fogDensity: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorld;
      #include <fog_pars_vertex>
      void main() {
        vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uSand;
      uniform sampler2D uSandMap;
      uniform float uSandScale;
      uniform float uTime;
      uniform float uIntensity;
      varying vec3 vWorld;
      #include <fog_pars_fragment>
      void main() {
        vec3 sandTex = texture2D(uSandMap, vWorld.xz * uSandScale).rgb;
        vec3 sandBase = mix(sandTex, uSand, 0.55);
        vec2 p = vWorld.xz * 0.085;
        float c = 0.0;
        for (int i = 0; i < 2; i++) {
          float s = i == 0 ? 1.0 : 1.9;
          vec2 q = p * s + vec2(uTime * 0.05 * s, uTime * 0.033 * s);
          float v = sin(q.x * 6.2831 + sin(q.y * 4.0 + uTime * 0.7))
                  * sin(q.y * 6.2831 + sin(q.x * 3.0 - uTime * 0.5));
          c += pow(max(0.0, v), 2.0) * (i == 0 ? 0.7 : 0.45);
        }
        vec3 col = sandBase + vec3(0.55, 0.78, 0.85) * c * uIntensity;
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
  });
}

// God-ray shaft material: vertical gradient (bright near the surface,
// dissolving toward the sand — see fix-round-1 note below) times a
// horizontal feather (so the left/right edges dissolve instead of clipping)
// times per-shaft uOpacity times a shared uFlicker uniform object — same
// shared-object pattern as species.js's creature-caustic TIME, so one write
// per frame (in update) updates every shaft's brightness with no
// per-material loop.
//
// Fix round 1: the original vertical term was smoothstep(1.0, 0.15, vUv.y).
// Three.js PlaneGeometry puts vUv.y=1 at the plane's top, so that formula
// actually gave FULL alpha for the bottom 85% of the shaft and faded only
// the top 15% — brightest at the sand, dimmest at the surface, backwards
// from the intended light source. Flipped to smoothstep(0.0, 0.85, vUv.y):
// full alpha for the top 15% (near the surface), fading out across the rest
// of the plane toward the bottom. The floor-sink occlusion trick (shaft
// geometry's bottom edge sits below FLOOR_Y — see the build loop below)
// still guards against a hard seam, but the fade itself is now doing the
// real work of "dissolving into the depth," so that trick is now a backstop
// rather than the mechanism.
const uFlicker = { value: 1 };

function shaftMaterial(baseOpacity) {
  return new THREE.ShaderMaterial({
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    fog: false,
    side: THREE.DoubleSide,
    uniforms: {
      uColor: { value: new THREE.Color(0xbfe9ff) },
      uOpacity: { value: baseOpacity },
      uFlicker,
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uOpacity;
      uniform float uFlicker;
      varying vec2 vUv;
      void main() {
        float vGrad = smoothstep(0.0, 0.85, vUv.y);
        float hFeather = smoothstep(0.0, 0.35, vUv.x) * smoothstep(1.0, 0.65, vUv.x);
        float a = vGrad * hFeather * uOpacity * uFlicker;
        gl_FragColor = vec4(uColor, a);
      }`,
  });
}

function pointsCloud(count, { color, size, opacity, spawn }) {
  const positions = new Float32Array(count * 3);
  const meta = [];
  for (let i = 0; i < count; i++) {
    const p = spawn();
    positions.set([p.x, p.y, p.z], i * 3);
    meta.push(p);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const points = new THREE.Points(geometry, new THREE.PointsMaterial({
    color, size, transparent: true, opacity, depthWrite: false,
    sizeAttenuation: true,
  }));
  return { points, positions, meta, geometry };
}

export function buildOcean(scene) {
  scene.fog = new THREE.FogExp2(0x07344c, 0.018);
  const backdropMesh = backdrop();
  scene.add(backdropMesh);

  // Hoisted to locals (rather than inlined into scene.add calls) so
  // setPalette below can reach their live .intensity/.color at day/night
  // transitions.
  const hemi = new THREE.HemisphereLight(0x9fd8e8, 0x0b2231, 0.95);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xcfeaff, 1.15);
  sun.position.set(10, 32, 14);
  scene.add(sun);
  const ambient = new THREE.AmbientLight(0x1c4a5e, 0.5);
  scene.add(ambient);

  // Task 5b: generated (Higgsfield) sand photo, applied on top of the
  // existing procedural floor material rather than replacing it — see
  // floorMaterial() below. A matching rock-surface texture was generated
  // and tried on rockMat too, but rocks render here as near-black flat
  // silhouettes (dark base color x flat shading x weak ambient light) at
  // every normal orbit distance/angle tested — the texture was completely
  // unreadable, so it was dropped per the "no texture for texture's sake"
  // rule rather than kept for its own sake.
  const textureLoader = new THREE.TextureLoader();
  const sandTexture = textureLoader.load('/textures/sand.png');

  // Floor: sand + animated procedural caustics in one shader pass.
  // Big enough that the far edge sits past the fog melt distance —
  // otherwise the floor/backdrop seam draws a hard horizon line.
  const floorMat = floorMaterial(sandTexture);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(320, 170), floorMat);
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = FLOOR_Y;
  scene.add(floor);
  let causticTime = 0;

  // God-ray shafts. 10 shafts, positioned/sized so the plane's bottom edge
  // sinks a couple units below FLOOR_Y — the floor mesh's depth test then
  // occludes that (still slightly non-zero at the very bottom) edge as a
  // backstop, on top of the shader's own fade-to-nothing. Each shaft gets
  // its own ShaderMaterial (independent uOpacity) that shares the
  // module-level uFlicker object so the whole ceiling still breathes as one
  // light source, not 10 out of phase ones.
  // Opacity range raised in fix round 1: flipping the vertical gradient to
  // fade correctly (see shaftMaterial's comment) means only the top ~15% of
  // each shaft is ever at full strength instead of ~85% under the old
  // (buggy) formula, so the same base values read as too subtle from the
  // default camera — bumped to compensate. Still meant as ambient light,
  // not a spotlight.
  const shafts = [];
  for (let i = 0; i < 10; i++) {
    const w = 2.0 + Math.random() * 3.0;
    const baseOpacity = 0.08 + Math.random() * 0.08;
    const mat = shaftMaterial(baseOpacity);
    const shaft = new THREE.Mesh(new THREE.PlaneGeometry(w, 36), mat);
    const baseX = -27 + i * 6 + Math.random() * 2;
    shaft.position.set(baseX, 4, -8 - Math.random() * 4);
    shaft.rotation.z = 0.12 + Math.random() * 0.1;
    scene.add(shaft);
    shafts.push({
      mesh: shaft, base: shaft.rotation.z, baseX, baseOpacity, ph: Math.random() * 6,
    });
  }

  // Bubbles rise; marine snow drifts down.
  const bubbles = pointsCloud(110, {
    color: 0xcdeeff, size: 0.22, opacity: 0.55,
    spawn: () => ({
      x: (Math.random() - 0.5) * 70, y: FLOOR_Y + Math.random() * 26,
      z: -14 + Math.random() * 20, v: 1.2 + Math.random() * 2.2,
    }),
  });
  scene.add(bubbles.points);

  const snow = pointsCloud(340, {
    color: 0xa8c8d8, size: 0.07, opacity: 0.4,
    spawn: () => ({
      x: (Math.random() - 0.5) * 80, y: FLOOR_Y + Math.random() * 28,
      z: -15 + Math.random() * 22, v: 0.15 + Math.random() * 0.3,
    }),
  });
  scene.add(snow.points);

  // Kelp strands (CPU vertex sway — tiny vertex counts).
  const kelp = [];
  const kelpMat = new THREE.MeshStandardMaterial({
    color: 0x26705a, roughness: 0.9, side: THREE.DoubleSide,
  });
  for (let i = 0; i < 7; i++) {
    const baseX = -30 + i * 10 + Math.random() * 4;
    const baseZ = -11 - Math.random() * 3;
    const ph = Math.random() * 6;
    // Three crossed blades per stalk so it reads as foliage from any angle.
    for (let b = 0; b < 3; b++) {
      const h = 6.5 + Math.random() * 4.5;
      const g = new THREE.PlaneGeometry(1.0 + Math.random() * 0.5, h, 1, 7);
      g.translate(0, h / 2, 0);
      const blade = new THREE.Mesh(g, kelpMat);
      blade.position.set(baseX + (b - 1) * 0.3, FLOOR_Y, baseZ);
      blade.rotation.y = (b / 3) * Math.PI + Math.random() * 0.4;
      scene.add(blade);
      kelp.push({ geometry: g, base: g.attributes.position.array.slice(), ph: ph + b * 0.4, h });
    }
  }

  // Rocks. Task 5b tried a generated rock-surface map here (see the note
  // above buildOcean) — dropped, stayed procedural flat color.
  const rockMat = new THREE.MeshStandardMaterial({ color: 0x2c4452, roughness: 1, flatShading: true });
  for (let i = 0; i < 6; i++) {
    const rock = new THREE.Mesh(new THREE.DodecahedronGeometry(1, 0), rockMat);
    rock.position.set((Math.random() - 0.5) * 60, FLOOR_Y + 0.4, -6 - Math.random() * 8);
    rock.scale.set(1 + Math.random() * 2, 0.7 + Math.random(), 1 + Math.random());
    rock.rotation.set(Math.random(), Math.random(), Math.random());
    scene.add(rock);
  }

  function update(dt, t, motion) {
    // Accumulate on its own clock (rather than reading t directly) so
    // reduced-motion scales the caustic *speed*, not just amplitude.
    causticTime += dt * motion;
    floorMat.uniforms.uTime.value = causticTime;

    // Global flicker (product of two off-tempo sines, not a single one) so
    // the brightening reads as light passing behind moving cloud cover
    // rather than a metronomic pulse — every shaft's material shares this
    // one uniform object, so this is the only per-frame write needed.
    uFlicker.value = 0.75 + 0.25 * Math.sin(t * 0.23) * Math.sin(t * 0.61);
    for (const s of shafts) {
      s.mesh.rotation.z = s.base + Math.sin(t * 0.12 + s.ph) * 0.03 * motion;
      // Slow drift around a fixed baseX (not accumulated) so reduced-motion
      // can zero it out without the shaft ever wandering off-station.
      s.mesh.position.x = s.baseX + Math.sin(t * 0.05 + s.ph) * 1.5 * motion;
    }

    const bp = bubbles.positions;
    for (let i = 0; i < bubbles.meta.length; i++) {
      const b = bubbles.meta[i];
      bp[i * 3 + 1] += b.v * dt * motion;
      bp[i * 3] += Math.sin(t * 1.4 + i) * 0.25 * dt;
      if (bp[i * 3 + 1] > 15) bp[i * 3 + 1] = FLOOR_Y + 0.5;
    }
    bubbles.geometry.attributes.position.needsUpdate = true;

    const sp = snow.positions;
    for (let i = 0; i < snow.meta.length; i++) {
      sp[i * 3 + 1] -= snow.meta[i].v * dt * motion;
      sp[i * 3] += Math.sin(t * 0.5 + i * 1.7) * 0.08 * dt;
      if (sp[i * 3 + 1] < FLOOR_Y) sp[i * 3 + 1] = 15;
    }
    snow.geometry.attributes.position.needsUpdate = true;

    for (const k of kelp) {
      const arr = k.geometry.attributes.position.array;
      for (let v = 0; v < arr.length; v += 3) {
        const yNorm = k.base[v + 1] / k.h;
        arr[v] = k.base[v] + Math.sin(t * 0.9 + k.ph + yNorm * 2.2) * 0.5 * yNorm * yNorm * motion;
      }
      k.geometry.attributes.position.needsUpdate = true;
    }
  }

  // Shaft opacity has two independent multipliers on the same baseOpacity —
  // the FPS watchdog's shed (setQuality) and the day/night palette
  // (setPalette) — so they're tracked separately and recomposed together
  // here rather than one clobbering the other's write.
  let qualityShaftMul = 1;
  let paletteShaftMul = 1;
  function applyShaftOpacities() {
    for (const s of shafts) {
      // Skip shafts currently hidden by the watchdog — they don't render,
      // so there's nothing for the composed value to affect until they're
      // shown again (setQuality re-applies on every level change).
      if (s.mesh.visible) s.mesh.material.uniforms.uOpacity.value = s.baseOpacity * qualityShaftMul * paletteShaftMul;
    }
  }

  // Pipeline calls this on every FPS-watchdog degradation step (Task 2's
  // onLevel hook). Floor caustics and half the god-ray shafts (at halved
  // opacity) are the shed here — the creature caustic term stays on at
  // every level (species.js), since it's only 4 ALU ops per fragment.
  // Written to be idempotent in both directions since level 0 can, in
  // practice, only ever be called once at init.
  function setQuality(level) {
    floorMat.uniforms.uIntensity.value = level < 1 ? FLOOR_CAUSTIC_INTENSITY : 0;
    const shed = level >= 1;
    qualityShaftMul = shed ? 0.5 : 1;
    for (let i = 0; i < shafts.length; i++) {
      shafts[i].mesh.visible = !shed || i % 2 === 0;
    }
    applyShaftOpacities();
  }

  // Day/night cycle (daynight.js) applies its four looks through here: fog
  // + sky-gradient color for mood, light intensities/colors for the actual
  // dimming, and a shaft multiplier for moonlight vs. midday god-rays. Every
  // field is optional so a caller can patch just what a given look changes.
  function setPalette({
    fogColor, fogDensity, deep, shallow, sunColor, sunIntensity,
    hemiIntensity, ambientIntensity, shaftOpacityMul, sandTint,
  } = {}) {
    if (fogColor !== undefined) scene.fog.color.set(fogColor);
    if (fogDensity !== undefined) scene.fog.density = fogDensity;
    if (deep !== undefined) backdropMesh.material.uniforms.deep.value.set(deep);
    if (shallow !== undefined) backdropMesh.material.uniforms.shallow.value.set(shallow);
    if (sunColor !== undefined) sun.color.set(sunColor);
    if (sunIntensity !== undefined) sun.intensity = sunIntensity;
    if (hemiIntensity !== undefined) hemi.intensity = hemiIntensity;
    if (ambientIntensity !== undefined) ambient.intensity = ambientIntensity;
    if (sandTint !== undefined) floorMat.uniforms.uSand.value.set(sandTint);
    if (shaftOpacityMul !== undefined) {
      paletteShaftMul = shaftOpacityMul;
      applyShaftOpacities();
    }
  }

  return { update, setQuality, setPalette };
}
