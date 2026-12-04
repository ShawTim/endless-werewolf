/**
 * Liar's Dice on Endless Werewolf — the "second game" proof: written only against
 * the public core API (Table, tool, t, Game), no core changes.
 *
 * Each round every live player rolls their dice in secret. Players take turns
 * raising the bid ("at least Q dice show face F" across ALL dice on the table)
 * or calling the last bidder a liar. On a call, dice are revealed: if the bid
 * holds, the caller loses a die, otherwise the bidder does. Last player with
 * dice wins. No wild ones, to keep the rules short.
 */
import { ToolRejected, t, tool, type Game, type Outcome, type Policy, type SeatSpec, type SeatId, type Table } from "@endless-werewolf/core";

export interface LiarsDiceOptions { dicePerPlayer?: number; maxRounds?: number }
export interface Bid { quantity: number; face: number; by: SeatId }
export interface RoundLog { round: number; dice: Record<SeatId, number[]>; bids: Bid[]; caller: SeatId; count: number; loser: SeatId }
export interface LiarsDiceResult { winner: SeatId; rounds: RoundLog[]; diceLeft: Record<SeatId, number> }

const FACES = [1, 2, 3, 4, 5, 6] as const;
export const isRaise = (q: number, f: number, cur: Bid | null) => !cur || q > cur.quantity || (q === cur.quantity && f > cur.face);

export class LiarsDice implements Game<LiarsDiceResult> {
  readonly id = "liars-dice";
  readonly title = "Liar's Dice";
  readonly minSeats = 2;
  readonly maxSeats = 6;
  readonly dicePerPlayer: number;
  readonly maxRounds: number;
  diceLeft: Record<SeatId, number> = {};

  constructor(o: LiarsDiceOptions = {}) {
    this.dicePerPlayer = o.dicePerPlayer ?? 3;
    this.maxRounds = o.maxRounds ?? 30;
  }

  setup(table: Table): void {
    for (const id of table.ids) this.diceLeft[id] = this.dicePerPlayer;
  }

  systemPrompt(seat: SeatSpec, table: Table): string {
    return `You are ${seat.name}, playing Liar's Dice against ${table.otherNames(seat.id).join(", ")}.
Rules: each round everyone rolls their own dice in secret. On your turn either raise the bid — claim that at least
QUANTITY dice on the WHOLE table show FACE (a raise is a higher quantity, or the same quantity with a higher face) —
or call the previous bidder a liar. On a call all dice are revealed: if the bid holds the caller loses a die,
otherwise the bidder loses one. Ones are NOT wild. Lose all your dice and you are out; the last player standing wins.
Bluffing is allowed. You may add a short line of table talk ("say") to any move.`;
  }

  async play(table: Table): Promise<Outcome<LiarsDiceResult>> {
    const rounds: RoundLog[] = [];
    const alive = () => table.ids.filter((id) => this.diceLeft[id] > 0);
    let starter = table.ids[0];
    for (let round = 1; alive().length > 1 && round <= this.maxRounds; round++) {
      table.phase(`round-${round}`, `Round ${round}.`);
      const dice: Record<SeatId, number[]> = {};
      for (const id of alive()) {
        dice[id] = Array.from({ length: this.diceLeft[id] }, () => table.rng.int(1, 6));
        table.tell(id, `Round ${round}: your dice are ${dice[id].join(", ")}.`);
      }
      table.record({ type: "roll", round, dice });
      const total = Object.values(dice).flat().length;
      const bids: Bid[] = [];
      let turn = alive().includes(starter) ? starter : alive()[0];
      let caller: SeatId | null = null;
      while (!caller) {
        const cur = bids.at(-1) ?? null;
        const box: { bid?: Bid; call?: boolean } = {};
        const say = t.str({ max: 200, desc: "Optional table talk, heard by everyone." });
        const speak = (id: SeatId, text?: string) => { if (text?.trim()) table.say(id, text); };
        const tools = [tool({
          name: "bid", terminal: true, description: "Raise the bid: at least `quantity` dice on the table show `face`.",
          params: t.object({ quantity: t.int(1, total), face: t.oneOf(FACES), say }, { optional: ["say"] }),
          handler: (a) => {
            if (!isRaise(a.quantity, a.face, cur)) throw new ToolRejected(`not a raise over ${cur!.quantity} x ${cur!.face}`);
            box.bid = { quantity: a.quantity, face: a.face, by: turn };
            speak(turn, a.say);
            return { ack: "bid placed" };
          },
        })];
        if (cur) tools.push(tool({
          name: "call_liar", terminal: true, description: `Call ${table.name(cur.by)}'s bid a lie and reveal all dice.`,
          params: t.object({ say }, { optional: ["say"] }),
          handler: (a) => { box.call = true; speak(turn, a.say); return { ack: "called" }; },
        }) as never);
        await table.ask(turn, {
          name: `r${round}:turn`,
          prompt: `Your dice: ${dice[turn].join(",")}\nDice in play: ${total}\n` +
            `Current bid: ${cur ? `${cur.quantity}x${cur.face} by ${table.name(cur.by)}` : "none"}\nYour move.`,
          tools, maxSteps: 3,
          fallback: () => (cur ? (box.call = true) : (box.bid = { quantity: 1, face: table.rng.int(1, 6), by: turn })),
        });
        if (box.call) caller = turn;
        else {
          bids.push(box.bid!);
          table.broadcast(`${table.name(turn)} bids ${box.bid!.quantity} x ${box.bid!.face}.`, { type: "bid", ...box.bid });
          const order = alive();
          turn = order[(order.indexOf(turn) + 1) % order.length];
        }
      }
      const last = bids.at(-1)!;
      const count = Object.values(dice).flat().filter((d) => d === last.face).length;
      const loser = count >= last.quantity ? caller : last.by;
      this.diceLeft[loser]--;
      rounds.push({ round, dice, bids, caller, count, loser });
      table.broadcast(`${table.name(caller)} calls! Dice: ${Object.entries(dice).map(([id, d]) => `${table.name(id)} [${d.join(",")}]`).join(" ")}. ` +
        `There are ${count} x ${last.face}. ${table.name(loser)} loses a die${this.diceLeft[loser] ? "" : " and is out"}.`,
        { type: "reveal", round, dice, count, loser });
      starter = loser;
    }
    const left = alive();
    const winner = left.reduce((a, b) => (this.diceLeft[b] > this.diceLeft[a] ? b : a));
    return { winners: [winner], summary: `${table.name(winner)} wins after ${rounds.length} rounds`, result: { winner, rounds, diceLeft: { ...this.diceLeft } } };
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
