// Procedural low-poly sea creatures, one species per traffic class.
// Every builder returns a THREE.Group facing +X, roughly 1–3 units long,
// with group.userData.anim describing how fish.js should animate it.

import * as THREE from 'three';

// ---- shared caches (geometries are unit-sized; meshes scale them) ----

const GEO = new Map();
function geo(kind) {
  if (!GEO.has(kind)) {
    GEO.set(kind, {
      // Bumped for the realism pass (smooth shading now relies on having
      // enough vertices to interpolate normals across) — still tiny
      // geometry, cached once and shared across every creature.
      sphere: () => new THREE.SphereGeometry(1, 24, 16),
      dome: () => new THREE.SphereGeometry(1, 32, 20, 0, Math.PI * 2, 0, Math.PI / 2),
      cone: () => new THREE.ConeGeometry(1, 1, 7),
      cyl: () => new THREE.CylinderGeometry(1, 1, 1, 6),
      box: () => new THREE.BoxGeometry(1, 1, 1),
      capsule: () => new THREE.CapsuleGeometry(1, 1, 6, 12),
      torus: () => new THREE.TorusGeometry(1, 0.28, 6, 10, Math.PI * 1.5),
    }[kind]());
  }
  return GEO.get(kind);
}

// Materials are cached PER SPECIES so the legend can spotlight one class
// (dim every other species) without cloning anything at runtime.
const MATS = new Map();
const SPECIES_MATS = new Map(); // cls -> [{ material, base }]
let currentCls = 'shared';
// Remembered so mat() can apply the currently active night glow to a
// material at registration time — see setNightGlow and the mat() call site.
let lastNightGlow = 0;
// Same idea for the spotlight/solo ghost state. Declared up here rather
// than beside setSpotlight so mat() can read it without any dependence on
// module-evaluation order — see the mat() call site and isGhosted below.
let activeSpotlight = null;

// Shared clock for the creature caustic term below. Every species material
// reads this exact object as its `uCausticTime` uniform, so one write here
// each frame (setCreatureTime) animates the whole reef with no per-material
// loop — mirrors how the floor shader in ocean.js takes its uTime.
const TIME = { value: 0 };
export function setCreatureTime(t) {
  TIME.value = t;
}

// Fresnel rim: a cool backlit edge that lifts creatures off the deep water.
// Injected after normal_fragment so it works with flat-shaded normals.
// Also injects a subtle caustic term — same 2-sin language as the floor
// shader, sampled at world position and gated to upward-facing skin only —
// so creatures read as genuinely lit from above, not just rim-lit props.
//
// Task 5 folds two more effects into this SAME onBeforeCompile (one replace
// per chunk, not a second handler chained on top — a second handler would
// silently clobber whichever one set shader.fragmentShader last):
//   - Counter-shading: object-space-Y color mix, dark back / light belly,
//     like real fish. Object-space so it rides with the fish as it banks
//     rather than reading as a world-fixed stripe.
//   - Jelly glow (opt-in via `jellyGlow`): fresnel-driven opacity (more
//     visible edge-on) plus a pulse-brightened emissive term. Jellyfish
//     materials are cached per-species and shared across every jelly on
//     screen, so there's no per-creature material to drive from that
//     creature's own pulse phase — instead every jelly reads the same
//     shared TIME uniform this file already uses for the caustic term, so
//     the whole species glows in lockstep: a "bioluminescent chorus" that
//     costs one shared uniform, not N materials or a per-frame JS loop.
function addRim(material, colorHex, { jellyGlow = false, swim = false } = {}) {
  const rim = new THREE.Color(colorHex).lerp(new THREE.Color(0xbfe9ff), 0.6);
  const belly = new THREE.Color(colorHex).lerp(new THREE.Color(0xdfeef5), 0.45);
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uRimColor = { value: rim };
    shader.uniforms.uCausticTime = TIME;
    shader.uniforms.uBellyColor = { value: belly };
    // worldpos_vertex's own body is gated behind USE_ENVMAP/USE_SHADOWMAP/etc,
    // none of which these materials set — so it's used only as an anchor
    // point here, not as a source of a `worldPosition` variable to reuse.
    shader.vertexShader = (
      'uniform float uCausticTime;\nvarying vec3 vCausticWorld;\nvarying float vCausticUp;\nvarying float vObjY;\n' + shader.vertexShader
    ).replace('#include <begin_vertex>', `#include <begin_vertex>
      ${swim ? 'float tailWeight = clamp((0.45-position.x)/1.8,0.0,1.0); transformed.z += sin(uCausticTime*5.0+position.x*3.1+modelMatrix[3].z*.31)*tailWeight*tailWeight*.13;' : ''}
    `).replace(
      '#include <worldpos_vertex>',
      `#include <worldpos_vertex>
      vCausticWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;
      vCausticUp = normalize(mat3(modelMatrix) * objectNormal).y;
      vObjY = position.y;`
    );
    shader.fragmentShader = (
      'uniform vec3 uRimColor;\nuniform float uCausticTime;\nuniform vec3 uBellyColor;\nvarying vec3 vCausticWorld;\nvarying float vCausticUp;\nvarying float vObjY;\n' + shader.fragmentShader
    ).replace(
      '#include <emissivemap_fragment>',
      `#include <emissivemap_fragment>
      {
        // Counter-shading, ahead of the lighting accumulation below so the
        // mixed albedo is what actually gets lit, not just tinted after.
        diffuseColor.rgb = mix(diffuseColor.rgb * .75 + uBellyColor * .25, diffuseColor.rgb, smoothstep(-0.4, 0.3, vObjY));
      }
      {
        float fres = pow(1.0 - saturate(dot(normalize(normal), normalize(vViewPosition))), 3.0);
        totalEmissiveRadiance += uRimColor * fres * 0.45;
        ${jellyGlow ? 'diffuseColor.a *= mix(0.55, 1.0, fres);' : ''}
      }
      {
        vec2 q = vCausticWorld.xz * 0.085 + vec2(uCausticTime * 0.05, uCausticTime * 0.033);
        float cv = sin(q.x * 6.2831 + sin(q.y * 4.0 + uCausticTime * 0.7))
                 * sin(q.y * 6.2831 + sin(q.x * 3.0 - uCausticTime * 0.5));
        // Fix round 1 (visual QA): 0.18 was confirmable only as a faint,
        // marginal brightening in a tight close-up on a large creature
        // (whale shark) — bumped to the approved ceiling so it reads
        // clearly without needing a macro lens.
        totalEmissiveRadiance += vec3(0.55, 0.78, 0.85) * pow(max(0.0, cv), 2.0) * max(vCausticUp, 0.0) * 0.25;
      }
      ${jellyGlow ? `{
        // Chorus pulse: brightens in sync with the contraction beat via the
        // shared clock (see function comment above for why it's shared).
        float jellyPulse = sin(uCausticTime * 2.0) * 0.5 + 0.5;
        totalEmissiveRadiance *= 1.0 + jellyPulse * 0.6;
      }` : ''}`
    );
  };
}

