import * as T from 'three';

// Public occupations only. Each entry selects a tailoring pattern from the
// shared atelier, a wool colour and a hand prop, independent of the deal.
const wardrobe = [
  ['The Inspector', 0, 0x213947, 0x887c70, 0xd7a17a],
  ['The Innkeeper', 1, 0xead4b8, 0x713b2c, 0xf1bf96],
  ['The Gambler', 3, 0x351e49, 0x251721, 0xc98d64],
  ['The Teacher', 4, 0x294568, 0x583523, 0xe1ac82],
  ['The Reporter', 5, 0xa94529, 0x321e17, 0xf4c89d],
  ['The Musician', 2, 0x702d3b, 0xb4602f, 0xdd9e73],
  ['The Apothecary', 1, 0x13473e, 0x97887d, 0xe2ab80],
  ['The Engineer', 5, 0x193c62, 0x3c2a1e, 0xc99371],
];

export function classicPlayers(data, zh) {
  return data.report.players.map((name, index) => {
    const person = data.cast.find((p) => p.name === name);
    const found = wardrobe.findIndex(([who]) => who === name);
    const occupation = found < 0 ? index : found;
    const [, cut, accent, hair, skin] = wardrobe[occupation];
    const color = person?.color ?? 0xa89470;
    return {
      id: String(index + 1),
      name,
      name_zh: person?.name_zh || name,
      persona: (zh && person?.persona_zh) || person?.persona || '',
      title: person?.title || '',
      title_zh: person?.title_zh || '',
      color,
      body: color,
      accent,
      hair,
      skin,
      cut,
      occupation,
    };
  });
}

// A closed lantern stays on each vacant plinth. The same neutral marker
// is used after a night loss and an expulsion; it encodes no allegiance.
export function seatLantern() {
  const lantern = new T.Group();
  const bronze = new T.MeshStandardMaterial({ color: 0x90683e, metalness: 0.63, roughness: 0.43 });
  const window = new T.MeshStandardMaterial({
    color: 0x202c38,
    roughness: 0.38,
    emissive: 0x263b48,
    emissiveIntensity: 0.65,
  });
  const parts = [
    [0.18, 0.21, 0.055, 0, bronze],
    [0.14, 0.148, 0.24, 0.14, window],
    [0.057, 0.199, 0.125, 0.32, bronze],
  ];
  for (const [rt, rb, h, y, m] of parts) {
    const mesh = new T.Mesh(new T.CylinderGeometry(rt, rb, h, 6), m);
    mesh.position.y = y;
    lantern.add(mesh);
  }
  const handle = new T.Mesh(new T.TorusGeometry(0.062, 0.012, 6, 16), bronze);
  handle.position.y = 0.42;
  lantern.add(handle);
  lantern.position.y = -0.064;
  lantern.visible = false;
  return lantern;
}

