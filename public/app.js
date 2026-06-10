// Packet Reef bootstrap: renderer, camera, SSE wiring, animation loop.

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { buildOcean } from './ocean.js';
import { Reef } from './fish.js';
import { createHud } from './hud.js';

const mount = document.getElementById('scene');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');

const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
mount.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(55, innerWidth / innerHeight, 0.1, 220);
camera.position.set(0, 4, 30);

const controls = new OrbitControls(camera, renderer.domElement);
controls.target.set(0, 1.6, -4);
controls.enableDamping = true;
controls.dampingFactor = 0.06;
controls.enablePan = false;
controls.minDistance = 12;
controls.maxDistance = 60;
controls.maxPolarAngle = Math.PI * 0.62;
controls.minPolarAngle = Math.PI * 0.3;

const ocean = buildOcean(scene);
const reef = new Reef(scene);
const hud = createHud();

let lastInteraction = 0;
controls.addEventListener('start', () => { lastInteraction = performance.now(); });

// ---- live data ----

let lastSnapshot = null;
const events = new EventSource('/events');

events.addEventListener('sample', (e) => {
  lastSnapshot = JSON.parse(e.data);
  reef.applySnapshot(lastSnapshot);
  hud.update(lastSnapshot);
});
events.addEventListener('status', (e) => hud.setStatus(JSON.parse(e.data)));
events.onerror = () => hud.setStatus({ state: 'reconnecting' });
events.onopen = () => { if (!lastSnapshot) hud.setStatus({ state: 'connecting' }); };

// Debug/verification hook (used by automated tests and curious humans).
window.__reef = {
  get snapshot() { return lastSnapshot; },
  population: () => reef.population(),
  creatures: () => reef.creatures.size,
};

// ---- loop ----

let last = performance.now();
let t = 0;

function frame() {
  const now = performance.now();
  const dt = Math.min((now - last) / 1000, 0.1);
  last = now;
  t += dt;
  const motion = reduced.matches ? 0.35 : 1;
  reef.motion = motion;

  ocean.update(dt, t, motion);
  reef.update(dt, t);

  // Gentle cinematic sway when the user isn't driving the camera.
  if (!reduced.matches && performance.now() - lastInteraction > 4000) {
    camera.position.x += (Math.sin(t * 0.1) * 2.4 - camera.position.x) * dt * 0.3;
    camera.position.y += (1.5 + Math.sin(t * 0.07) * 1.1 - camera.position.y) * dt * 0.3;
  }
  controls.update();
  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}
frame();

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});
