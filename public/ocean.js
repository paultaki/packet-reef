// Environment: water-column gradient, light shafts, caustic floor shimmer,
// bubbles, marine snow, kelp, rocks. Pure scenery — no traffic data here.

import * as THREE from 'three';

const FLOOR_Y = -12;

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

function causticsTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const ctx = c.getContext('2d');
  ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 60; i++) {
    const x = Math.random() * 256, y = Math.random() * 256, r = 14 + Math.random() * 30;
    ctx.strokeStyle = `rgba(170, 235, 255, ${0.05 + Math.random() * 0.1})`;
    ctx.lineWidth = 1.5 + Math.random() * 2;
    ctx.beginPath();
    ctx.arc(x, y, r, Math.random() * Math.PI * 2, Math.random() * Math.PI * 2 + 2.5);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 3);
  return tex;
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
  scene.add(backdrop());

  scene.add(new THREE.HemisphereLight(0x9fd8e8, 0x0b2231, 0.95));
  const sun = new THREE.DirectionalLight(0xcfeaff, 1.15);
  sun.position.set(10, 32, 14);
  scene.add(sun);
  scene.add(new THREE.AmbientLight(0x1c4a5e, 0.5));

  // Floor + caustic shimmer (two counter-scrolling additive layers).
  // Big enough that the far edge sits past the fog melt distance —
  // otherwise the floor/backdrop seam draws a hard horizon line.
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(320, 170),
    new THREE.MeshStandardMaterial({ color: 0x32474a, roughness: 1 })
  );
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = FLOOR_Y;
  scene.add(floor);

  const causticLayers = [];
  for (const [speed, opacity] of [[0.012, 0.13], [-0.009, 0.09]]) {
    const tex = causticsTexture();
    tex.repeat.set(7, 7);
    const layer = new THREE.Mesh(
      new THREE.PlaneGeometry(320, 170),
      new THREE.MeshBasicMaterial({
        map: tex, transparent: true, opacity,
        blending: THREE.AdditiveBlending, depthWrite: false,
      })
    );
    layer.rotation.x = -Math.PI / 2;
    layer.position.y = FLOOR_Y + 0.06 + causticLayers.length * 0.03;
    scene.add(layer);
    causticLayers.push({ tex, speed });
  }

  // God-ray shafts.
  const shafts = [];
  const shaftMat = new THREE.MeshBasicMaterial({
    color: 0xbfe9ff, transparent: true, opacity: 0.06,
    blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
  });
  for (let i = 0; i < 7; i++) {
    const w = 2.5 + Math.random() * 3.5;
    const shaft = new THREE.Mesh(new THREE.PlaneGeometry(w, 34), shaftMat.clone());
    shaft.position.set(-26 + i * 9 + Math.random() * 3, 6, -8 - Math.random() * 4);
    shaft.rotation.z = 0.12 + Math.random() * 0.1;
    shaft.material.opacity = 0.05 + Math.random() * 0.06;
    scene.add(shaft);
    shafts.push({ mesh: shaft, base: shaft.rotation.z, o: shaft.material.opacity, ph: Math.random() * 6 });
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

  // Rocks.
  const rockMat = new THREE.MeshStandardMaterial({ color: 0x2c4452, roughness: 1, flatShading: true });
  for (let i = 0; i < 6; i++) {
    const rock = new THREE.Mesh(new THREE.DodecahedronGeometry(1, 0), rockMat);
    rock.position.set((Math.random() - 0.5) * 60, FLOOR_Y + 0.4, -6 - Math.random() * 8);
    rock.scale.set(1 + Math.random() * 2, 0.7 + Math.random(), 1 + Math.random());
    rock.rotation.set(Math.random(), Math.random(), Math.random());
    scene.add(rock);
  }

  function update(dt, t, motion) {
    for (const { tex, speed } of causticLayers) tex.offset.x += speed * dt * 60 * 0.016 * motion;

    for (const s of shafts) {
      s.mesh.rotation.z = s.base + Math.sin(t * 0.12 + s.ph) * 0.03 * motion;
      s.mesh.material.opacity = s.o * (0.8 + 0.2 * Math.sin(t * 0.3 + s.ph));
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

  return { update };
}
