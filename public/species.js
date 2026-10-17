// Procedural sea creatures, one species per traffic class.
// Every builder returns a THREE.Group facing +X, roughly 1–3 units long,
// with group.userData.anim describing how fish.js should animate it.

import * as THREE from 'three';
import { buildSoftCreature } from './soft-creatures.js';
import { buildReefFish, rigFish, membrane, curvedBody } from './fish-anatomy.js';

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
        skin.multiplyScalar(.76+.24*(1-Math.max(0,Math.cos(a))));
        if(name==='clown') {
          const band=Math.min(Math.abs(x+.66),Math.abs(x-.02),Math.abs(x-.64));
          if(band<.12)skin.setHex(band<.085?0xe9e3cc:0x292b27);
        }
        if(['butterfly','angel'].includes(name)) {
          const stripe=name==='angel'?Math.abs(Math.sin((x+.12)*8)):Math.abs(x-.67)*9;
          if(stripe<.32)skin.multiplyScalar(.22);
        }
        if(name==='wrasse')skin.lerp(new THREE.Color(0xc8c394),Math.exp(-Math.pow(Math.cos(a)*5,2))*.8);
        if(name==='tang') {
          const palette=Math.pow((x+.10)/.62,2)+Math.pow((Math.cos(a)-.20)/.42,2);
          if(palette<1&&palette>.35)skin.multiplyScalar(.20);
        }
        if(name==='mackerel'&&Math.cos(a)>.05&&x<.55)skin.multiplyScalar(.65+.35*Math.sin(x*28+Math.sin(a*6)*1.7));
        if(name==='tetra') {
          if(Math.abs(Math.cos(a)-.15)<.18)skin.setHex(0x6de1e6);
          else if(x<.10&&Math.cos(a)<.0)skin.setHex(0xbc4949);
        }
        if(name==='puffer'||name==='moray') {
          const spot=Math.sin(x*37+Math.cos(a*9))*Math.sin(a*17+x*8);
          if(spot>.68)skin.multiplyScalar(.40);
        }
        const scaleGrain=Math.sin(i*2.4+Math.floor(j/2)*1.3)*Math.sin(j*2.7)*.045;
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
  return new THREE.Mesh(GEO.get(key), mat(0xffffff, { ...opts, vertexColors:true, swim:false }));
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

const fishTools={mat,sculpt,eyes};
function tang() { return buildReefFish('tang',fishTools); }
function reefVariant(kind) { return buildReefFish(['tang','clown','butterfly','wrasse','angel'][kind],fishTools); }
function clownfish() { return buildReefFish('clown',fishTools); }
function tetra() { return buildReefFish('tetra',fishTools); }

function jellyfish() { return buildSoftCreature('quic',{mat,sculpt,fin,eyes}); }

function eel(c) {
  const g=new THREE.Group();
  g.add(sculpt('moray',[[-3,.008,.008],[-2.4,.08,.05],[-1.5,.17,.12],[-.5,.25,.19],[.35,.25,.20],[.7,.15,.12],[.78,.03,.03]],c));
  g.add(membrane('moray-ribbon',[[-2.95,0],[-2.2,.17],[-1.1,.34],[.0,.32],[.28,.22],[-.7,.13]],c,mat));
  eyes(g,.55,.1,.17,.038);
  for(const side of [-1,1])g.add(curvedBody('moray-mouth-'+side,[[.75,-.02,side*.06],[.59,-.055,side*.17],[.35,-.04,side*.19]],[.007,.01,.005],0x28362c,mat));
  return rigFish(g,{length:3.5,rate:.65,amplitude:1.8,eel:true});
}

function seahorse(c) {
  const g=new THREE.Group();
  g.add(curvedBody('seahorse-trunk',[[.10,-.56,0],[-.07,-.27,0],[.12,.10,0],[.04,.35,0],[-.04,.51,0],[.10,.64,0],[.24,.58,0]],[.04,.10,.15,.11,.08,.11,.065],c,mat));
  g.add(curvedBody('seahorse-curl',[[.10,-.56,0],[.28,-.65,0],[.39,-.51,0],[.30,-.38,0],[.20,-.43,0],[.24,-.51,0]],[.04,.035,.028,.023,.014,.003],c,mat));
  g.add(curvedBody('seahorse-snout',[[.20,.58,0],[.33,.55,0],[.47,.53,0]],[.065,.04,.035],c,mat));
  const fan=membrane('seahorse-dorsal',[[0,0],[-.20,-.06],[-.23,.15],[-.11,.29],[.02,.20]],0xd7bf76,mat);fan.position.set(-.05,.06,0);g.add(fan);
  g.add(membrane('seahorse-crown',[[.02,.60],[-.06,.78],[.04,.72],[.12,.82],[.15,.66]],c,mat));
  eyes(g,.18,.64,.075,.026);
  g.userData.anim={style:'bob',fin:fan};return g;
}

