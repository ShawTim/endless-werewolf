import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ScriptedPlayer, Table, runLive, t, tool, type ActRequest, type Policy } from "../src/index.ts";

// Fixed decision latencies in *virtual* time. All opening wakes are at 0..3000ms.
class Timed extends ScriptedPlayer {
  private readonly latency: number;
  constructor(ms: number, policy: Policy) { super(policy); this.latency = ms; }
  override async act(req: ActRequest) { return { ...await super.act(req), latencyMs: this.latency }; }
}
const wait = (until = "addressed") => ({ tool: "listen", args: { until } });
const say = (speech: string, to?: string) => ({ tool: "speak", args: { speech, ...(to ? { to } : {}) } });
function once(ms: number, first: ReturnType<typeof say>) {
  let done = false;
  return new Timed(ms, () => { if (done) return wait(); done = true; return first; });
}
async function discussion(players: Timed[], review = true, maxActsPerSeat = 5, fixedThinkMs?: number) {
  const seats = players.map((player, i) => ({ id: "ABCD"[i], name: ["Ada", "Ben", "Cleo", "Dan"][i], player }));
  const table = new Table({ seats, seed: 7 });
  for (const s of seats) s.player.init({ seat: s.id, name: s.name, systemPrompt: "Discuss.", trace: table.traceFor(s.id) });
  table.tell("B", "Your clue: the Seer card was in the center.");
  const stats = await runLive(table, {
    durationMs: 90_000, maxActsPerSeat, fixedThinkMs, minThinkMs: 100, idleWakeMs: null, reviewDrafts: review,
    prompt: () => "Speak or listen.",
    speakTools: (_, utter) => [tool({ name: "speak", description: "Speak.", terminal: true,
      params: t.object({ speech: t.str(), to: t.str() }, { optional: ["to"] }),
      handler: ({ speech, to }) => { utter({ text: speech, to }); return { ack: "queued" }; } })],
  });
  const events = table.log.events;
  return { table, stats, wakes: events.filter(e => e.data?.type === "live_wake"),
    decisions: events.filter(e => e.data?.type === "draft_decision"), said: events.filter(e => e.data?.fromPlayer) };
}

describe("open discussion", () => {
  it('can remove the effect of model speed on virtual debate order', async () => {
    const order = async (fast: number, slow: number) => {
      const { said } = await discussion([once(fast, say('first')), once(slow, say('second'))], false, 1, 800);
      assert.equal(said.length, 2);
      assert.ok(said.every(e => e.data?.thinkMs === 800));
      return said.map(e => [e.actor, e.data?.atMs]);
    };
    assert.deepEqual(await order(50, 50000), await order(50000, 50));
  });
  it("a private clue and an unaddressed public claim prompt intervention; a bystander remains asleep", async () => {
    let hasClue = false;
    const ben = new Timed(100, ({ observation }) => {
      hasClue ||= observation.includes("Seer card was in the center");
      return hasClue && observation.includes("I was the Seer") ? say("Which cards did you see?") : wait("any_speech");
    });
    const { table, wakes, said } = await discussion([once(4000, say("I was the Seer.")), ben, new Timed(100, () => wait()), new Timed(100, () => wait())]);
    assert.deepEqual(said.map(e => e.actor), ["A", "B"]);
    const trigger = wakes.find(e => e.actor === "B" && e.data?.reason === "any_speech")!;
    assert.equal(trigger.data!.eventSeq, said[0].seq);
    assert.deepEqual(trigger.visibility, ["B"]);
    assert.ok(!table.log.viewFor("C").includes(trigger));
    assert.equal(wakes.filter(e => e.actor === "C").length, 1);
    assert.ok(!JSON.stringify(table.seat("D").player.transcript()).includes("Seer card was in the center"));
  });

  it("catches text-only mentions while the addressed agent was still thinking", async () => {
    const { wakes, said } = await discussion([once(4000, say("Ben, any thoughts?")), new Timed(9000, () => wait()), new Timed(100, () => wait()), new Timed(100, () => wait())]);
    assert.deepEqual(wakes.filter(e => e.actor === "B").map(e => [e.data?.reason, e.data?.eventSeq]), [["opening", undefined], ["addressed", said[0].seq]]);
  });

  it("unanimous silence ends without idle calls or public passes", async () => {
    const { stats, wakes, said } = await discussion(Array.from({ length: 4 }, () => new Timed(100, () => wait())));
    assert.equal(stats.acts, 4); assert.equal(said.length, 0); assert.ok(wakes.every(e => e.data?.reason === "opening"));
  });

  it("honours a player's own timer even if the room stays silent", async () => {
    let first = true;
    const ben = new Timed(100, () => {
      if (!first) return say("I have a question");
      first = false; return { tool: "listen", args: { until: "seconds", seconds: 3 } };
    });
    const { wakes, said } = await discussion([new Timed(100, () => wait()), ben, new Timed(100, () => wait()), new Timed(100, () => wait())]);
    const mine = wakes.filter(e => e.actor === "B");
    assert.deepEqual(mine.map(e => e.data?.reason), ["opening", "timer"]);
    assert.equal(Number(mine[1].data!.atMs) - Number(mine[0].data!.atMs), 3100);
    assert.deepEqual(said.map(e => e.actor), ["B"]);
  });

  for (const decision of ["withdraw", "replace", "keep", "unrelated", "disabled", "budget"] as const) {
    it(`handles a queued draft: ${decision}`, async () => {
      // A starts the long speech after all seats have observed the table. B and D queue behind A.
      const initial = "My original question";
      let proposed = false;
      const ben = new Timed(8000, ({ tools, observation }) => {
        if (tools.some(x => x.name === "keep_draft")) {
          assert.ok(observation.includes("clarification"));
          return decision === "withdraw" ? wait() : decision === "replace" ? say("A different question") : { tool: "keep_draft", args: {} };
        }
        if (proposed) return wait(); proposed = true;
        return say(initial, decision === "unrelated" ? "Cleo" : "Ada");
      });
      const { said, wakes, decisions, table } = await discussion([once(4000, say("A clarification " + "detail ".repeat(65))), ben,
        new Timed(100, () => wait()), once(12000, say("I have more information"))], decision !== "disabled", decision === "budget" ? 1 : 5);
      const review = decision !== "unrelated" && decision !== "disabled" && decision !== "budget";
      assert.equal(wakes.filter(e => e.data?.reason === "draft_review").length, review ? 1 : 0);
      assert.deepEqual(decisions.map(e => e.data?.decision), review ? [decision] : []);
      assert.deepEqual(said.filter(e => e.actor === "B").map(e => e.text), decision === "withdraw" ? [] : [decision === "replace" ? "A different question" : initial]);
      assert.deepEqual(said.map(e => e.actor), !review ? ["A", "B", "D"] : decision === "withdraw" ? ["A", "D"] : ["A", "D", "B"]);
      if (decision === "withdraw") assert.ok(!JSON.stringify(table.log.viewFor("D")).includes(initial));
    });
  }
});