function mat(color, opts = {}) {
  const key = `${currentCls}|${color}|${opts.transparent ? opts.opacity : 1}|${opts.emissive ?? 0}|${opts.mapName ?? ''}|${opts.flat ? 'f' : ''}|${opts.jellyGlow ? 'j' : ''}|${opts.swim ? 's' : ''}|${opts.vertexColors ? 'v' : ''}`;
  if (!MATS.has(key)) {
    const material = new THREE.MeshStandardMaterial({
      color,
      vertexColors: !!opts.vertexColors,
      map: opts.map ?? null,
      // Organic bodies get smooth shading; only coral (and ocean.js's
      // rocks, untouched here) keep the faceted low-poly look.
      flatShading: !!opts.flat,
      roughness: 0.48,
      metalness: 0.05,
      emissive: opts.emissive ?? 0x000000,
      emissiveIntensity: opts.emissiveIntensity ?? 0.35,
      transparent: !!opts.transparent,
      opacity: opts.opacity ?? 1,
      side: opts.side ?? THREE.FrontSide,
      depthWrite: opts.transparent ? false : true,
    });
    addRim(material, color, { jellyGlow: !!opts.jellyGlow, swim: !!opts.swim });
    // Fix round 1: Three's default customProgramCacheKey is
    // onBeforeCompile.toString() — identical source text for every material
    // built here regardless of the jellyGlow closure value, since the
    // ternary is baked into the function body, not its stringified form. A
    // jellyGlow material compiled after a plain one was silently reusing the
    // plain material's cached GL program (and its onBeforeCompile edits),
    // so the pulse/fresnel-opacity code never actually ran. Keying on the
    // one flag that changes the injected GLSL forces a distinct program.
    material.customProgramCacheKey = () => `${opts.jellyGlow ? 'jellyGlow' : 'plain'}-${opts.swim ? 'swim' : 'rigid'}`;
    MATS.set(key, material);
    if (!SPECIES_MATS.has(currentCls)) SPECIES_MATS.set(currentCls, []);
    SPECIES_MATS.get(currentCls).push({
      material,
      base: {
        transparent: material.transparent,
        opacity: material.opacity,
        depthWrite: material.depthWrite,
        emissiveIntensity: material.emissiveIntensity,
      },
    });
    // Fix round 1: a material registered mid-night (e.g. a species first
    // spawning after nightfall) previously stayed at its un-glowed base
    // intensity until the next 30s setNightGlow tick — apply the currently
    // active glow immediately so it's never a beat behind.
    if (lastNightGlow) material.emissiveIntensity *= 1 + lastNightGlow * 1.2;
    // Exactly parallel to the night-glow line above, and for the same
    // reason: a class first seen DURING an active solo/hover (a species
    // that only starts up while the reef is already filtered) registered
    // its materials at full vividness, so the one class that should have
    // been ghosted rendered bright — with its accessories invisible, since
    // fish.js hides those off isGhosted, which was already correct.
    if (activeSpotlight && !activeSpotlight.has(currentCls)) {
      material.transparent = true;
      material.opacity = 0.08;
      material.depthWrite = false;
    }
  }
  return MATS.get(key);
}

// activeSpotlight (declared at the top of this file, so mat() can read it)
// is also what lets fish.js ask "is my species ghosted right now?" for the
// accessory meshes, which deliberately don't register in SPECIES_MATS (see
// accessories.js) and so need their own visibility toggle — see isGhosted.

/**
 * Spotlight: pass a Set of class ids to keep vivid (everything else fades
 * to a ghost), or null to restore the whole reef.
 */
export function setSpotlight(active) {
  activeSpotlight = active;
  for (const [cls, entries] of SPECIES_MATS) {
    const on = !active || active.has(cls);
    for (const { material, base } of entries) {
      material.transparent = on ? base.transparent : true;
      material.opacity = on ? base.opacity : 0.08;
      material.depthWrite = on ? base.depthWrite : false;
    }
  }
}

