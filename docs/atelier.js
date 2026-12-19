// Costumes are keyed to the permanent persona, never a hidden card or seat number.
import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
const { sin, cos, PI } = Math;
const tau = 2 * PI;
const cast = [
  ['The Prosecutor', 'Blaze'],
  ['The Therapist', 'SafetySam'],
  ['The Chaos Agent', 'Twister'],
  ['The Gut Player', 'ConspiBro'],
  ['The Statistician', 'Dr. Pizza'],
  ['The Underdog', 'EasyBake'],
];
export function persona(player) {
  return player.occupation == null ? cast.findIndex((names) => names.includes(player.name_en || player.name)) : 6 + player.occupation;
}
const vec = (p) => new T.Vector3(...p);
const surface = (color, props) => new T.MeshStandardMaterial({ color, roughness: 0.73, ...props });

// Vary the lower contour, sculpt a nose and model the cheeks in the existing
// spherical UV space. No separate nose mesh or seams around the eyes.
export function sculptHead(player) {
  const id = persona(player);
  const geo = new T.SphereGeometry(0.36, 72, 48);
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i),
      y = p.getY(i),
      z = p.getZ(i);
    const jaw = T.MathUtils.smoothstep(-y, 0.005, 0.31);
    const puff = (cx, cy, w, h) => Math.exp(-(((Math.abs(x) - cx) / w) ** 2 + ((y - cy) / h) ** 2));
    const depth =
      0.045 * puff(0, -0.062, 0.046, 0.058) +
      0.016 * puff(0.165, -0.077, 0.095, 0.066) -
      0.009 * puff(0.115, 0.022, 0.084, 0.048);
    p.setXYZ(i, x * (1 - jaw * (id === 3 ? 0.04 : 0.16)), y * (1 + jaw * 0.058), z + (z > 0 ? depth : 0));
  }
  geo.computeVertexNormals();
  return geo;
}

// Create a stable pivot on each arm. Preserve the original Euler pose when
// the character lets the prop hang; orient it in chest space when raised.
export function holdProp(rig, pose, weight) {
  if (!rig.prop) return;
  const prop = rig.prop;
  const rest = rig.propRest;
  prop.quaternion.copy(rest);
  if (!pose?.prop || weight <= 0) return;
  const target = gripRotation.setFromEuler(gripAngles.set(...pose.prop));
  target.premultiply(inverseArm.copy(prop.parent.quaternion).invert());
  prop.quaternion.slerp(target, weight);
}
const gripAngles = new T.Euler();
const gripRotation = new T.Quaternion();
const inverseArm = new T.Quaternion();

export function soundingBlock() {
  const block = new T.Group();
  const walnut = surface(0x6c3821);
  const brass = surface(0xe0a554, { metalness: 0.52, roughness: 0.32 });
  const profile = [
    [0.001, 0],
    [0.14, 0],
    [0.14, 0.05],
    [0.084, 0.094],
    [0.06, 0.23],
    [0.086, 0.37],
    [0.147, 0.4],
    [0.147, 0.46],
    [0.001, 0.46],
  ];
  const post = new T.Mesh(
    new T.LatheGeometry(
      profile.map((p) => new T.Vector2(...p)),
      24,
    ),
    walnut,
  );
  block.add(post);
  for (const y of [0.05, 0.42]) {
    const band = new T.Mesh(new T.TorusGeometry(0.145, 0.009, 6, 24), brass);
    band.rotation.x = Math.PI / 2;
    band.position.y = y;
    block.add(band);
  }
  block.position.set(0.415, -0.18, 0.54);
  block.scale.y = 1.18;
  return block;
}

