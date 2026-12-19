/**
 * Liar's Dice: a sequential game built on the public board rules API.
 *
 * Each round every live player rolls their dice in secret. Players take turns
 * raising the bid ("at least Q dice show face F" across ALL dice on the table)
 * or calling the last bidder a liar. On a call, dice are revealed: if the bid
 * holds, the caller loses a die, otherwise the bidder does. Last player with
 * dice wins. No wild ones, to keep the rules short.
 */
import { BoardAdapter, t, type BoardEvent, type BoardGame, type BoardSeat, type LegalAction, type Policy, type Rng, type SeatId, type Table } from '@endless-werewolf/core';

export interface LiarsDiceOptions {
  dicePerPlayer?: number; maxRounds?: number;
  /** Only for strict playback of pre-Board API tapes that offered a bid at the ceiling. */
  legacyBidTool?: boolean;
}
export interface Bid { quantity: number; face: number; by: SeatId }
export interface RoundLog { round: number; dice: Record<SeatId, number[]>; bids: Bid[]; caller: SeatId; count: number; loser: SeatId }
export interface LiarsDiceResult { winner: SeatId; rounds: RoundLog[]; diceLeft: Record<SeatId, number> }

const FACES = [1, 2, 3, 4, 5, 6] as const;
export const isRaise = (q: number, f: number, cur: Bid | null) => !cur || q > cur.quantity || (q === cur.quantity && f > cur.face);

export type DiceAction =
  | { name: 'bid'; args: { quantity: number; face: number; say?: string } }
  | { name: 'call_liar'; args: { say?: string } };
export interface DiceState {
  seats: readonly BoardSeat[]; diceLeft: Record<SeatId, number>; dice: Record<SeatId, number[]>;
  rounds: RoundLog[]; bids: Bid[]; turn: SeatId;
}
export interface DiceView { dice: number[]; total: number; current: Bid | null; bidder?: string }

const alive = (s: DiceState) => s.seats.map(p => p.id).filter(id => s.diceLeft[id] > 0);
const name = (s: DiceState, id: SeatId) => s.seats.find(p => p.id === id)!.name;
function roll(s: DiceState, rng: Rng, events: BoardEvent[]): DiceState {
  const round = s.rounds.length + 1;
  const order = alive(s);
  const dice = Object.fromEntries(order.map(id => [id, Array.from({ length: s.diceLeft[id] }, () => rng.int(1, 6))]));
  events.push({ kind: 'phase', name: `round-${round}`, text: `Round ${round}.` });
  for (const id of order) events.push({ kind: 'private', seat: id, pin: 'dice', text: `Round ${round}: your dice are ${dice[id].join(', ')}.` });
  events.push({ kind: 'record', data: { type: 'roll', round, dice } });
  return { ...s, dice, turn: order.includes(s.turn) ? s.turn : order[0] };
}