// Day/night cycle (daynight.js): bioluminescence at night. Every species
// material already carries an emissiveIntensity (0 for species with no
// `emissive` color set, so this is a no-op tint for those) — scaling it
// from its registered base multiplies only the glow, leaving setSpotlight's
// opacity/transparent/depthWrite ghosting (an orthogonal set of properties
// on the same materials) untouched.
export function setNightGlow(k) {
  lastNightGlow = k;
  for (const entries of SPECIES_MATS.values()) {
    for (const { material, base } of entries) {
      material.emissiveIntensity = base.emissiveIntensity * (1 + k * 1.2);
    }
  }
}

// Service accessories stay opaque by construction (their own materials
// never join SPECIES_MATS), so without this a ghosted body would leave its
// headphones/glasses/etc. fully visible and floating — worse than just
// hiding them along with the rest of the creature. fish.js uses this to
// toggle accessory mesh visibility in step with the body's ghost state.
export function isGhosted(cls) {
  return activeSpotlight != null && !activeSpotlight.has(cls);
}

function m(kind, color, { p = [0, 0, 0], r = [0, 0, 0], s = [1, 1, 1], o = {} } = {}) {
  const mesh = new THREE.Mesh(geo(kind), mat(color, o));
  mesh.position.set(...p);
  mesh.rotation.set(...r);
  mesh.scale.set(...s);
  return mesh;
}

function eyes(g, x, y, z, size = 0.07) {
  g.add(m('sphere', 0x0b1c26, { p: [x, y, z], s: [size, size, size] }));
  g.add(m('sphere', 0x0b1c26, { p: [x, y, -z], s: [size, size, size] }));
}

const RZ = Math.PI / 2; // cones point +Y by default; rotate to point along X

// ---- builders ----

// Continuous longitudinal sections, facing +X. Shared per species.
function sculpt(name, sections, color, opts = {}) {
  const key = 'sculpt-' + name + '-' + color;
  if (!GEO.has(key)) {
    const pos = [], uv = [], colors = [], indices = [], n = 32;
    const curve = new THREE.CatmullRomCurve3(sections.map(([x,y,z])=>new THREE.Vector3(x,y,z)));
    const rings=curve.getPoints(64);
    rings.forEach(({x,y:ry,z:rz}, i) => {
      const cy=0; ry=Math.max(.005,ry);rz=Math.max(.005,rz);
      for (let j = 0; j <= n; j++) {
        const a = j / n * Math.PI * 2;
        pos.push(x, cy + Math.cos(a) * ry, Math.sin(a) * rz);
        uv.push(i / (rings.length - 1), j / n);
        const skin = new THREE.Color(color);
        const belly = Math.max(0, -Math.cos(a));
        skin.lerp(new THREE.Color(0xe5ddc0), belly * .42);
        if (name === 'clown' && (Math.abs(x+.48)<.095 || Math.abs(x-.38)<.09 || x<-.8)) skin.setHex(0xf4ead6);
        if (name === 'butterfly' && (Math.abs(x-.53)<.07 || (x<-.25 && x>-.38))) skin.multiplyScalar(.28);
        if (name === 'wrasse') skin.lerp(new THREE.Color(0x663b88), Math.exp(-Math.pow(Math.cos(a)*5,2))*.85);
        if (name === 'tang' && Math.cos(a)>.12 && x>-.65 && x<.5) skin.multiplyScalar(.40);
        const scaleGrain = Math.sin(i*2.4 + Math.floor(j/2)*1.3)*Math.sin(j*2.7)*.035;
        skin.multiplyScalar(1+scaleGrain);
        colors.push(skin.r,skin.g,skin.b);
        if (i && j) {
          const k = i * (n + 1) + j;
          indices.push(k, k - 1, k - n - 2, k, k - n - 2, k - n - 1);
        }
      }
    });
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    geometry.setIndex(indices); geometry.computeVertexNormals();
    GEO.set(key, geometry);
  }
  return new THREE.Mesh(GEO.get(key), mat(0xffffff, { ...opts, vertexColors:true, swim:name==='moray' }));
}

function fin(name, points, color) {
  const key = 'fin-' + name;
  if (!GEO.has(key)) {
    const shape = new THREE.Shape();
    shape.moveTo(...points[0]);
    for (let i = 1; i < points.length; i++) {
      const prev=points[i-1], q=points[i];
      shape.quadraticCurveTo((prev[0]+q[0])*.5, (prev[1]+q[1])*.5+.035, ...q);
    }
    shape.closePath();
    GEO.set(key, new THREE.ShapeGeometry(shape));
  }
  const membrane = new THREE.Mesh(GEO.get(key), mat(color, { side: THREE.DoubleSide, transparent:!name.startsWith('whale'), opacity:name.startsWith('whale')?1:.82 }));
  return membrane;
}

function tang(c) {
  const g = new THREE.Group();
  g.add(sculpt('tang', [[-1.1,.04,.04],[-.8,.34,.14],[-.45,.62,.23],[0,.68,.27],[.48,.52,.22],[.85,.27,.13],[1.04,.10,.07],[1.1,.01,.01]], 0x167aca));
  // The dark palette marking follows the flank instead of floating above it.
  for (const side of [-1,1]) {
    const pec = fin('tang-pec',[[.35,0],[.08,-.37],[-.26,-.22],[.06,.08]],0xf6c652);
    pec.position.z=side*.26; pec.rotation.x=side*.45; g.add(pec);
  }
  g.add(fin('tang-dorsal',[[-.9,.23],[-.6,.66],[.1,.78],[.65,.43],[.0,.52]],0x1161a7));
  g.add(fin('tang-anal',[[-.85,-.22],[-.35,-.69],[.37,-.57],[.0,-.45]],0x104c89));
  const tail = new THREE.Group(); tail.position.x=-1.0;
  tail.add(fin('tang-tail',[[0,0],[-.65,.43],[-.51,0],[-.65,-.43]],0xffd14c));g.add(tail);
  eyes(g,.78,.16,.15,.055);
  g.userData.anim={style:'wiggle',tail,rate:.8}; return g;
}

