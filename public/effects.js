// Render pipeline: composer with bloom + filmic output, plus an FPS
// watchdog that degrades gracefully (bloom off → fewer pixels) instead of
// letting the reef chug.

import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

const BLOOM = { strength: 0.45, radius: 0.7, threshold: 0.66 };
const WATCH_WINDOW = 60; // frames in the rolling average
const DEGRADE_FPS = 40;

export function createPipeline(renderer, scene, camera, onDegrade) {
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;

  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new UnrealBloomPass(
    new THREE.Vector2(innerWidth, innerHeight),
    BLOOM.strength, BLOOM.radius, BLOOM.threshold
  );
  composer.addPass(bloom);
  composer.addPass(new OutputPass());

  let level = 0; // 0 full, 1 no bloom, 2 no bloom + DPR 1
  let acc = 0;
  let frames = 0;
  let slowStreak = 0;
  const levelListeners = [];

  function degrade() {
    level += 1;
    if (level === 1) {
      bloom.enabled = false;
    } else if (level === 2) {
      renderer.setPixelRatio(1);
      composer.setPixelRatio(1);
    }
    onDegrade?.(level);
    for (const fn of levelListeners) fn(level);
  }

  return {
    bloom,
    onLevel(fn) {
      levelListeners.push(fn);
    },
    render(dt) {
      // Rolling FPS watchdog — one-way degradation, checked once per window.
      acc += dt;
      if (++frames >= WATCH_WINDOW) {
        const fps = frames / acc;
        slowStreak = fps < DEGRADE_FPS ? slowStreak + 1 : 0;
        if (slowStreak >= 2 && level < 2) {
          degrade();
          slowStreak = 0;
        }
        acc = 0;
        frames = 0;
      }
      composer.render();
    },
    resize(w, h) {
      composer.setSize(w, h);
      bloom.resolution.set(w, h);
    },
  };
}
