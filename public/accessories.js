// Service accessories: recognizable services dress their creature. Small,
// funny, legible — exactly five, and no creature ever wears more than one
// (plus at most one particle emitter). The joke dies if every fish wears a
// costume, so resist the urge to add a sixth.
//
// Geometries are shared module-level unit primitives (like species.js's own
// geo() cache) — cheap, never per-instance, so they're never disposed.
// Materials ARE built fresh per accessory instance and deliberately do NOT
// go through species.js's mat()/SPECIES_MATS cache: accessories must not
// register with the legend spotlight system, so a dimmed/ghosted species
// never drags its accessory down with it (see fish.js dispose() and the
// ghosting note there for the corresponding v1 decision). Because only the
// material is per-instance, dispose() only needs to dispose materials, not
// geometry — see fish.js Creature.dispose().

import * as THREE from 'three';

const GEO = {
  sphere: new THREE.SphereGeometry(1, 10, 8),
  box: new THREE.BoxGeometry(1, 1, 1),
  cyl: new THREE.CylinderGeometry(1, 1, 1, 8),
  // Headphone band: a bit over half a turn, thin tube. Rotated 90° about Y
  // when placed (see headphones() below) so it arcs over the Y-Z plane —
  // from one ear, over the top of the head, to the other ear — rather than
  // lying flat the way TorusGeometry starts out (XY plane, hole on Z).
  arc: new THREE.TorusGeometry(1, 0.14, 6, 14, Math.PI * 1.05),
  // Headset hook: a shorter, thinner arc for the single-ear video-call look.
  hook: new THREE.TorusGeometry(1, 0.1, 6, 10, Math.PI * 0.6),
};

const RZ = Math.PI / 2;

function mesh(kind, color, { p = [0, 0, 0], r = [0, 0, 0], s = [1, 1, 1] } = {}) {
  const material = new THREE.MeshStandardMaterial({ color, roughness: 0.75, metalness: 0.08 });
  const built = new THREE.Mesh(GEO[kind], material);
  built.position.set(...p);
  built.rotation.set(...r);
  built.scale.set(...s);
  built.userData.accessoryOwned = true; // fish.js dispose() targets these
  return built;
}

function attach(group, meshes) {
  for (const mo of meshes) group.add(mo);
  return meshes;
}

// ---- the five accessories ----
// Each build(group, headX, u) positions its meshes relative to the group's
// own +X head extent (headX, from headExtent() below) and sizes them off
// `u` — the species' base body scale, a reasonable proxy for "how big is
// this creature" across wildly different silhouettes (tang vs. whale
// shark). Both live in group-local space, so the meshes ride along with
// group.scale/rotation/position automatically once added as children.

function headphones(group, headX, u) {
  const bandR = u * 0.34;
  const x = headX - u * 0.18;
  const y = u * 0.16;
  return attach(group, [
    mesh('arc', 0x262a30, { p: [x, y, 0], r: [0, RZ, 0], s: [bandR, bandR, bandR] }),
    mesh('sphere', 0x14161a, { p: [x, y, bandR * 0.95], s: [u * 0.15, u * 0.19, u * 0.13] }),
    mesh('sphere', 0x14161a, { p: [x, y, -bandR * 0.95], s: [u * 0.15, u * 0.19, u * 0.13] }),
  ]);
}

function glasses(group, headX, u) {
  const x = headX - u * 0.06;
  const lens = u * 0.15;
  return attach(group, [
    mesh('box', 0xff4d4d, { p: [x, 0, u * 0.22], s: [u * 0.05, lens, lens] }),
    mesh('box', 0x4dd9ff, { p: [x, 0, -u * 0.22], s: [u * 0.05, lens, lens] }),
    mesh('box', 0x14161a, { p: [x, 0, 0], s: [u * 0.035, u * 0.04, u * 0.3] }),
  ]);
}

function beanie(group, headX, u) {
  const x = headX - u * 0.4;
  const y = u * 0.32;
  return attach(group, [
    mesh('sphere', 0x8b95a3, { p: [x, y, 0], s: [u * 0.36, u * 0.24, u * 0.36] }),
    mesh('sphere', 0xd7dee6, { p: [x, y + u * 0.22, 0], s: [u * 0.1, u * 0.1, u * 0.1] }),
  ]);
}