// An expression atlas is uploaded once. Changing frames only offsets UVs;
// no Canvas2D work or texture uploads during dialogue.
export function expressionMap(player, paint, portrait) {
  const count = portrait ? 1 : 5;
  const canvas = document.createElement('canvas');
  const w = 768,
    h = w / 2;
  canvas.width = w;
  canvas.height = h * count;
  const pen = canvas.getContext('2d');
  for (let f = 0; f < count; f++) {
    pen.save();
    pen.translate(0, h * f);
    pen.beginPath();
    pen.rect(0, 0, w, h);
    pen.clip();
    paint(player, pen, w, h, f);
    pen.restore();
  }
  const tex = new T.CanvasTexture(canvas);
  tex.colorSpace = T.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.repeat.y = 1 / count;
  tex.offset.y = 1 - 1 / count;
  return tex;
}

export function animateFace(
  rig,
  index,
  t,
  { sleepW = 0, speakW = 0, moodType = 0, moodW = 0, dead = false, react = null } = {},
) {
  const blink = (t + index * 1.51) % (3.4 + index * 0.28) < 0.135;
  let frame = 0;
  if (sleepW > 0.6 || dead || blink) frame = 1;
  else if (react || (moodW > 0.55 && moodType < 0)) frame = 4;
  else if (moodW > 0.55) frame = 3;
  else if (speakW > 0.28) {
    const syllable = 0.58 * sin(14.2 * t) + 0.28 * sin(31 * t + 0.6) + 0.14 * sin(6.4 * t);
    frame = syllable > 0.32 ? 3 : syllable > -0.32 ? 2 : 0;
  }
  rig.face.offset.y = 1 - (frame + 1) * rig.face.repeat.y;
}

// Swept, tapered volumes for fringe, feathers, scarf tails and stray curls.
function lock(points, width, flat = 0.7) {
  const path = new T.CatmullRomCurve3(points.map(vec));
  const geo = new T.TubeGeometry(path, 12, 1, 8, false);
  const p = geo.attributes.position;
  for (let i = 0; i <= 12; i++) {
    const u = i / 12,
      c = path.getPointAt(u);
    const radius = width * (0.02 + Math.pow(sin(PI * u), 0.61) * (1.35 - 0.8 * u));
    for (let j = 0; j <= 8; j++) {
      const k = i * 9 + j;
      p.setXYZ(
        k,
        c.x + (p.getX(k) - c.x) * radius,
        c.y + (p.getY(k) - c.y) * radius,
        c.z + (p.getZ(k) - c.z) * radius * flat,
      );
    }
  }
  geo.computeVertexNormals();
  return geo;
}

// Bake fixed details by colour within each bone. A braid, for example, is a
// single draw rather than one mesh for every lock of hair.
function details(parent) {
  const parts = new Map();
  function add(mat, geo, xyz = [0, 0, 0], angle = [0, 0, 0], scale = [1, 1, 1]) {
    if (!parts.has(mat)) parts.set(mat, []);
    const m = new T.Matrix4().compose(vec(xyz), new T.Quaternion().setFromEuler(new T.Euler(...angle)), vec(scale));
    geo.applyMatrix4(m);
    parts.get(mat).push(geo);
  }
  return {
    add,
    bead: (mat, p, s) => add(mat, new T.SphereGeometry(1, 14, 10), p, undefined, s),
    line: (mat, pts, r) =>
      add(mat, new T.TubeGeometry(new T.CatmullRomCurve3(pts.map(vec)), Math.max(10, pts.length * 2), r, 6)),
    curl: (mat, pts, r, flat) => add(mat, lock(pts, r, flat)),
    ring: (mat, r, t, p, scale) => add(mat, new T.TorusGeometry(r, t, 8, 48), p, [PI / 2, 0, 0], scale),
    bake() {
      for (const [mat, gs] of parts) {
        const merged = gs.length === 1 ? gs[0] : mergeGeometries(gs);
        if (gs.length > 1) gs.forEach((g) => g.dispose());
        const m = new T.Mesh(merged, mat);
        m.castShadow = true;
        parent.add(m);
      }
    },
  };
}