function reefVariant(kind) {
  if (kind === 0) return tang();
  if (kind === 1) return clownfish(0xf48735);
  const g = new THREE.Group();
  const slender = kind === 3;
  const color = kind === 2 ? 0xf3d14b : kind === 3 ? 0xe77b99 : 0x89d0c5;
  g.add(sculpt(slender ? 'wrasse' : 'butterfly', slender
    ? [[-1.25,.02,.02],[-.8,.22,.14],[0,.29,.20],[.7,.22,.15],[1.1,.03,.03]]
    : [[-1,.02,.02],[-.55,.43,.15],[0,.64,.24],[.5,.49,.20],[.9,.18,.10],[1,.02,.02]], color));
  for (const side of [-1,1]) {
    const pec=fin('variant-pec',[[.3,0],[-.2,-.32],[-.1,.1]],color);
    pec.position.z=side*.22;pec.rotation.x=side*.55;g.add(pec);
  }
  g.add(fin(slender?'wrasse-dorsal':'butterfly-dorsal',slender
    ? [[-.9,.15],[-.45,.4],[.55,.3],[.7,.15]]
    : [[-.8,.2],[-.25,1.1],[.2,.7],[.55,.4]],color));
  const tail=new THREE.Group();tail.position.x=slender?-1.15:-.9;
  tail.add(fin('variant-tail',[[0,0],[-.5,.35],[-.4,0],[-.5,-.35]],color));g.add(tail);
  eyes(g,slender?.85:.73,.12,.14,.05);
  g.userData.anim={style:'wiggle',tail,rate:slender?1.4:.85};
  return g;
}

function clownfish(c) {
  const g = new THREE.Group();
  g.add(sculpt('clown', [[-1,.03,.03],[-.7,.32,.20],[-.2,.47,.28],[.4,.40,.25],[.75,.22,.17],[.9,.02,.02]],c));
  const tail=new THREE.Group();tail.position.x=-.9;
  tail.add(fin('clown-tail',[[0,0],[-.48,.3],[-.6,0],[-.48,-.3]],c));g.add(tail);
  g.add(fin('clown-back',[[-.65,.25],[-.4,.57],[.3,.49],[.5,.3]],0xe66d22));
  eyes(g,.65,.12,.18,.055);g.userData.anim={style:'wiggle',tail};return g;
}

function tetra(c) {
  const g = new THREE.Group();
  g.add(m('capsule', c, { r: [0, 0, RZ], s: [0.13, 0.26, 0.13], o: { emissive: c, emissiveIntensity: 0.7 } }));
  const tail = m('cone', 0xff5d73, { p: [-0.42, 0, 0], r: [0, 0, -RZ], s: [0.12, 0.16, 0.05] });
  g.add(tail);
  g.userData.anim = { style: 'wiggle', tail, rate: 2.2 };
  return g;
}

function jellyfish(c) {
  const g = new THREE.Group();
  const dome = m('dome', c, { s: [0.8, 0.7, 0.8], o: { transparent: true, opacity: 0.5, emissive: c, emissiveIntensity: 0.5, side: THREE.DoubleSide, jellyGlow: true } });
  g.add(dome);
  g.add(m('sphere', c, { p: [0, 0.18, 0], s: [0.3, 0.22, 0.3], o: { transparent: true, opacity: 0.85, emissive: c, emissiveIntensity: 0.9, jellyGlow: true } }));
  const tentacles = [];
  for (let i = 0; i < 12; i++) {
    const a = i / 12 * Math.PI * 2, key='jelly-strand-'+i;
    if(!GEO.has(key)) {
      const points=[];
      for(let j=0;j<16;j++) points.push(new THREE.Vector3(Math.sin(j*.65+i)*.08,-j*.16*(1+i%3*.22),Math.cos(j*.6+i)*.08));
      GEO.set(key,new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points),24,.012,4,false));
    }
    const t=new THREE.Mesh(GEO.get(key),mat(0xe9b9ef,{transparent:true,opacity:.65,emissive:0x804eac,emissiveIntensity:.3}));
    t.position.set(Math.cos(a)*.55,0,Math.sin(a)*.55);
    tentacles.push(t);g.add(t);
  }
  g.userData.anim = { style: 'pulse', dome, tentacles };
  return g;
}

function eel(c) {
  const g=new THREE.Group();
  g.add(sculpt('moray',[[-3,.008,.008],[-2.4,.08,.05],[-1.5,.17,.12],[-.5,.25,.19],[.35,.25,.20],[.7,.15,.12],[.78,.03,.03]],c));
  eyes(g,.55,.1,.17,.045);
  g.userData.anim={style:'undulate',segments:[]};return g;
}

