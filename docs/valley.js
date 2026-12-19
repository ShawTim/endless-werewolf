// The stage is a lantern-lit alpine market. All scenery is permanent, not rebuilt per match.
import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
const { sin, cos, PI } = Math;
const tau = 2 * PI;

// Static pieces with shared geometry/material render as one draw. Include a local
// parent so walls, timbers and lights always face the same way as their house.
function batch(scene, geometry, material) {
  const transforms = [];
  const part = new T.Object3D();
  let mesh;
  return {
    put(parent, x, y, z, w, h, d, roll = 0, yaw = 0) {
      part.position.set(x, y, z);
      part.rotation.set(0, yaw, roll);
      part.scale.set(w, h, d);
      part.updateMatrix();
      const matrix = part.matrix.clone();
      if (parent) matrix.premultiply(parent.matrixWorld);
      transforms.push(matrix);
      return transforms.length - 1;
    },
    move(index, delta, scratch) {
      mesh.setMatrixAt(index, scratch.multiplyMatrices(delta, transforms[index]));
      mesh.instanceMatrix.needsUpdate = true;
    },
    finish() {
      mesh = new T.InstancedMesh(geometry, material, transforms.length);
      transforms.forEach((m, i) => mesh.setMatrixAt(i, m));
      scene.add(mesh);
    },
  };
}

// Sloping boughs with uneven, drooping tips. Vertex colours shade each tier
// under the one above it instead of drawing seven identical stacked cones.
function spruce(random, sides = 24) {
  const tiers = [];
  for (let layer = 0; layer < 8; layer++) {
    const a = layer / 8;
    const geo = new T.ConeGeometry(0.45 * (1 - a * 0.78), 0.54 - 0.21 * a, sides, 1);
    const p = geo.attributes.position;
    const colors = [];
    const tips = Array.from({ length: sides }, (_, j) => (j % 2 ? 0.45 : 0.85) + random() * 0.25);
    for (let j = 0; j < p.count; j++) {
      const r = Math.hypot(p.getX(j), p.getZ(j));
      const angle = Math.atan2(p.getX(j), p.getZ(j));
      const scale = tips[(Math.round((angle * sides) / tau) + sides) % sides];
      const f = 0.75 + 0.35 * a + 0.14 * sin(angle * 3 + layer);
      p.setXYZ(j, p.getX(j) * scale, p.getY(j) - scale * r * 0.4, p.getZ(j) * scale);
      colors.push(f * 0.82, f, f * 0.94);
    }
    geo.setAttribute('color', new T.Float32BufferAttribute(colors, 3));
    geo.rotateY(layer * 1.7);
    geo.translate(0, 0.6 + layer * 0.132, 0);
    geo.computeVertexNormals();
    tiers.push(geo);
  }
  const tree = mergeGeometries(tiers);
  tiers.forEach((g) => g.dispose());
  return tree;
}