function headdress(head, player, gold, leather, gem) {
  const id = player.cut ?? persona(player),
    h = details(head);
  const hair = surface(new T.Color(player.hair).lerp(new T.Color(0x855435), 0.12), { roughness: 0.52 });
  const sheen = surface([0x715a55, 0x995536, 0xc26832, 0x48332c, 0x4d4752, 0xe4a452][id] ?? 0x724723);
  // Side locks follow the temple down to either side of the cheek.
  for (const s of [-1, 1]) {
    const long = id === 1;
    h.curl(
      hair,
      [
        [s * 0.11, 0.34, 0.03],
        [s * 0.275, 0.22, 0.205],
        [s * 0.33, 0.025, 0.15],
        [s * 0.315, long ? -0.33 : -0.115, 0.139],
      ],
      long ? 0.103 : 0.07,
    );
    if (long) {
      h.curl(
        sheen,
        [
          [s * 0.295, 0.2, 0.223],
          [s * 0.33, 0.05, 0.2],
          [s * 0.34, -0.1, 0.185],
          [s * 0.305, -0.315, 0.155],
        ],
        0.019,
      );
      h.bead(gold, [s * 0.39, -0.088, 0.05], [0.019, 0.053, 0.019]);
    }
  }
  if (id !== 3 && id !== 5) {
    // A layered side part and individually tapered locks over the old hair cap.
    const dir = id === 1 || id === 5 ? -1 : 1;
    for (let k = 0; k < 5; k++) {
      const f = k / 4;
      const pts = [
        [-dir * 0.21, 0.27, 0.095],
        [-dir * 0.093, 0.38 - 0.134 * f, 0.16 + 0.127 * f],
        [dir * (0.16 - 0.04 * f), 0.345 - 0.173 * f, 0.168 + 0.15 * f],
        [dir * (0.38 - 0.2 * f), 0.108 - 0.074 * f, 0.07 + 0.212 * f],
      ];
      h.curl(hair, pts, 0.083 - 0.009 * f);
      h.curl(
        sheen,
        pts.map(([x, y, z], i) => [x, y + (i === 1 ? 0.042 : 0), z + (i === 2 ? 0.05 : 0)]),
        0.013,
        0.55,
      );
    }
  }
  if (id === 0) {
    // Silver temples, swept back crest and a pointed chin beard.
    for (const s of [-1, 1])
      h.curl(
        sheen,
        [
          [s * 0.3, 0.239, 0.175],
          [s * 0.35, 0.135, 0.19],
          [s * 0.334, -0.052, 0.16],
        ],
        0.041,
      );
    h.curl(
      hair,
      [
        [0, -0.19, 0.31],
        [0, -0.265, 0.253],
        [0, -0.394, 0.169],
      ],
      0.085,
      0.49,
    );
  } else if (id === 1) {
    h.bead(hair, [0, 0.205, -0.331], [0.225, 0.22, 0.22]);
    h.ring(gold, 0.18, 0.015, [0, 0.295, -0.33]);
    for (let i = 0; i < 6; i++)
      h.bead(
        i % 2 ? gem : gold,
        [0.32 + 0.067 * cos((i * PI) / 3), 0.16 + 0.067 * sin((i * PI) / 3), 0.239],
        [0.041, 0.044, 0.029],
      );
    h.bead(gold, [0.32, 0.16, 0.267], [0.043, 0.043, 0.03]);
  } else if (id === 2) {
    for (let k = 0; k < 7; k++) {
      const a = k * 2.4;
      h.curl(
        k % 3 === 0 ? sheen : hair,
        [
          [0, 0.26, 0],
          [0.19 * cos(a), 0.36, 0.19 * sin(a)],
          [0.36 * cos(a), 0.49 + 0.054 * sin(k), 0.31 * sin(a)],
        ],
        0.095,
        1,
      );
    }
    for (const s of [-1, 1]) h.add(gold, new T.TorusGeometry(0.068, 0.012, 6, 22), [s * 0.383, -0.088, 0]);
  } else if (id === 3 || id === 4) {
    // Folded felt brim for the gambler, crooked night-blue scholar's cap for the statistician.
    const scholar = id === 4;
    const felt = surface(scholar ? 0x1b3d73 : 0x38252a, { side: T.DoubleSide });
    const profile = scholar
      ? [
          [0.49, 0.155],
          [0.54, 0.158],
          [0.46, 0.19],
          [0.404, 0.196],
          [0.346, 0.33],
          [0.264, 0.445],
          [0.175, 0.55],
          [0.093, 0.62],
          [0.001, 0.645],
        ]
      : [
          [0.48, 0.16],
          [0.56, 0.17],
          [0.477, 0.195],
          [0.405, 0.195],
          [0.388, 0.324],
          [0.305, 0.43],
          [0.11, 0.49],
          [0.001, 0.483],
        ];
    const hat = new T.LatheGeometry(
      profile.map((p) => new T.Vector2(...p)),
      64,
    );
    const pos = hat.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i),
        y = pos.getY(i),
        z = pos.getZ(i);
      if (scholar) pos.setX(i, x + 0.34 * T.MathUtils.smoothstep(y, 0.3, 0.66) ** 2);
      else pos.setY(i, y + Math.max(0, Math.hypot(x, z) - 0.415) * (0.77 + 0.67 * cos(3 * Math.atan2(x, z))));
    }
    hat.computeVertexNormals();
    h.add(felt, hat);
    h.ring(leather, 0.386, 0.045, [0, 0.236, 0]);
    h.ring(gold, 0.401, 0.011, [0, 0.27, 0]);
    h.bead(gold, [0, 0.237, 0.421], [0.059, 0.059, 0.016]);
    h.bead(gem, [0, 0.237, 0.438], [0.035, 0.039, 0.012]);
    if (scholar) {
      h.line(
        gold,
        [
          [0.318, 0.634, 0],
          [0.399, 0.533, 0],
          [0.412, 0.432, 0],
        ],
        0.008,
      );
      h.bead(gold, [0.412, 0.41, 0], [0.029, 0.052, 0.029]);
      for (let k = 0; k < 8; k++)
        h.add(
          gold,
          new T.SphereGeometry(0.027, 6, 4),
          [0.312 * cos((tau * k) / 8), 0.381, 0.312 * sin((tau * k) / 8)],
          undefined,
          [0.73, 1.4, 0.73],
        );
    } else {
      h.curl(
        sheen,
        [
          [0.31, 0.215, 0.27],
          [0.455, 0.375, 0.17],
          [0.63, 0.58, 0.04],
        ],
        0.073,
      );
      h.line(
        gold,
        [
          [0.31, 0.215, 0.278],
          [0.455, 0.375, 0.224],
          [0.63, 0.58, 0.04],
        ],
        0.008,
      );
    }
  } else if (id === 5) {
    const cap = surface(player.occupation===7 ? 0x724629 : 0x436347);
    h.bead(cap, [-0.032, 0.294, -0.058], [0.45, 0.252, 0.436]);
    for (let i = 0; i < 4; i++) {
      const x = -0.205 + 0.129 * i;
      h.curl(
        hair,
        [
          [x, 0.264, 0.23],
          [x + 0.03, 0.175, 0.346],
          [x - 0.065, 0.082 + Math.abs(x) * 0.27, 0.353 - Math.abs(x) * 0.27],
        ],
        0.064,
        0.64,
      );
    }
    h.ring(leather, 0.405, 0.029, [0, 0.222, -0.024]);
    h.curl(
      gem,
      [
        [0.308, 0.19, 0.23],
        [0.414, 0.354, 0.16],
        [0.545, 0.55, 0.067],
      ],
      0.061,
    );
  }
  // Wire rims float just in front of the UV eyes, not inside the skull.
  if (id === 1 || id === 4) {
    for (const s of [-1, 1]) {
      h.add(gold, new T.TorusGeometry(0.098, 0.009, 7, 28), [s * 0.131, 0.021, 0.361], [0, s * 0.26, 0]);
      h.line(
        gold,
        [
          [s * 0.222, 0.021, 0.34],
          [s * 0.319, 0.02, 0.25],
          [s * 0.385, 0.01, 0.017],
        ],
        0.008,
      );
    }
    h.line(
      gold,
      [
        [-0.04, 0.027, 0.383],
        [0, 0.044, 0.393],
        [0.04, 0.027, 0.383],
      ],
      0.009,
    );
  }
  h.bake();
}