function seahorse(c) {
  const g = new THREE.Group();
  // Sculpt round 2: a capsule-plus-stick read as a blob, not a seahorse.
  // The signature is the S-curve — chest bulging forward, trunk curving
  // back, head tilting forward again at top, tail spiraling forward
  // underneath — so the trunk is 5 hand-placed spheres tracing that curve
  // rather than one straight capsule. Only 3 hexes total: `c` (trunk/head/
  // tail), one darker accent for the dorsal fin + belly keel, and the
  // shared dark eye color from eyes().
  const accent = 0xe6b32e;

  // Trunk: tail-root -> belly bulge (+X, widest) -> neck curving back (-X).
  g.add(m('sphere', c, { p: [-0.03, -0.24, 0], s: [0.1, 0.115, 0.09] }));
  g.add(m('sphere', c, { p: [0.05, -0.06, 0], s: [0.125, 0.135, 0.105] }));
  g.add(m('sphere', c, { p: [0.14, 0.12, 0], s: [0.145, 0.15, 0.115] })); // belly bulge
  g.add(m('sphere', c, { p: [0.08, 0.29, 0], s: [0.12, 0.125, 0.1] }));
  g.add(m('sphere', c, { p: [-0.01, 0.44, 0], s: [0.095, 0.1, 0.08] })); // neck
  // Thin horizontal rings around the trunk sell the segmented/ridged look.
  g.add(m('torus', c, { p: [0.02, -0.06, 0], r: [RZ, 0, 0], s: [0.135, 0.135, 0.05] }));
  g.add(m('torus', c, { p: [0.11, 0.2, 0], r: [RZ, 0, 0], s: [0.15, 0.15, 0.05] }));

  // Head: tilted forward, with a horizontal snout tapering to a wider tip.
  g.add(m('sphere', c, { p: [0.13, 0.58, 0], r: [0, 0, -0.22], s: [0.145, 0.155, 0.125] }));
  g.add(m('cyl', c, { p: [0.34, 0.565, 0], r: [0, 0, RZ], s: [0.042, 0.2, 0.042] }));
  g.add(m('sphere', c, { p: [0.44, 0.555, 0], s: [0.05, 0.045, 0.05] })); // snout tip
  eyes(g, 0.2, 0.615, 0.1, 0.04);
  // Coronet: tiny crown of spikes on top of the head.
  g.add(m('cone', c, { p: [0.11, 0.71, 0], s: [0.032, 0.055, 0.032] }));
  g.add(m('cone', c, { p: [0.06, 0.695, 0.055], r: [0.18, 0, 0], s: [0.028, 0.045, 0.028] }));
  g.add(m('cone', c, { p: [0.06, 0.695, -0.055], r: [-0.18, 0, 0], s: [0.028, 0.045, 0.028] }));

  // Dorsal fin: fan on the -X (back) side of mid-trunk, angled up and back
  // so a rotation.y flutter reads as a fin flutter, not a head-on flap.
  const fin = m('cone', accent, { p: [-0.09, 0.24, 0], r: [0, 0, 0.5], s: [0.15, 0.24, 0.045] });
  g.add(fin);
  // Belly keel: darker plate on the belly's forward face for the two-tone read.
  g.add(m('sphere', accent, { p: [0.23, 0.1, 0], s: [0.08, 0.11, 0.065] }));

  // Tail: tapering segments curling down, forward, then back up into a
  // tight spiral tucked underneath the belly.
  g.add(m('sphere', c, { p: [-0.05, -0.36, 0], s: [0.085, 0.085, 0.085] }));
  g.add(m('sphere', c, { p: [0.0, -0.5, 0], s: [0.075, 0.075, 0.075] }));
  g.add(m('sphere', c, { p: [0.1, -0.6, 0], s: [0.062, 0.062, 0.062] }));
  g.add(m('sphere', c, { p: [0.19, -0.52, 0], s: [0.05, 0.05, 0.05] }));
  g.add(m('sphere', c, { p: [0.17, -0.4, 0], s: [0.036, 0.036, 0.036] })); // spiral tip

  g.userData.anim = { style: 'bob', fin };
  return g;
}

function manta(c) {
  const g = new THREE.Group();
  g.add(m('sphere', c, { s: [0.85, 0.2, 0.5] }));
  const wingGeo = new THREE.BufferGeometry();
  wingGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([
    0.6, 0, 0,   -0.55, 0, 0,   -0.1, 0.1, 1.65,
  ]), 3));
  wingGeo.computeVertexNormals();
  const wmat = mat(c, { side: THREE.DoubleSide });
  const wingL = new THREE.Mesh(wingGeo, wmat);
  const wingR = new THREE.Mesh(wingGeo, wmat);
  wingL.userData.ownGeo = true; // per-creature geometry; fish.js disposes it
  wingR.scale.z = -1;
  g.add(wingL, wingR);
  const tail = m('cyl', c, { p: [-1.2, 0.05, 0], r: [0, 0, RZ], s: [0.03, 0.9, 0.03] });
  g.add(tail);
  g.userData.anim = { style: 'flap', wings: [wingL, wingR] };
  return g;
}