function manta(c) {
  const g=new THREE.Group();
  if(!GEO.has('manta-disc')) {
    const pos=[],index=[],si=[],sw=[];
    for(let i=0;i<=48;i++) {
      const z=(i/48*2-1)*2.1, span=Math.abs(z)/2.1;
      const front=.85-span*.80,back=-.85+span*.80;
      for(let j=0;j<=16;j++) {
        const u=j/16;pos.push(THREE.MathUtils.lerp(back,front,u),.16*Math.sin(u*Math.PI)*(1-span)-.06*span,z);
        const b=z<0?1:3,weight=Math.min(1,span*2);
        si.push(0,b,b+1,0);sw.push(1-weight,weight*(1-span),weight*span,0);
        if(i&&j){const k=i*17+j;index.push(k,k-1,k-18,k,k-18,k-17);}
      }
    }
    const geo=new THREE.BufferGeometry();geo.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));geo.setAttribute('skinIndex',new THREE.Uint16BufferAttribute(si,4));geo.setAttribute('skinWeight',new THREE.Float32BufferAttribute(sw,4));geo.setIndex(index);geo.computeVertexNormals();GEO.set('manta-disc',geo);
  }
  const mesh=new THREE.SkinnedMesh(GEO.get('manta-disc'),mat(0x486274,{side:THREE.DoubleSide}));
  const bones=Array.from({length:5},()=>new THREE.Bone());mesh.add(bones[0]);
  for(const [a,b,side] of [[1,2,-1],[3,4,1]]) {bones[0].add(bones[a]);bones[a].position.z=side*.35;bones[a].add(bones[b]);bones[b].position.z=side*.7;}
  mesh.bind(new THREE.Skeleton(bones));mesh.frustumCulled=false;mesh.boundingSphere=new THREE.Sphere(new THREE.Vector3(),3);g.add(mesh);
  g.add(sculpt('manta-head',[[-.8,.05,.12],[-.3,.17,.35],[.4,.18,.39],[.82,.10,.32],[.85,.015,.1]],0x486274));
  g.add(curvedBody('manta-tail',[[-.65,0,0],[-1.2,-.03,0],[-1.8,-.11,.08],[-2.3,-.18,.1]],[.05,.035,.018,.001],0x486274,mat));
  for(const side of [-1,1])g.add(curvedBody('manta-horn-'+side,[[.65,0,side*.25],[.96,-.06,side*.30],[1.04,.02,side*.21]],[.085,.06,.025],0x486274,mat));
  eyes(g,.65,.10,.33,.033);g.userData.anim={style:'ray',bones};return g;
}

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
  // Thin swept front flippers provide propulsion; smaller rear fins steer.
  const flippers = [];
  for (const z of [1, -1]) {
    const front = membrane('turtle-front',[[0,0],[.1,.20],[-.2,.65],[-.65,1.03],[-.62,.66],[-.25,.06]],0x839869,mat);
    front.position.set(.40,-.10,z*.50);front.rotation.x=z*Math.PI/2;
    flippers.push(front);
    g.add(front);
    const rear = membrane('turtle-rear',[[0,0],[-.1,.36],[-.47,.46],[-.42,.16]],0x839869,mat);
    rear.position.set(-.55,-.13,z*.43);rear.rotation.x=z*Math.PI/2;
    flippers.push(rear);
    g.add(rear);
  }
  g.userData.anim = { style: 'paddle', flippers };
  return g;
}

function octopus() { return buildSoftCreature('vpn',{mat,sculpt,fin,eyes}); }

function mackerel() { return buildReefFish('mackerel',fishTools); }

function squid() { return buildSoftCreature('udpOther',{mat,sculpt,fin,eyes}); }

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
  return rigFish(g,{length:4.7,rate:.32,amplitude:.75});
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

function pufferfish() { return buildReefFish('puffer',fishTools); }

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