// Cut a single pleated cloak from the neck to a scalloped hem. Shoulder width,
// neckline, opening, length, number of folds and lining vary by character.
function mantle(body, id, cloth, gold) {
  const length = [0.72, 0.37, 0.46, 0.53, 0.77, 0.39][id] ?? 0.44;
  const open = [0.63, 0.28, 0.49, 0.41, 0.57, 0.23][id] ?? 0.45;
  const folds = [14, 10, 9, 12, 15, 8][id] ?? 10;
  const geo = new T.PlaneGeometry(1, 1, 80, 14);
  const p = geo.attributes.position;
  const edge = [];
  for (let j = 0; j <= 14; j++)
    for (let i = 0; i <= 80; i++) {
      const t = j / 14,
        u = i / 80;
      const gap = open + T.MathUtils.smoothstep(t, 0.37, 0.95) * (0.96 - open * 0.37);
      const a = gap + u * (tau - 2 * gap) + (id === 2 ? 0.22 : 0);
      const side = Math.abs(sin(a));
      const fold = cos(u * folds * tau);
      const flare = 1 - (1 - Math.min(1, t * 1.74)) ** 2;
      const width = 0.175 + 0.26 * flare + 0.035 * t + (0.008 + 0.019 * t) * fold;
      const back = 0.5 - 0.5 * cos(a);
      const depth = length * (0.34 + 0.66 * back);
      const x = width * sin(a);
      const z = (0.165 + 0.191 * flare + 0.05 * t + 0.019 * t * fold) * cos(a) - 0.082 * t * back;
      const y = 0.832 - 0.175 * t - depth * t * t - side * 0.063 * t - 0.011 * fold * t * t;
      p.setXYZ(j * 81 + i, x, y, z);
      if (j === 14) edge.push([x, y, z]);
    }
  geo.computeVertexNormals();
  // Gold thread at the hem and a guild rosette centred on the back.
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 256;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#' + cloth.color.getHexString();
  ctx.fillRect(0, 0, 1024, 256);
  ctx.strokeStyle = ctx.fillStyle = '#e2b66d';
  ctx.lineWidth = 3;
  ctx.strokeRect(7, 3, 1010, 237);
  ctx.strokeRect(15, 3, 994, 230);
  for (let k = 0; k < 32; k++) {
    ctx.save();
    ctx.translate(k * 31 + 31, 216);
    ctx.rotate(PI / 4);
    ctx.fillRect(-3, -3, 6, 6);
    ctx.restore();
  }
  ctx.translate(512, 146);
  ctx.scale(1.12, 1);
  ctx.beginPath();
  ctx.arc(0, 0, 47, 0, tau);
  ctx.stroke();
  const points = 5 + Math.max(0, id);
  ctx.beginPath();
  for (let j = 0; j < 2 * points; j++) {
    const r = j % 2 === 0 ? 43 : 16,
      a = (j * PI) / points;
    ctx.lineTo(r * sin(a), -r * cos(a));
  }
  ctx.closePath();
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(0, 0, 7, 0, tau);
  ctx.fill();
  cloth.color.setHex(0xffffff);
  cloth.map = new T.CanvasTexture(c);
  cloth.map.colorSpace = T.SRGBColorSpace;
  const cape = new T.Mesh(geo, cloth);
  cape.name = 'mantle';
  body.add(cape);
  const binding = new T.Mesh(new T.TubeGeometry(new T.CatmullRomCurve3(edge.map(vec)), 120, 0.009, 5), gold);
  body.add(binding);
  // Both fabric and piping share the same wind deformation. The shoulders
  // stay fixed, so the trim cannot detach when a gust runs across the hem.
  for (const panel of [cape, binding]) {
    const g = panel.geometry,
      target = g.attributes.position.clone();
    for (let i = 0; i < target.count; i++) {
      const x = target.getX(i),
        y = target.getY(i),
        z = target.getZ(i);
      const w = T.MathUtils.smoothstep(0.76 - y, 0, 0.62);
      target.setXYZ(
        i,
        x + 0.075 * w,
        y + 0.021 * w * Math.sin(x * 13),
        z - 0.064 * w * (1 + 0.32 * Math.sin(x * 17)),
      );
    }
    g.morphAttributes.position = [target];
    panel.updateMorphTargets();
  }
  return [cape, binding];
}