// Sea turtles earn a hex-scute shell pattern — the flat blob-with-slabs
// build (fix round 1) read as no species at all without one.
let shellTex = null;
function shellTexture() {
  if (shellTex) return shellTex;
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#6f8f52';
  ctx.fillRect(0, 0, 128, 128);
  const hexR = 12;
  ctx.fillStyle = 'rgba(150, 182, 108, 0.6)';
  ctx.strokeStyle = 'rgba(38, 56, 26, 0.55)';
  ctx.lineWidth = 1.5;
  for (let row = -1; row < 8; row++) {
    for (let col = -1; col < 8; col++) {
      const x = col * hexR * 1.75;
      const y = row * hexR * 1.6 + (col % 2 ? hexR * 0.8 : 0);
      ctx.beginPath();
      for (let i = 0; i < 6; i++) {
        const a = (Math.PI / 3) * i + Math.PI / 6;
        const px = x + Math.cos(a) * hexR * 0.85;
        const py = y + Math.sin(a) * hexR * 0.85;
        if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }
  }
  shellTex = new THREE.CanvasTexture(c);
  shellTex.wrapS = shellTex.wrapT = THREE.RepeatWrapping;
  shellTex.repeat.set(2, 2);
  return shellTex;
}

function turtle(c) {
  const g = new THREE.Group();
  g.add(m('sphere', c, { s: [0.85, 0.42, 0.7], o: { map: shellTexture(), mapName: 'shell' } }));
  g.add(m('sphere', 0xd9c79a, { p: [0, -0.18, 0], s: [0.78, 0.2, 0.62] }));
  // Real head on a short neck, instead of a bare sphere trailing off the
  // shell with no connective tissue.
  g.add(m('capsule', 0x9fb86e, { p: [0.82, 0.0, 0], r: [0, 0, RZ], s: [0.13, 0.28, 0.13] }));
  g.add(m('sphere', 0x9fb86e, { p: [1.08, 0.02, 0], s: [0.22, 0.17, 0.18] }));
  eyes(g, 1.2, 0.08, 0.1, 0.035);
  // Front flippers: tapered cones (wide at the shoulder, swept back and
  // out), noticeably larger than the rear pair — a real sea turtle's front
  // flippers are the primary paddle, rear ones trail as rudders.
  const flippers = [];
  for (const z of [1, -1]) {
    const front = m('cone', 0x9fb86e, {
      p: [0.35, -0.08, z * 0.68],
      r: [z * RZ, 0, z * -0.6],
      s: [0.34, 0.85, 0.11],
    });
    flippers.push(front);
    g.add(front);
    const rear = m('cone', 0x9fb86e, {
      p: [-0.55, -0.1, z * 0.5],
      r: [z * RZ, 0, z * -0.9],
      s: [0.22, 0.5, 0.09],
    });
    flippers.push(rear);
    g.add(rear);
  }
  g.userData.anim = { style: 'paddle', flippers };
  return g;
}

// One curled arm, built as a group of tapered segments so fish.js's tangle
// anim can sway the whole curl by rotating just the root — see the 'tangle'
// case in animate(), which only ever touches a.arms[i].rotation.x.
// The curve is authored in the root's own local frame (localX = curling
// away from a straight line, localY = "along the arm"); the root's own
// position/rotation (same outward-and-down spoke formula the old single-
// mesh arm used) then carries that curl out into the world as a radial
// skirt below the head.
function octopusArm(c, angle, baseR, headY) {
  const root = new THREE.Group();
  root.position.set(Math.cos(angle) * baseR, headY, Math.sin(angle) * baseR);
  root.rotation.set(0, Math.PI - angle, Math.PI - .35);
  const key='octopus-arm-'+angle.toFixed(3);
  if(!GEO.has(key)) {
    const curve=new THREE.CatmullRomCurve3([new THREE.Vector3(0,0,0),new THREE.Vector3(.23,.34,0),new THREE.Vector3(.44,.74,.05),new THREE.Vector3(.27,1.15,.12),new THREE.Vector3(.05,1.08,.18)]);
    const tube=new THREE.TubeGeometry(curve,32,1,8,false);
    const positions=tube.attributes.position;
    for(let i=0;i<=32;i++) {
      const center=curve.getPointAt(i/32), radius=.12*Math.pow(1-i/32,.8)+.008;
      for(let j=0;j<=8;j++) { const idx=i*9+j;positions.setXYZ(idx,center.x+(positions.getX(idx)-center.x)*radius,center.y+(positions.getY(idx)-center.y)*radius,center.z+(positions.getZ(idx)-center.z)*radius); }
    }
    tube.computeVertexNormals();GEO.set(key,tube);
  }
  root.add(new THREE.Mesh(GEO.get(key),mat(c)));
  for(let i=1;i<8;i++) {
    const t=i/9;
    root.add(m('sphere',0xe6bbac,{p:[.40*Math.sin(t*2.5),t*1.15,-.075*(1-t)],s:[.037*(1-t*.6),.027,.015]}));
  }
  return root;
}
const g_octArmPts = []; // scratch, reused per-arm build (not per-frame)

function octopus(c) {
  const g = new THREE.Group();
  // Sculpt round 2: a sphere-with-straight-legs read as no species at all.
  // Real signature is a bulbous mantle tilted back off a distinct head, big
  // recognizable eyes, and 8 arms that curl rather than point like spokes.
  g.add(m('sphere', c, { p: [-0.16, 0.46, 0], r: [0, 0, Math.PI / 6], s: [0.56, 0.74, 0.56] }));
  // Head sits forward and slightly proud of the mantle (a small gap from
  // the arm attachment ring below) so it reads as its own feature instead
  // of disappearing into either the mantle above or the arm cluster below.
  g.add(m('sphere', c, { p: [0.24, 0.08, 0], s: [0.4, 0.38, 0.4] }));
  // Large eyes: pale sclera + dark pupil per side, sitting on the front of
  // the head — an octopus's most recognizable feature, so they're sized
  // well past the shared eyes() helper's usual tiny-dot scale.
  for (const z of [1, -1]) {
    g.add(m('sphere', 0xcfa36c, { p: [0.52, 0.14, z * 0.22], s: [0.105, 0.105, 0.105] }));
    g.add(m('sphere', 0x0a1820, { p: [0.61, 0.14, z * 0.25], s: [0.075, 0.034, 0.07] }));
  }
  const arms = [];
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + 0.2;
    const arm = octopusArm(c, a, 0.3, -0.22);
    arms.push(arm);
    g.add(arm);
  }
  g.userData.anim = { style: 'tangle', arms };
  return g;
}