export function buildVillage(scene, { stone, house, smoke, glow }) {
  let seed = 4301;
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  const batches = [];
  const add = (geo, mat) => {
    const group = batch(scene, geo, mat);
    batches.push(group);
    return group.put;
  };
  const box = new T.BoxGeometry(1, 1, 1);
  const wood = new T.MeshStandardMaterial({ color: 0x4b3028, roughness: 0.9 });
  const brass = new T.MeshStandardMaterial({ color: 0xb98143, metalness: 0.55, roughness: 0.39 });
  const light = new T.MeshBasicMaterial({ color: 0xffc370 });
  const timber = add(box, wood);
  const windowPane = add(box, light);
  const caps = batch(scene, new T.CylinderGeometry(0.38, 0.56, 1, 8), brass);
  const lamps = batch(scene, new T.CylinderGeometry(0.48, 0.38, 1, 8), light);
  batches.push(caps, lamps);
  const cap = caps.put;
  const swings = [];
  const halos = [];
  const needles = new T.MeshStandardMaterial({ color: 0x22483f, vertexColors: true, roughness: 0.98 });
  // Bend the crowns on the GPU with a position-dependent phase. No new
  // materials per tree and no per-frame uploads of the forest geometry.
  const windClock = { value: 0 };
  needles.onBeforeCompile = (shader) => {
    shader.uniforms.uWindClock = windClock;
    shader.vertexShader =
      'uniform float uWindClock;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `
      #include <begin_vertex>
      float wave = uWindClock + dot(instanceMatrix[3].xz, vec2(.47,.21));
      float gust = sin(wave)*.033 + sin(wave*2.13)*.014;
      transformed.xz += vec2(gust, .022*cos(wave*.85)) * position.y * position.y;
    `,
      );
  };
  const putPine = add(spruce(random), needles);
  // Use a separate deterministic stream so LOD does not move a single cottage.
  const distantPine = add(
    spruce(() => 0.5, 12),
    needles,
  );
  const trunk = add(new T.CylinderGeometry(0.036, 0.068, 0.7, 7), wood);
  const cobble = add(new T.DodecahedronGeometry(1), stone);
  function pine(a, r, k) {
    const w = k * (0.6 + 0.35 * random()),
      x = cos(a) * r,
      z = sin(a) * r;
    const draw = r >= 20 ? distantPine : putPine;
    draw(null, x, -0.58, z, w, k, w, 0, a);
    trunk(null, x, 0.34 * k - 0.6, z, w, k, w);
  }
  // Two irregular rows of roofs, separated by narrow streets. One tall belfry.
  for (let i = 0; i < 22; i++) {
    const a = ((i + 0.12) * tau) / 22;
    const tower = i === 10;
    const radius = (i % 2 ? 12.8 : 16.6) + random() * 1.8;
    const w = tower ? 2.45 : 2.6 + random() * 1.45;
    const h = tower ? 5.8 : 1.86 + random() * 1.25;
    const d = w * 0.83,
      chimney = !tower && i % 3 === 0;
    const home = house(w, h, d, chimney);
    home.position.set(cos(a) * radius, -0.6, sin(a) * radius);
    home.rotation.y = -PI / 2 - a + (random() - 0.5) * 0.47;
    home.updateMatrixWorld();
    scene.add(home);
    const z = d / 2 + 0.025;
    for (const f of [-1, 1]) {
      timber(home, f * w * 0.476, h / 2, z, 0.125, h, 0.15);
      timber(home, f * w * 0.195, h + h * 0.32, z, w * 0.64, 0.105, 0.11, -f * Math.atan2(h * 0.66, w / 2 + 0.22));
      // Mullioned amber glass, with sills and two shutters.
      const x = f * w * 0.276,
        y = h * 0.49;
      timber(home, x, y, z, w * 0.236, 0.83, 0.1);
      windowPane(home, x, y, z + 0.065, w * 0.17, 0.64, 0.024);
      timber(home, x, y, z + 0.096, 0.045, 0.7, 0.04);
      timber(home, x, y + 0.06, z + 0.096, w * 0.17, 0.05, 0.04);
      timber(home, x, y - 0.425, z + 0.11, w * 0.25, 0.1, 0.24);
      if (i % 3 !== 1) halos.push(...home.localToWorld(new T.Vector3(x, y, z + 0.15)).toArray());
    }
    timber(home, 0, h, z, w + 0.28, 0.17, 0.18);
    timber(home, 0, h * 1.24, z, 0.13, h * 0.55, 0.12);
    timber(home, 0, 0.1, z, w, 0.23, 0.14);
    if (tower) {
      const spire = new T.Mesh(new T.ConeGeometry(1.96, 4.9, 8), new T.MeshStandardMaterial({ color: 0x283743 }));
      spire.position.y = h + 2.44;
      home.add(spire);
      cap(home, 0, h + 4.98, 0, 0.23, 0.62, 0.23);
      for (const k of [-1, 0, 1]) windowPane(home, k * 0.53, h - 0.88, z + 0.06, 0.25, 1.04, 0.09);
    }
    if (chimney) smoke(home.localToWorld(new T.Vector3(w * 0.28, h * 1.42 + 0.35, 0)));
    if (i % 2 === 0) pine(a + 0.08, 10 + random() * 2, 2.8 + random() * 1.8);
    pine(a - 0.13, 13 + random() * 1.4, 1.65 + random() * 1.5);
  }
  for (let i = 0; i < 90; i++) pine(((i + random() * 0.8) * tau) / 90, 20 + random() * 7, 2 + random() * 4.6);
  for (let i = 0; i < 70; i++) {
    const a = (i * tau) / 70,
      r = 8.9 + random() * 1.5;
    const s = 0.34 + random() * 0.64;
    cobble(null, cos(a) * r, -0.53, sin(a) * r, s, s * 0.6, s * 0.85, 0.1, a);
    if (i % 4 === 1) pine(a, r + 0.5, 0.52 + random());
  }

  // Swag lanterns: catenary silhouettes in the mid-ground. Mesh lights use a
  // single additive points pass; no shadow maps or point lights per lantern.
  const point = (i, t) => {
    const a = ((i + 0.25) * tau) / 10,
      b = a + tau / 10;
    return new T.Vector3(
      8.5 * (cos(a) * (1 - t) + cos(b) * t),
      2.56 - 3.4 * t * (1 - t),
      8.5 * (sin(a) * (1 - t) + sin(b) * t),
    );
  };
  const ropes = [];
  for (let i = 0; i < 10; i++) {
    const p = point(i, 0);
    timber(null, p.x, 1.08, p.z, 0.14, 3.34, 0.14);
    cap(null, p.x, 2.75, p.z, 0.26, 0.22, 0.26);
    const curve = new T.CatmullRomCurve3(Array.from({ length: 9 }, (_, k) => point(i, k / 8)));
    ropes.push(new T.TubeGeometry(curve, 12, 0.013, 4));
    for (const t of [0.18, 0.5, 0.82]) {
      const { x, y, z } = point(i, t);
      const size = t === 0.5 ? 0.24 : 0.17;
      const head = cap(null, x, y - 0.045, z, size * 1.27, 0.11, size * 1.27);
      const glass = lamps.put(null, x, y - 0.08 - size * 0.64, z, size, size * 1.3, size);
      const foot = cap(null, x, y - 0.08 - size * 1.36, z, size, 0.075, size);
      swings.push({ x, y, z, head, glass, foot, halo: halos.length / 3, drop: 0.08 + size * 0.64 });
      halos.push(x * 0.994, y - 0.08 - size * 0.64, z * 0.994);
    }
  }
  scene.add(new T.Mesh(mergeGeometries(ropes), wood));
  ropes.forEach((g) => g.dispose());
  const glowGeo = new T.BufferGeometry();
  glowGeo.setAttribute('position', new T.Float32BufferAttribute(halos, 3));
  const haze = new T.PointsMaterial({
    map: glow,
    transparent: true,
    depthWrite: false,
    blending: T.AdditiveBlending,
    color: 0xff9e43,
    size: 2.12,
  });
  scene.add(new T.Points(glowGeo, haze));
  batches.forEach((b) => b.finish());
  const delta = new T.Matrix4(),
    scratch = new T.Matrix4(),
    pivot = new T.Vector3();
  return (night, t) => {
    windClock.value = t * 0.92;
    for (const { x, y, z, head, glass, foot, halo, drop } of swings) {
      const angle = 0.18 * sin(t * 1.84 + x * 0.38 + z * 0.52) + 0.065 * sin(t * 3.2 + x);
      // Translate around the rope attachment, not the lantern centre.
      delta.makeRotationZ(angle);
      pivot.set(x, y, z).applyMatrix4(delta);
      delta.setPosition(x - pivot.x, y - pivot.y, z - pivot.z);
      caps.move(head, delta, scratch);
      caps.move(foot, delta, scratch);
      lamps.move(glass, delta, scratch);
      glowGeo.attributes.position.setXYZ(halo, x * 0.994 + drop * sin(angle), y - drop * cos(angle), z * 0.994);
    }
    glowGeo.attributes.position.needsUpdate = true;
    light.color.setHex(0xffb35b).multiplyScalar(0.53 + night * (1.98 + 0.15 * sin(t * 4)));
    haze.opacity = 0.035 + night * 0.33;
  };
}

export function decorateCouncil(scene, radius, maxAnisotropy, glow) {
  const gilding = new T.MeshStandardMaterial({
    color: 0xd7a965,
    metalness: 0.66,
    roughness: 0.36,
    emissive: 0x5a3617,
    emissiveIntensity: 0.24,
  });
  const trim = (r, y, width) => {
    const mesh = new T.Mesh(new T.TorusGeometry(r, width, 8, 128), gilding);
    mesh.rotation.x = -PI / 2;
    mesh.position.y = y;
    scene.add(mesh);
  };
  const chart = new T.TextureLoader().load('./art/astrolabe.webp');
  chart.colorSpace = T.SRGBColorSpace;
  chart.anisotropy = maxAnisotropy;
  const cloth = new T.Mesh(
    new T.CircleGeometry(radius, 112),
    new T.MeshStandardMaterial({
      map: chart,
      color: 0xfff3df,
      roughness: 0.73,
      metalness: 0.13,
      emissiveMap: chart,
      emissive: 0x454246,
    }),
  );
  cloth.receiveShadow = true;
  cloth.position.y = 0.851;
  cloth.rotation.x = -PI / 2;
  scene.add(cloth);
  trim(radius, 0.845, 0.024);
  trim(radius, 0.756, 0.018);
  trim(3.82, 0.422, 0.014);
  trim(4.31, -0.075, 0.03);
  trim(4.37, -0.47, 0.018);
  trim(2.47, 0.422, 0.012);
  const studs = batch(scene, new T.SphereGeometry(1, 8, 5), gilding);
  for (let i = 0; i < 96; i++) {
    const a = (i * tau) / 96,
      k = i % 4 === 0 ? 0.04 : 0.02;
    studs.put(null, cos(a) * 4.35, -0.275, sin(a) * 4.35, k, k, k);
  }
  studs.finish();
  // Soft foot shadows ground the risers even after the sun sets.
  const shadow = new T.MeshBasicMaterial({
    map: glow,
    color: 0x000000,
    transparent: true,
    opacity: 0.8,
    depthWrite: false,
  });
  for (const [r, y] of [
    [7, 0.423],
    [13, -0.595],
  ]) {
    const shade = new T.Mesh(new T.PlaneGeometry(r, r), shadow);
    shade.position.y = y;
    shade.rotation.x = -PI / 2;
    scene.add(shade);
  }
}