export function diceRules(o: LiarsDiceOptions = {}): BoardGame<DiceState, DiceAction, DiceView, LiarsDiceResult> {
  const { dicePerPlayer = 3, maxRounds = 30, legacyBidTool = false } = o;
  if (![dicePerPlayer, maxRounds].every(n => Number.isSafeInteger(n) && n >= 1)) throw new Error('invalid dice or round count');
  const finished = (s: DiceState) => alive(s).length === 1 || s.rounds.length >= maxRounds;
  return {
    id: 'liars-dice', title: "Liar's Dice", version: `1:${dicePerPlayer}:${maxRounds}:${legacyBidTool}`, minSeats: 2, maxSeats: 6,
    setup(seats, rng) {
      const diceLeft = Object.fromEntries(seats.map(p => [p.id, dicePerPlayer]));
      const events: BoardEvent[] = [];
      const state = roll({ seats, diceLeft, dice: {}, bids: [], rounds: [], turn: seats[0].id }, rng, events);
      return { state, events };
    },
    systemPrompt(seat, seats) {
      return `You are ${seat.name}, playing Liar's Dice against ${seats.filter(p => p.id !== seat.id).map(p => p.name).join(", ")}.
Rules: each round everyone rolls their own dice in secret. On your turn either raise the bid — claim that at least
QUANTITY dice on the WHOLE table show FACE (a raise is a higher quantity, or the same quantity with a higher face) —
or call the previous bidder a liar. On a call all dice are revealed: if the bid holds the caller loses a die,
otherwise the bidder loses one. Ones are NOT wild. Lose all your dice and you are out; the last player standing wins.
Bluffing is allowed. You may add a short line of table talk ("say") to any move.`;
    },
    decision: s => ({ name: `r${s.rounds.length + 1}:turn`, seats: [s.turn], maxSteps: 3 }),
    observe(s, seat) {
      const current = s.bids.at(-1) ?? null;
      return { dice: s.dice[seat] ?? [], total: Object.values(s.diceLeft).reduce((a, b) => a + b, 0),
        current, ...(current && { bidder: name(s, current.by) }) };
    },
    prompt: v => `Your dice: ${v.dice.join(',')}\nDice in play: ${v.total}\n` +
      `Current bid: ${v.current ? `${v.current.quantity}x${v.current.face} by ${v.bidder}` : 'none'}\nYour move.`,
    legalActions(v) {
      const say = t.str({ max: 200, desc: 'Optional table talk, heard by everyone.' });
      const actions: LegalAction<DiceAction>[] = [];
      if (legacyBidTool || isRaise(v.total, 6, v.current)) actions.push({
        name: 'bid', description: 'Raise the bid: at least `quantity` dice on the table show `face`.',
        params: t.object({ quantity: t.int(1, v.total), face: t.oneOf(FACES), say }, { optional: ['say'] }), ack: 'bid placed',
      });
      if (v.current) actions.push({ name: 'call_liar', description: `Call ${v.bidder}'s bid a lie and reveal all dice.`,
        params: t.object({ say }, { optional: ['say'] }), ack: 'called' });
      return actions;
    },
    reject(v, a) {
      if (a.name === 'bid' && v.current && !isRaise(a.args.quantity, a.args.face, v.current)) {
        return `not a raise over ${v.current.quantity} x ${v.current.face}`;
      }
    },
    fallback: (v, _, rng): DiceAction => v.current ? { name: 'call_liar', args: {} } : { name: 'bid', args: { quantity: 1, face: rng.int(1, 6) } },
    apply(s, [{ seat, action }], rng) {
      const events: BoardEvent[] = [];
      if (action.args.say?.trim()) events.push({ kind: 'speech', seat, text: action.args.say });
      if (action.name === 'bid') {
        const { quantity, face } = action.args;
        const bid = { quantity, face, by: seat };
        events.push({ kind: 'public', text: `${name(s, seat)} bids ${quantity} x ${face}.`, data: { type: 'bid', ...bid } });
        const order = alive(s);
        return { state: { ...s, bids: [...s.bids, bid], turn: order[(order.indexOf(seat) + 1) % order.length] }, events };
      }
      const last = s.bids.at(-1)!;
      const { dice, bids } = s;
      const round = s.rounds.length + 1;
      const count = Object.values(dice).flat().filter(d => d === last.face).length;
      const loser = count >= last.quantity ? seat : last.by;
      const diceLeft = { ...s.diceLeft, [loser]: s.diceLeft[loser] - 1 };
      const rounds = [...s.rounds, { round, dice, bids, caller: seat, count, loser }];
      events.push({ kind: 'public', data: { type: 'reveal', round, dice, count, loser },
        text: `${name(s, seat)} calls! Dice: ${Object.entries(dice).map(([id, d]) => `${name(s, id)} [${d.join(',')}]`).join(' ')}. ` +
          `There are ${count} x ${last.face}. ${name(s, loser)} loses a die${diceLeft[loser] ? '' : ' and is out'}.` });
      const next = { ...s, rounds, diceLeft, dice: {}, bids: [], turn: loser };
      return { state: finished(next) ? next : roll(next, rng, events), events };
    },
    outcome(s) {
      if (!finished(s)) return null;
      const winner = alive(s).reduce((a, b) => s.diceLeft[b] > s.diceLeft[a] ? b : a);
      return { winners: [winner], summary: `${name(s, winner)} wins after ${s.rounds.length} rounds`,
        result: { winner, rounds: s.rounds, diceLeft: s.diceLeft } };
    },
    invariants: {
      'one die lost per settled round': s => Object.values(s.diceLeft).reduce((a, b) => a + b, 0) === dicePerPlayer * s.seats.length - s.rounds.length,
      'only live seats roll and act': s => finished(s) || (alive(s).includes(s.turn) && s.seats.every(({ id }) => (s.dice[id]?.length ?? 0) === s.diceLeft[id])),
      'strict raises': s => s.bids.every((b, i) => isRaise(b.quantity, b.face, s.bids[i - 1] ?? null)),
    },
    varyHidden(s, seat) {
      for (const id of alive(s)) if (id !== seat) s.dice[id] = s.dice[id].map(d => d % 6 + 1);
      return s;
    },
  };
}

/** Existing runGame(new LiarsDice(), ...) entry point. */
export class LiarsDice extends BoardAdapter<DiceState, DiceAction, DiceView, LiarsDiceResult> {
  readonly dicePerPlayer: number;
  readonly maxRounds: number;
  private latest?: () => Record<SeatId, number>;
  get diceLeft() { return this.latest?.() ?? {}; }
  override setup(table: Table) {
    super.setup(table);
    const board = this.sessionFor(table);
    this.latest = () => board.state.diceLeft;
  }
  constructor(o: LiarsDiceOptions = {}) {
    const dice = o.dicePerPlayer ?? 3, rounds = o.maxRounds ?? 30;
    super(diceRules(o), (36 * dice + 1) * Math.min(6 * dice, rounds));
    this.dicePerPlayer = dice;
    this.maxRounds = rounds;
  }
}

/**
 * Probability-aware baseline: call when the bid exceeds the expected count by
 * more than `margin`, otherwise make the cheapest raise on its best face.
 */
export function heuristicPolicy(margin = 0.5): Policy {
  return ({ observation, tools }) => {
    const mine = (/Your dice: ([\d,]+)/.exec(observation)?.[1] ?? "").split(",").filter(Boolean).map(Number);
    const total = Number(/Dice in play: (\d+)/.exec(observation)?.[1] ?? mine.length);
    const m = /Current bid: (\d+)x(\d)/.exec(observation);
    const cur = m ? { quantity: Number(m[1]), face: Number(m[2]) } : null;
    const expected = (face: number) => mine.filter((d) => d === face).length + (total - mine.length) / 6;
    if (cur && tools.some((x) => x.name === "call_liar") && cur.quantity > expected(cur.face) + margin) return { tool: "call_liar", args: {} };
    const best = [...FACES].sort((a, b) => expected(b) - expected(a) || b - a)[0];
    let quantity = cur ? cur.quantity : 1;
    if (cur && !isRaise(quantity, best, { ...cur, by: "" })) quantity++;
    if (cur && quantity > expected(best) + margin && tools.some((x) => x.name === "call_liar")) return { tool: "call_liar", args: {} };
    return { tool: "bid", args: { quantity: Math.min(quantity, total), face: best } };
  };
}
