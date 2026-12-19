// World-space cues for the replay. The game record is the sole source of edges;
// never infer a target or a vote from speech text. Indices are in seating order.
export function ballotRoutes(players, votes, executed = []) {
  const index = new Map(players.map((p, i) => [p.name, i]));
  const routes = [];
  const arrivals = new Map();
  for (const [from, player] of players.entries()) {
    const to = index.get(votes?.[player.name]);
    if (to === undefined || to === from) continue;
    const group = arrivals.get(to) || [];
    const route = { from, to, decisive: executed.includes(players[to].name), lane: group.length };
    group.push(route); arrivals.set(to, group); routes.push(route);
  }
  for (const group of arrivals.values()) for (const r of group) r.lane -= (group.length - 1) / 2;
  return routes;
}

// Speech close-up: camera stands on the table side of the actor, alternating
// shoulders by seat. No role, team or vote information enters the shot choice.
export function speakerShot(index, position, seatAngle, compact, reduced) {
  const side = index % 2 ? -1 : 1;
  const angle = seatAngle + Math.PI + side * .28;
  const distance = compact ? 6.55 : 3.62;
  const start = { tx:position.x, ty:1.32, tz:position.z, theta:angle, phi:1.29, dist:distance };
  const finish = reduced ? null : { ...start, theta:angle-side*.085, dist:distance*.93, ty:1.36 };
  return {start, finish};
}

// Fit the council footprint to the usable width; a tablet isn't a narrow phone.
export function ballotDistance(width, height, panelWidth, fovDegrees) {
  const aspect = Math.max(.25, (width - panelWidth) / Math.max(1, height));
  const halfFov = fovDegrees * Math.PI / 360;
  return Math.max(11, Math.min(32, 4.35 / (Math.tan(halfFov) * aspect) + 1));
}

// Layout a frame's projected nameplates in place, from the front row back.
// Keep labels close to their actors: when there isn't room, prefer overlap to
// detaching a label from its seat or pushing it behind the top bar.
export function arrangeNameplates(tags, left, right, top) {
  tags.sort((a, b) => b.y - a.y);
  for (let i = 0; i < tags.length; i++) {
    const tag = tags[i];
    const inset = Math.min(tag.halfWidth + 6, (right - left) / 2);
    tag.x = Math.max(left + inset, Math.min(right - inset, tag.x));
    const limit = Math.max(top + tag.halfHeight, tag.y - tag.halfHeight * 2);
    for (let j = 0; j < i; j++) {
      const near = tags[j];
      if (Math.abs(tag.x - near.x) < tag.halfWidth + near.halfWidth + 4) {
        tag.y = Math.min(tag.y, near.y - near.halfHeight - tag.halfHeight - 4);
      }
    }
    tag.y = Math.max(limit, tag.y);
  }
}

export function createCouncilCues(T, scene, position) {
  const root = new T.Group();
  root.name = 'Council replay cues'; scene.add(root);
  const up = new T.Vector3(0, 1, 0), pos = new T.Vector3(), tangent = new T.Vector3();
  const segments = 40, sides = 6;
  let links = [], mode = '', born = 0, focus = -1, animating = false;
  const clear = () => {
    const materials = new Set();
    root.traverse(o => { if (o.isMesh) { o.geometry.dispose(); materials.add(o.material); } });
    for (const m of materials) m.dispose();
    root.clear(); links = []; mode = ''; focus = -1; animating = false;
  };
  const material = color => new T.MeshBasicMaterial({ color: new T.Color(color).lerp(new T.Color(0xffefd2), .18), transparent: true, depthWrite: false, toneMapped: false });
  function anchor(index, offset = 0) {
    const [x,,z] = position(index), a = Math.atan2(z,x) + offset;
    return new T.Vector3(2.16 * Math.cos(a), 1.04, 2.16 * Math.sin(a));
  }
  function seal(point, mat, radius) {
    const mesh = new T.Mesh(new T.TorusGeometry(radius, .021, 6, 28), mat);
    mesh.rotation.x = -Math.PI / 2; mesh.position.copy(point); root.add(mesh);
  }
  function add(route, color) {
    const { from, to, lane } = route;
    const mat = material(color), a = anchor(from), b = anchor(to, lane * .085);
    seal(a, mat, .09);
    const chord = new T.Vector3().subVectors(b, a);
    // Bend to the traveler's right: reciprocal ballots take opposite lanes.
    const side = new T.Vector3(-chord.z, 0, chord.x).normalize();
    const mid = a.clone().lerp(b, .5).addScaledVector(side, .28 + chord.length() * .09);
    // Lift long paths over the central candle; land at the addressed seat.
    mid.y += .38 + chord.length() * .24;
    const curve = new T.QuadraticBezierCurve3(a, mid, b);
    const shaft = new T.Mesh(new T.TubeGeometry(curve, segments, route.decisive ? .035 : .025, sides, false), mat);
    const tip = new T.Mesh(new T.ConeGeometry(.092, .22, 8), mat);
    root.add(shaft, tip); animating = true; links.push({ ...route, mat, curve, shaft, tip, complete: false });
  }
  function update(now, reduced, portrait = false) {
    // Speech links cross the camera plane in a close-up. Keep their timing
    // running so a switch back to the table restores the current link.
    root.visible = !portrait;
    if (!animating) return;
    animating = false;
    for (const [i, link] of links.entries()) {
      if (link.complete) continue;
      const p = reduced ? 1 : Math.min(1, Math.max(0, (now - born - (mode === 'vote' ? i * 55 : 0)) / 560));
      link.shaft.geometry.setDrawRange(0, Math.floor(segments * p) * sides * 6);
      link.tip.visible = p > .02;
      link.curve.getPointAt(p, pos); link.curve.getTangentAt(p, tangent);
      link.tip.position.copy(pos).addScaledVector(tangent, -.10);
      link.tip.quaternion.setFromUnitVectors(up, tangent);
      link.complete = p === 1;
      if (!link.complete) animating = true;
    }
  }
  function select(index) {
    focus = index;
    for (const l of links) l.mat.opacity = index < 0 ? (l.decisive ? 1 : .77) : l.from === index ? 1 : .13;
  }
  return {
    clear, update, select,
    votes(routes, players, now, reduced) {
      clear(); mode = 'vote'; born = now;
      for (const r of routes) add(r, players[r.from].color);
      select(-1); update(now, reduced);
    },
    speech(from, to, color, now, reduced) {
      clear(); mode = 'speech'; born = now;
      if (to >= 0 && to !== from) { add({ from, to, lane: 0, decisive: false }, color); seal(anchor(to), links[0].mat, .14); }
      else seal(anchor(from), material(color), .14);
      update(now, reduced);
    },
    clearSpeech() { if (mode === 'speech') clear(); },
    get selected() { return focus; },
  };
}