function mackerel(c) {
  const g = new THREE.Group();
  g.add(sculpt('mackerel',[[-1.2,.03,.03],[-.7,.23,.15],[.2,.32,.23],[.85,.19,.16],[1.2,.025,.03]],c));
  // Forked tail: two lobes in a V (wrapped in a group so the wiggle anim's
  // single `a.tail.rotation.y` still drives both lobes as one unit).
  const tail = new THREE.Group();
  tail.add(m('cone', c, { p: [0, 0.1, 0], r: [0, 0, -RZ + 0.4], s: [0.16, 0.32, 0.08] }));
  tail.add(m('cone', c, { p: [0, -0.1, 0], r: [0, 0, -RZ - 0.4], s: [0.16, 0.32, 0.08] }));
  tail.position.x = -1.15;
  g.add(tail);
  eyes(g, 0.85, 0.08, 0.16, 0.06);
  g.userData.anim = { style: 'wiggle', tail };
  return g;
}

function squid(c) {
  const g = new THREE.Group();
  g.add(sculpt('squid-mantle',[[-.3,.20,.20],[0,.33,.30],[.6,.29,.24],[1.1,.14,.12],[1.35,.005,.005]],c));
  g.add(fin('squid-fins',[[.25,0],[.9,.58],[1.3,0],[.9,-.58]],0xd598b0));
  eyes(g, -0.1, 0.12, 0.26, 0.08);
  const tentacles = [];
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    const t = m('cyl', c, {
      p: [-0.55, Math.cos(a) * 0.14, Math.sin(a) * 0.14],
      r: [0, 0, RZ],
      s: [0.04, 0.7, 0.04],
    });
    tentacles.push(t);
    g.add(t);
  }
  g.userData.anim = { style: 'jet', tentacles };
  return g;
}