// Props are built around the grip so the stage, avatar and turntable use the
// same geometry and the actor can lift an item without detaching from it.
export function classicProp(player, head, left, right, leftGrip, rightGrip) {
  const prop = new T.Group();
  const id = player.occupation;
  const useLeft = [3, 4, 5, 6].includes(id);
  (useLeft ? left : right).add(prop);
  prop.position.copy(useLeft ? leftGrip : rightGrip);
  prop.position.z += 0.06;
  prop.rotation.set(-0.14, useLeft ? -0.25 : 0.21, useLeft ? 0.36 : -0.36);
  const mat = (color, metalness = 0) => new T.MeshStandardMaterial({ color, metalness, roughness: 0.46 });
  const brass = mat(0xf3bc58, 0.5),
    wood = mat(0x723c25),
    ink = mat(0x282133),
    paper = mat(0xffebbe),
    scarlet = mat(0xbc332d);
  function part(geometry, material, x, y, z, parent = prop) {
    const mesh = new T.Mesh(geometry, material);
    mesh.position.set(x, y, z);
    parent.add(mesh);
    return mesh;
  }
  const box = (m, x, y, z, w, h, d) => part(new T.BoxGeometry(w, h, d), m, x, y, z);
  const circle = (m, x, y, z, r, t, parent) => part(new T.TorusGeometry(r, t, 8, 30), m, x, y, z, parent);
  const disc = (m, x, y, z, r, h) => part(new T.CylinderGeometry(r, r, h, 22), m, x, y, z);
  switch (id) {
    case 0: {
      // Magnifying glass
      disc(wood, 0, 0.047, 0, 0.017, 0.225);
      circle(brass, 0, 0.248, 0, 0.098, 0.014);
      const glass = mat(0x8ddefa);
      glass.transparent = true;
      glass.opacity = 0.38;
      glass.depthWrite = false;
      part(new T.CircleGeometry(0.09, 24), glass, 0, 0.248, 0);
      break;
    }
    case 1: {
      // Oak tankard, brass hoops and froth
      disc(wood, 0.052, 0.06, 0.01, 0.083, 0.17);
      for (const y of [-0.008, 0.13]) disc(brass, 0.052, y, 0.01, 0.086, 0.02);
      circle(brass, -0.032, 0.06, 0.01, 0.057, 0.013);
      for (const x of [0, 0.042, 0.091]) part(new T.SphereGeometry(0.046, 12, 8), paper, x, 0.145, 0.018);
      break;
    }
    case 2: {
      // A fan of playing cards, not the game role deck
      for (const k of [-1, 0, 1]) {
        const card = box(paper, k * 0.063, 0.092, k * 0.012, 0.12, 0.19, 0.009);
        card.rotation.z = -k * 0.4;
        const pip = part(new T.BoxGeometry(0.035, 0.035, 0.004), k === 0 ? ink : scarlet, 0, 0.035, 0.006, card);
        pip.rotation.z = Math.PI / 4;
      }
      break;
    }
    case 3: {
      // Cloth-bound schoolbook
      box(wood, -0.035, 0.07, 0.022, 0.205, 0.246, 0.065);
      box(paper, -0.04, 0.07, 0.028, 0.2, 0.233, 0.052);
      box(scarlet, -0.035, 0.07, 0.058, 0.205, 0.246, 0.014);
      box(brass, 0.045, 0.07, 0.068, 0.014, 0.246, 0.006);
      circle(brass, -0.047, 0.079, 0.07, 0.042, 0.006);
      break;
    }
    case 4: {
      // Quill
      const feather = part(new T.SphereGeometry(1, 14, 12), paper, 0, 0.175, 0);
      feather.scale.set(0.056, 0.16, 0.014);
      box(ink, 0, 0.113, 0.014, 0.009, 0.39, 0.01);
      for (let k = 0; k < 4; k++)
        box(brass, -0.024, 0.14 + 0.032 * k, 0.015, 0.052, 0.006, 0.006).rotation.z = -0.42;
      break;
    }
    case 5: {
      // Pear-shaped travel lute
      const bell = part(new T.SphereGeometry(1, 20, 14), wood, 0, -0.086, 0.03);
      bell.scale.set(0.134, 0.162, 0.06);
      part(new T.CircleGeometry(0.049, 18), ink, 0, -0.045, 0.091);
      box(wood, 0, 0.123, 0.03, 0.046, 0.293, 0.054);
      for (const x of [-0.012, 0, 0.012]) box(brass, x, 0.05, 0.094, 0.003, 0.38, 0.004);
      for (const y of [0.225, 0.257]) box(brass, 0, y, 0.03, 0.09, 0.015, 0.019);
      break;
    }
    case 6: {
      // Corked glass bottle
      const emerald = mat(0x38c5a3, 0.24);
      part(new T.SphereGeometry(0.094, 24, 16), emerald, 0, 0.067, 0.022);
      disc(emerald, 0, 0.167, 0.022, 0.039, 0.1);
      disc(brass, 0, 0.21, 0.022, 0.048, 0.025);
      disc(wood, 0, 0.238, 0.022, 0.03, 0.034);
      part(new T.SphereGeometry(0.028, 12, 8), paper, -0.041, 0.109, 0.09);
      break;
    }
    case 7: {
      // Brass cog and goggles
      circle(brass, 0, 0.098, 0.028, 0.105, 0.022);
      for (let k = 0; k < 8; k++) {
        const a = (k * Math.PI) / 4;
        box(brass, 0.128 * Math.sin(a), 0.098 + 0.128 * Math.cos(a), 0.028, 0.037, 0.045, 0.033).rotation.z = -a;
      }
      for (const s of [-1, 1]) {
        circle(brass, s * 0.12, 0.235, 0.378, 0.094, 0.017, head);
        part(new T.CircleGeometry(0.087, 24), ink, s * 0.12, 0.235, 0.376, head);
      }
      break;
    }
  }
  return prop;
}