function headset(group, headX, u) {
  const hookR = u * 0.3;
  const x = headX - u * 0.15;
  return attach(group, [
    mesh('hook', 0x262a30, { p: [x, u * 0.18, u * 0.05], r: [0, RZ, 0.35], s: [hookR, hookR, hookR] }),
    mesh('cyl', 0x2b2f36, { p: [x + u * 0.12, -u * 0.05, u * 0.15], r: [0, 0, -0.6], s: [u * 0.025, u * 0.35, u * 0.025] }),
    mesh('sphere', 0x14161a, { p: [x + u * 0.22, -u * 0.18, u * 0.2], s: [u * 0.05, u * 0.05, u * 0.05] }),
  ]);
}

function controller(group, headX, u) {
  const x = headX - u * 0.55;
  const y = -u * 0.35;
  return attach(group, [
    mesh('box', 0x262a30, { p: [x, y, 0], s: [u * 0.5, u * 0.18, u * 0.24] }),
    mesh('sphere', 0xff5d73, { p: [x + u * 0.12, y + u * 0.1, u * 0.08], s: [u * 0.06, u * 0.06, u * 0.06] }),
    mesh('sphere', 0x4dd9ff, { p: [x + u * 0.2, y + u * 0.1, -u * 0.08], s: [u * 0.06, u * 0.06, u * 0.06] }),
  ]);
}

// Service match -> accessory. Order matters only in that the first match
// wins; the patterns don't overlap in practice.
const TABLE = [
  { match: ['spotify', 'apple music', 'soundcloud'], build: headphones, glyph: '♪', glyphColor: '#1ed760' },
  { match: ['youtube', 'netflix', 'twitch', 'disney+', 'disney plus'], build: glasses },
  { match: ['github'], build: beanie },
  { match: ['zoom', 'meet', 'teams', 'facetime'], build: headset },
  { match: ['steam', 'playstation', 'xbox', 'epic games', 'epic'], build: controller },
];

/**
 * Match a flow's reverse-DNS service and/or friendly process name against
 * the accessory table (case-insensitive substring). Checks `service` first,
 * then `proc` — a Spotify flow often carries service==null (the app talks
 * to its own CDN with no PTR record) but proc=='Spotify', so matching proc
 * too is what actually makes the marquee case work in practice.
 * @param {string|null|undefined} service
 * @param {string|null|undefined} proc
 * @returns {{ build(group: THREE.Group, headX: number, u: number): THREE.Mesh[], glyph: string|null, glyphColor: string|null } | null}
 */
export function accessoryFor(service, proc) {
  const hay = `${service ?? ''} ${proc ?? ''}`.toLowerCase();
  for (const entry of TABLE) {
    if (entry.match.some((needle) => hay.includes(needle))) {
      return { build: entry.build, glyph: entry.glyph ?? null, glyphColor: entry.glyphColor ?? null };
    }
  }
  return null;
}

const _box = new THREE.Box3();
const _savedPos = new THREE.Vector3();
const _savedRot = new THREE.Euler();
const _savedScale = new THREE.Vector3();

/**
 * The creature group's own +X extent ("head") in LOCAL space — independent
 * of the group's current world position/rotation/scale, both of which keep
 * changing after construction (swimming, the size lerp). Species bodies
 * differ enough (tang vs. jellyfish vs. whale shark) that a hardcoded
 * per-species offset table would need constant upkeep; a bounding box read
 * off the actual geometry generalizes to every species for free, at the
 * cost of a one-time transform save/reset/restore (cheap — this runs once
 * per creature, at accessory-attach time, not per frame).
 * @param {THREE.Group} group
 * @returns {number}
 */
export function headExtent(group) {
  _savedPos.copy(group.position);
  _savedRot.copy(group.rotation);
  _savedScale.copy(group.scale);
  group.position.set(0, 0, 0);
  group.rotation.set(0, 0, 0);
  group.scale.set(1, 1, 1);
  group.updateMatrixWorld(true);
  // Box3.setFromObject would also swallow the whale-shark name tag — a
  // THREE.Sprite, which (surprisingly) does carry a `.geometry` a plain
  // Box3 walk counts, an 8.5-unit-wide billboard at y=2.6 that blew headX
  // out past 4 on a body whose real head sits under 2.5. Only Mesh
  // geometry is the creature's actual body, so only Mesh geometry counts.
  _box.makeEmpty();
  group.traverse((o) => { if (o.isMesh) _box.expandByObject(o); });
  group.position.copy(_savedPos);
  group.rotation.copy(_savedRot);
  group.scale.copy(_savedScale);
  group.updateMatrixWorld(true);
  return _box.isEmpty() ? 0.6 : _box.max.x;
}