// Whale sharks earn a procedural spot pattern — their signature.
// 256px (up from 128) with size-varied spots reads noticeably better at the
// close-orbit distance a creature this large invites.
let spotsTex = null;
function spotsTexture() {
  if (spotsTex) return spotsTex;
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#34677d';
  ctx.fillRect(0, 0, 256, 256);
  ctx.fillStyle = 'rgba(220, 238, 248, 0.8)';
  for (let row = 0; row < 14; row++) {
    for (let col = 0; col < 14; col++) {
      const x = col * 18.5 + (row % 2 ? 9 : 0) + 5;
      const y = row * 18.5 + 8;
      const size = 1.2 + ((row * 17 + col * 7) % 9) / 9 * 1.2;
      ctx.beginPath();
      ctx.arc(x, y, size, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  spotsTex = new THREE.CanvasTexture(c);
  spotsTex.wrapS = spotsTex.wrapT = THREE.RepeatWrapping;
  spotsTex.repeat.set(1.8, 1);
  return spotsTex;
}

function whaleShark(c) {
  const g = new THREE.Group();
  const skin={map:spotsTexture(),mapName:'spots-v2'};
  g.add(sculpt('whale', [[-3.4,.08,.10],[-2.8,.19,.22],[-2,.37,.40],[-1,.60,.65],[0,.73,.86],[1,.65,.96],[1.9,.43,.91],[2.35,.26,.74],[2.48,.12,.50],[2.5,.02,.01]],0x94bbca,skin));
  const tail=new THREE.Group();tail.position.set(-3.3,0,0);
  tail.add(fin('whale-tail',[[.12,0],[-.62,.65],[-1.03,1.65],[-1.16,1.7],[-1.04,.4],[-.63,0],[-.96,-.97],[-.77,-1.05],[-.27,-.38]],0x427b91));
  g.add(tail);
  g.add(fin('whale-dorsal',[[.2,.65],[-.42,1.67],[-.72,1.78],[-.68,.75],[-1.35,.48]],0x477c90));
  g.add(fin('whale-dorsal-small',[[-1.8,.35],[-2.14,.82],[-2.33,.3]],0x477c90));
  for (const side of [-1,1]) {
    const wing=fin('whale-pectoral',[[.8,0],[-.42,1.65],[-1.0,2.2],[-.88,1.4],[-.42,.1]],0x56899a);
    wing.rotation.x=side*Math.PI/2; wing.position.set(.1,-.30,side*.64);g.add(wing);
    for(let i=0;i<5;i++) g.add(m('sphere',0x244e60,{p:[1.05-i*.18,-.08,side*(.94-i*.025)],s:[.025,.27,.025],r:[0,0,-.22]}));
  }
  g.add(m('sphere',0x1b3b49,{p:[2.40,-.12,0],s:[.08,.032,.55]}));
  eyes(g,2.02,.05,.83,.045);
  g.userData.anim={style:'wiggle',tail,rate:.32};return g;
}

// Coral marks a listening port — a server rooted to the sea floor.
function coral(c) {
  const g = new THREE.Group();
  const branches = 4 + Math.floor(Math.random() * 3);
  for (let i = 0; i < branches; i++) {
    const a = (i / branches) * Math.PI * 2 + Math.random() * 0.6;
    const h = 0.7 + Math.random() * 0.9;
    const lean = 0.15 + Math.random() * 0.3;
    g.add(m('cone', c, {
      p: [Math.cos(a) * 0.28, h / 2, Math.sin(a) * 0.28],
      r: [Math.sin(a) * lean, 0, -Math.cos(a) * lean],
      s: [0.1 + Math.random() * 0.06, h, 0.1 + Math.random() * 0.06],
      o: { emissive: c, emissiveIntensity: 0.18, flat: true },
    }));
  }
  g.add(m('sphere', 0xffc9a3, { p: [0, 0.16, 0], s: [0.34, 0.2, 0.34], o: { flat: true } }));
  g.userData.anim = { style: 'coral' };
  return g;
}

function pufferfish(c) {
  const g = new THREE.Group();
  g.add(m('sphere', c, { s: [0.55, 0.5, 0.5] }));
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2;
    g.add(m('cone', 0xfff3c4, {
      p: [Math.cos(a) * 0.5, Math.sin(a) * 0.45, ((i % 3) - 1) * 0.2],
      r: [0, 0, a - RZ],
      s: [0.05, 0.22, 0.05],
    }));
  }
  const tail = m('cone', c, { p: [-0.65, 0, 0], r: [0, 0, -RZ], s: [0.18, 0.25, 0.08] });
  g.add(tail);
  eyes(g, 0.4, 0.16, 0.3, 0.07);
  g.userData.anim = { style: 'wiggle', tail, rate: 0.8 };
  return g;
}

// ---- registry: traffic class -> species definition ----
// depth = [yMin, yMax] band, scale = base size, speed = units/sec.

export const SPECIES = {
  https:    { css: '#38bdf8', hex: 0x38bdf8, creature: 'Reef tang',  label: 'HTTPS',           depth: [-2, 6],   scale: 1.0,  speed: 3.4, build: tang },
  quic:     { css: '#f0a6ff', hex: 0xf0a6ff, creature: 'Jellyfish',  label: 'QUIC · HTTP/3',   depth: [3, 10],   scale: 1.0,  speed: 0.9, build: jellyfish },
  http:     { css: '#ff924c', hex: 0xff924c, creature: 'Clownfish',  label: 'HTTP',            depth: [-4, 2],   scale: 0.9,  speed: 2.8, build: clownfish },
  dns:      { css: '#2dffc4', hex: 0x2dffc4, creature: 'Neon tetra', label: 'DNS',             depth: [-1, 7],   scale: 0.9,  speed: 5.2, build: tetra },
  local:    { css: '#ffd23f', hex: 0xffd23f, creature: 'Seahorse',   label: 'Local discovery', depth: [-9, -4],  scale: 1.0,  speed: 0.7, build: seahorse },
  ssh:      { css: '#718353', hex: 0x718353, creature: 'Moray eel',  label: 'SSH',             depth: [-10, -6], scale: 1.0,  speed: 2.2, build: eel },
  mail:     { css: '#8e9bff', hex: 0x8e9bff, creature: 'Manta ray',  label: 'Mail',            depth: [1, 8],    scale: 1.1,  speed: 2.4, build: manta },
  ntp:      { css: '#b5e48c', hex: 0xb5e48c, creature: 'Sea turtle', label: 'NTP',             depth: [-6, 0],   scale: 1.0,  speed: 1.1, build: turtle },
  vpn:      { css: '#b87968', hex: 0xb87968, creature: 'Octopus',    label: 'VPN · Tunnel',    depth: [-10, -5], scale: 1.0,  speed: 1.0, build: octopus },
  icmp:     { css: '#ffe066', hex: 0xffe066, creature: 'Pufferfish', label: 'ICMP · ping',     depth: [-4, 2],   scale: 1.3,  speed: 2.6, build: pufferfish },
  bigflow:  { css: '#e8f4ff', hex: 0xbcd9ea, creature: 'Whale shark', label: 'Heavy transfer', depth: [-2, 5],   scale: 1.6,  speed: 1.6, build: whaleShark },
  tcpOther: { css: '#9fb3c8', hex: 0x9fb3c8, creature: 'Mackerel',   label: 'Other TCP',       depth: [-3, 5],   scale: 0.85, speed: 3.0, build: mackerel },
  udpOther: { css: '#c47c99', hex: 0xc47c99, creature: 'Squid',      label: 'Other UDP',       depth: [-6, 3],   scale: 0.9,  speed: 2.6, build: squid },
  listener: { css: '#ff9e7d', hex: 0xff8a66, creature: 'Coral',      label: 'Listening port',  depth: [-12, -12], scale: 1.0, speed: 0,   build: coral },
};

export function buildCreature(cls, identity = '') {
  const def = SPECIES[cls] ?? SPECIES.tcpOther;
  currentCls = cls; // scopes material caching/registration to this species
  let hash = 2166136261;
  for (const ch of String(identity)) hash = Math.imul(hash ^ ch.charCodeAt(0), 16777619) >>> 0;
  const variant = hash % 5;
  const group = cls === 'https' ? reefVariant(variant) : def.build(def.hex);
  if (cls === 'https') group.userData.specimen = ['Blue tang', 'Clownfish', 'Golden butterflyfish', 'Rose wrasse', 'Striped angelfish'][variant];
  currentCls = 'shared';
  group.userData.cls = cls;
  return group;
}