export function dressFigure({ body, head, arms, player, fabric }) {
  const id = player.cut ?? persona(player);
  const gold = surface(0xe8b766, { roughness: 0.31, metalness: 0.58, emissive: 0x4e3213, emissiveIntensity: 0.32 });
  const leather = surface(0x44251e, { roughness: 0.56 });
  const gem = surface(player.color, {
    roughness: 0.22,
    metalness: 0.24,
    emissive: player.color,
    emissiveIntensity: 0.21,
  });
  const wool = surface(player.cut != null ? player.accent : [0x53182a, 0xbce0c6, 0x512049, 0x213643, 0x152e5a, 0xa83b21][id] ?? player.accent, {
    side: T.DoubleSide,
    bumpMap: fabric,
    bumpScale: 0.012,
  });
  const linen = surface([0xe5cfad, 0x2e634d, 0xffb862, 0xaa6740, 0x6aa3bd, 0xce5532][id] ?? 0xe3c282);
  headdress(head, player, gold, leather, gem);
  const cloak = mantle(body, id, wool, gold);
  const d = details(body);
  // Fastened scarf, inset shirt, tailored front panels, clasp and leather belt.
  d.ring(linen, 0.2, 0.056, [0, 0.807, 0], [1.1, 1, 1]);
  d.ring(linen, 0.226, 0.048, [0, 0.757, 0.037], [1.17, 1, 0.94]);
  for (const s of [-1, 1]) {
    d.curl(
      linen,
      [
        [s * 0.16, 0.773, 0.178],
        [s * 0.103, 0.721, 0.29],
        [s * 0.057, 0.627, 0.329],
        [0, 0.535, 0.323],
      ],
      0.051,
      0.45,
    );
    d.line(
      gold,
      [
        [s * 0.196, 0.736, 0.236],
        [s * 0.117, 0.65, 0.315],
        [s * 0.047, 0.548, 0.317],
        [s * 0.047, 0.366, 0.3],
      ],
      0.008,
    );
    d.line(
      gold,
      [
        [s * 0.086, 0.68, 0.34],
        [s * 0.185, 0.664, 0.3],
        [s * 0.302, 0.723, 0.24],
      ],
      0.007,
    );
    const cuff = details(arms[s > 0 ? 1 : 0]);
    cuff.ring(gold, 0.085, 0.01, [s * 0.104, -0.344, 0.032]);
    cuff.ring(gold, 0.085, 0.006, [s * 0.104, -0.309, 0.032]);
    cuff.bake();
  }
  d.bead(gold, [0, 0.685, 0.338], [0.061, 0.073, 0.03]);
  d.add(gem, new T.OctahedronGeometry(0.042), [0, 0.686, 0.366], undefined, [1, 1.35, 0.62]);
  d.add(leather, new T.CylinderGeometry(0.307, 0.312, 0.075, 48), [0, 0.356, 0]);
  d.add(gold, new T.BoxGeometry(0.129, 0.083, 0.025), [0, 0.355, 0.31]);
  d.add(leather, new T.BoxGeometry(0.085, 0.047, 0.029), [0, 0.355, 0.314]);
  d.ring(gold, 0.371, 0.01, [0, 0.112, 0]);
  d.ring(leather, 0.369, 0.017, [0, 0.086, 0]);
  d.bake();
  return cloak;
}
