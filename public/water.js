// The water surface, seen from below: layered moving waves with a bright
// Snell's-window glow that tracks the camera. This is what anchors the
// sense of "up" underwater.

import * as THREE from 'three';

const SURFACE_Y = 15;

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

        // Snell's window: the bright disc directly above the viewer.
        float dist = length(vWorld.xz - uCam.xz);
        float window = smoothstep(46.0, 6.0, dist);

        float sparkle = smoothstep(0.55, 1.0, w * 0.5 + w2 + 0.35);
        vec3 col = mix(uBase, uBright, window * 0.75 + sparkle * 0.35);
        float alpha = 0.14 + window * 0.34 + sparkle * 0.2;

        // Fade the far edges so the plane never shows a hard rim.
        alpha *= smoothstep(125.0, 70.0, dist);
        gl_FragColor = vec4(col, alpha);
      }`,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.rotation.x = Math.PI / 2;
  mesh.position.y = SURFACE_Y;
  scene.add(mesh);

  return {
    update(t, camera) {
      material.uniforms.uTime.value = t;
      material.uniforms.uCam.value.copy(camera.position);
    },
  };
}
