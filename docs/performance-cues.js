/** Animation-only cues. Never derive a target or a role from dialogue text. */
const smooth = (a, b, t) => {
  const x = Math.max(0, Math.min(1, (t - a) / (b - a)));
  return x * x * (3 - 2 * x);
};
const pulse = (t, a, b, c, d) => smooth(a, b, t) * (1 - smooth(c, d, t));
export const GAVEL_CONTACT = 0.89;

// One accent per line, timed from that line's onset (not the wall clock). Angles
// are local to the upper body. The prop is counter-rotated about its own grip.
export function gesturePose(id, seconds, reduced = false) {
  if (reduced || seconds < 0 || seconds >= 3.6) return null;
  const t = seconds;
  const hold = pulse(t, 0.12, 0.78, 2.02, 2.78);
  const nod = Math.sin((t - 0.72) * 8.6) * pulse(t, 0.6, 0.91, 1.5, 1.95);
  switch (id) {
    case 0: {
      // The Prosecutor: lift, strike once, recoil, settle.
      const tap = smooth(0.67, GAVEL_CONTACT, t) - 0.31 * pulse(t, GAVEL_CONTACT, 1.04, 1.08, 1.27);
      return {
        weight: pulse(t, 0.06, 0.56, 1.34, 1.84),
        right: [-1.84 + 1.14 * tap, -0.12],
        prop: [0.34 + 1.23 * tap, 0, -0.06],
        pitch: 0.17 * tap,
        lean: 0.053 * tap,
      };
    }
    case 1: // The Therapist: consult the notes and gently open the free hand.
      return {
        weight: hold,
        left: [-1.54, 0.51],
        right: [-1.16, 0.41],
        prop: [-0.42, -0.26, 0.1],
        pitch: 0.23 - 0.11 * nod,
        yaw: -0.25,
        roll: -0.09,
      };
    case 2: {
      // The Chaos Agent: sweep the mask past one eye, then turn it aside.
      const peek = pulse(t, 0.45, 1, 1.52, 2.4);
      return {
        weight: pulse(t, 0.1, 0.56, 2.48, 3.15),
        right: [-1.76 - 0.21 * peek, 0.33 - 1.28 * peek],
        prop: [-0.12, 0.22 - 0.64 * peek, 0.28 + 0.26 * Math.sin(t * 5)],
        roll: 0.17 * peek,
        lean: -0.04,
      };
    }
    case 3: // The Gut Player: brush the chin while leaning back.
      return {
        weight: pulse(t, 0.25, 0.94, 2.35, 3.04),
        right: [-2.01 + 0.07 * nod, -0.89 + 0.14 * Math.sin(7 * t)],
        pitch: 0.15 + 0.035 * nod,
        yaw: 0.18,
        roll: -0.095,
        lean: -0.08,
      };
    case 4: // The Statistician: raise the slate and trace the chart.
      return {
        weight: hold,
        left: [-1.71, 0.78],
        right: [-1.39 + 0.16 * nod, -0.86],
        prop: [-0.44, 0.12, -0.04],
        pitch: 0.34 + 0.055 * nod,
        yaw: -0.24,
        lean: 0.046,
      };
    case 5: // The Underdog: touch the clover to the heart, then offer it out.
      return {
        weight: pulse(t, 0.08, 0.75, 2.42, 3.28),
        right: [-1.55 + 0.18 * nod, -1.02 + 0.99 * smooth(1.66, 2.42, t)],
        prop: [-0.14, -0.22, 0.22 * nod],
        roll: -0.13,
        pitch: 0.11 * nod,
      };
    // The eight Classic public occupations carry distinct props. These beats
    // depend only on the actor and elapsed speech time, never inferred intent.
    case 6: // Inspector: examine evidence
      return { weight: hold, right: [-1.93, -0.68], prop: [0.06, 0.22, -0.15], pitch: 0.13, yaw: 0.21 };
    case 7: // Innkeeper: toast
      return {
        weight: hold,
        right: [-1.98 + 0.12 * nod, 0.12],
        prop: [0.14, 0, -0.13],
        left: [-1.13, -0.36],
        roll: 0.08,
      };
    case 8: // Gambler: fan the cards
      return { weight: hold, right: [-1.62, -0.46], prop: [-0.15, 0.32 * Math.sin(4 * t), -0.14], roll: -0.11 };
    case 9: // Teacher: consult the book
      return {
        weight: hold,
        left: [-1.46, 0.63],
        right: [-1.24, -0.6],
        prop: [-0.42, 0.07, 0.12],
        pitch: 0.27 + 0.08 * nod,
        yaw: -0.17,
      };
    case 10: // Reporter: underline a point with the quill
      return { weight: hold, left: [-1.31 + 0.17 * nod, 0.28], prop: [0.33, -0.2, 0.36 * nod], lean: 0.1 };
    case 11: // Musician: strum
      return {
        weight: hold,
        left: [-1.72, 0.63],
        right: [-1.18 + 0.2 * nod, -0.87],
        prop: [-0.1, 0.1, 0.49],
        roll: 0.12 * nod,
      };
    case 12: // Apothecary: inspect a vial
      return { weight: hold, left: [-1.92, 0.55], prop: [-0.18, -0.28, 0.12 * nod], pitch: 0.16, yaw: -0.26 };
    case 13: // Engineer: turn a cog
      return { weight: hold, right: [-1.48, -0.61], prop: [-0.2, 0, t * 0.77], left: [-1.34, 0.43], pitch: 0.25 };
    default:
      return null;
  }
}

export function addressedSeat(players, speaker, target, replyTo) {
  for (const name of [target, replyTo]) {
    if (!name) continue;
    const i = players.findIndex((p) => p.name === name);
    if (i >= 0 && i !== speaker) return i;
  }
  return -1;
}

// Listeners follow the speaker's gaze, with slight seat-to-seat delays.
export function glanceWeight(seconds, index) {
  return pulse(seconds - index * 0.064, 0.28, 0.71, 1.26, 2.08);
}

// Short reverse shot only for a recorded accusation. The source speaker
// remains the owner of the line/clock throughout the insert.
export function reactionSeat(exchange, now) {
  if (exchange?.stance !== 'accuse') return -1;
  const age = now - exchange.start;
  return age >= 1020 && age < 2220 ? exchange.target : -1;
}

export const revealTimes = { first: 0.22, stagger: 0.16, turn: 0.64, verdict: 1.86, leave: 4.9 };
export const roleTiles = [
  'Werewolf',
  'Seer',
  'Robber',
  'Troublemaker',
  'Villager',
  'Tanner',
  'Minion',
  'Insomniac',
];
export function revealCast(players, result) {
  return players.map((player, i) => {
    const info = result?.final_roles?.[player.name];
    const role = info?.current_role || '?';
    return {
      name: player.name,
      role,
      team: info?.team,
      tile: roleTiles.indexOf(role),
      winner: result?.winners?.includes(player.name) ?? false,
      delay: revealTimes.first + i * revealTimes.stagger,
    };
  });
}
