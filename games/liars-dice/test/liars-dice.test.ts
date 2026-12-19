import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { BoardSession, LLMPlayer, MockProvider, ScriptedPlayer, findLeaks, randomPolicy, runGame, verifyGame, type Policy, type SeatSpec } from "@endless-werewolf/core";
import { LiarsDice, diceRules, heuristicPolicy } from "../src/index.ts";

const llmSeats = (n: number, seed = 1): SeatSpec[] =>
  Array.from({ length: n }, (_, i) => ({ id: String(i + 1), name: `P${i + 1}`, player: new LLMPlayer(new MockProvider(`P${i + 1}`, seed)) }));
const scripted = (policies: Policy[], seed = 1): SeatSpec[] =>
  policies.map((p, i) => ({ id: String(i + 1), name: `P${i + 1}`, player: new ScriptedPlayer(p, { seed: `${seed}:${i}` }) }));

describe("liar's dice", () => {
  it('projects only the active hand, withholds impossible actions and resumes at a roll boundary', () => {
    const seats = [{ id: 'a', name: 'Ada' }, { id: 'b', name: 'Ben' }];
    const rules = diceRules({ dicePerPlayer: 2 });
    const board = new BoardSession(rules, seats, 6);
    assert.deepEqual(board.view('a').actions.map(a => a.name), ['bid']);
    assert.deepEqual(board.view('b').actions, []);
    board.advance([{ seat: 'a', action: { name: 'bid', args: { quantity: 4, face: 6 } } }]);
    assert.deepEqual(board.view('b').actions.map(a => a.name), ['call_liar']);
    const branch = new BoardSession(rules, seats, board.checkpoint());
    board.advance([{ seat: 'b', action: null }]);
    branch.advance([{ seat: 'b', action: { name: 'call_liar', args: {} } }]);
    assert.deepEqual(board.checkpoint(), branch.checkpoint());
    assert.deepEqual(board.events, branch.events);
    assert.equal(board.state.rounds.length, 1);
    assert.ok(verifyGame(rules, { seeds: 10, seats: 4 }).isolationChecks > 0);
  });

  it("plays to a single winner with mock LLM agents", async () => {
    const { record } = await runGame(new LiarsDice(), llmSeats(4), { seed: 2 });
    const r = record.outcome.result;
    assert.equal(Object.values(r.diceLeft).filter((d) => d > 0).length, 1);
    assert.ok(r.diceLeft[r.winner] > 0);
    assert.equal(r.rounds.length, 4 * 3 - r.diceLeft[r.winner]);
    for (const round of r.rounds) {
      const last = round.bids.at(-1)!;
      assert.equal(round.loser, round.count >= last.quantity ? round.caller : last.by);
    }
  });

  it("has no information leaks (same generic test as werewolf)", async () => {
    for (const seed of [1, 2, 3]) assert.deepEqual(await findLeaks(new LiarsDice(), llmSeats(3, seed), seed), { leaks: [], undelivered: [] });
  });

  it("rejects bids that are not raises and lets the player correct itself", async () => {
    let tries = 0;
    const lowballer: Policy = (input) => {
      if (input.tools.some((x) => x.name === "call_liar") && tries++ === 0) return { tool: "bid", args: { quantity: 1, face: 1 } };
      return heuristicPolicy()(input);
    };
    const { record } = await runGame(new LiarsDice(), scripted([heuristicPolicy(), lowballer]), { seed: 5 });
    const rejected = record.events.find((e) => e.kind === "tool_call" && e.data!.ok === false);
    assert.match(String(rejected?.data?.result), /not a raise/);
  });

  it("the heuristic baseline clearly beats the random baseline", async () => {
    let wins = 0;
    const games = 40;
    for (let s = 0; s < games; s++) {
      const heuristicFirst = s % 2 === 0;
      const seats = scripted(heuristicFirst ? [heuristicPolicy(), randomPolicy] : [randomPolicy, heuristicPolicy()], s);
      const { record } = await runGame(new LiarsDice(), seats, { seed: s });
      if (record.outcome.winners[0] === (heuristicFirst ? "1" : "2")) wins++;
    }
    assert.ok(wins / games > 0.7, `heuristic won only ${wins}/${games}`);
  });
});
