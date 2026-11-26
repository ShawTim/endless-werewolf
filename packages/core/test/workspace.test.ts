import assert from "node:assert/strict";
import { it } from "node:test";
import {
  HumanPlayer, LLMPlayer, RemotePlayer, ScriptedPlayer, runGame, t, tool, zeroUsage,
  type ChatMessage, type Game, type Player, type Provider, type RemoteActPayload, type ToolFeedback,
} from "../src/index.ts";

const confirm = tool({ name: "confirm", terminal: true, description: "Submit what you read.", params: t.object({ answer: t.str() }), handler: a => a.answer });
const seats = (a: Player, b: Player) => [{ id: "A", name: "Ada", player: a }, { id: "B", name: "Ben", player: b }];
const setup: Game["setup"] = table => {
  for (const id of table.ids) {
    table.workspace(id).mount("rules.md", "Remember the clue.");
    table.workspace(id).mount("character.md", `card-${id}`);
  }
  table.workspace("B").mount("only-ben.md", "never-visible-to-A");
};
const base = { id: "workspace-test", title: "Workspace", minSeats: 2, maxSeats: 2, setup, systemPrompt: () => "Use your tools." };
const finish = () => ({ winners: [], summary: "done", result: null });

for (const kind of ["remote", "human", "scripted"] as const) {
  it(`${kind}: file and notebook calls return private, act-scoped results; bad paths are rejected`, async () => {
    const choose = (history: readonly ToolFeedback[]) => {
      const paths = ["only-ben.md", "../character.md", "/etc/hosts", ".env", "rules.md", "character.md"];
      if (history.length < paths.length) return { tool: "read_file", args: { path: paths[history.length] } };
      assert.deepEqual(history.slice(0, 4).map(x => x.ok), [false, false, false, false]);
      assert.deepEqual(history.slice(4, 6).map(x => x.result), ["Remember the clue.", "card-A"]);
      assert.ok(!JSON.stringify(history).includes("never-visible-to-A"));
      if (history.length === 6) return { tool: "notebook_write", args: { note: "Ada's clue" } };
      if (history.length === 7) return { tool: "notebook_read", args: {} };
      assert.deepEqual(history[7].result, ["Ada's clue"]);
      return { tool: "confirm", args: { answer: history[5].result } };
    };
    const player = kind === "remote" ? new RemotePlayer({ url: "https://unused.invalid", fetch: async (_, init) => {
      const payload: RemoteActPayload = JSON.parse(String(init?.body));
      return Response.json(choose(payload.toolResults!));
    } }) : kind === "human" ? new HumanPlayer(async x => choose(x.toolResults)) : new ScriptedPlayer(x => choose(x.toolResults!));
    const ben = new ScriptedPlayer(({ toolResults }) => !toolResults?.length ? { tool: "notebook_read", args: {} }
      : { tool: "confirm", args: { answer: toolResults[0].result } });
    const { table } = await runGame({ ...base, async play(table) {
      for (const id of table.ids) {
        const res = await table.ask(id, { name: "investigate", prompt: "Check the clue.", maxSteps: 9,
          tools: [...table.workspace(id).tools({ notebook: true }), confirm], fallback: () => "failed" });
        assert.equal(res.fallback, false);
        assert.equal(res.value, id === "A" ? "card-A" : "(empty)");
      }
      return finish();
    } }, seats(player, ben), { seed: 3 });
    assert.ok(!JSON.stringify(table.log.viewFor("B")).includes("Ada's clue"));
  });
}

it("LLM execution loop: read card, write note, compact, then use the retained note", async () => {
  let calls = 0, sawCompactedNote = false;
  const provider: Provider = { label: "test", model: "test", async complete(messages: ChatMessage[]) {
    const last = messages.at(-1)!;
    if (last.name === "read_file") assert.equal(JSON.parse(last.content!).result, "card-A");
    const summary = messages.find(m => m.content?.startsWith("[Context compacted:"));
    if (summary) { assert.match(summary.content!, /Your notebook so far:\n- private-memento/); sawCompactedNote = true; }
    const name = calls === 0 ? "read_file" : calls === 1 ? "notebook_write" : "confirm";
    const args: Record<string, unknown> = calls === 0 ? { path: "character.md" } : calls === 1 ? { note: "private-memento" } : { answer: sawCompactedNote ? "remembered" : "done" };
    const id = String(++calls), raw = JSON.stringify(args);
    return { model: "test", text: "", reasoning: "", usage: zeroUsage(), latencyMs: 1,
      message: { role: "assistant", content: null, tool_calls: [{ id, type: "function", function: { name, arguments: raw } }] },
      toolCalls: [{ id, name, arguments: args, raw }] };
  } };
  const { table } = await runGame({ ...base, async play(table) {
    for (let i = 0; i < 8; i++) {
      const res = await table.ask("A", { name: "turn", maxSteps: 3, prompt: `Turn ${i}`, tools: [...table.workspace("A").tools({ notebook: true }), confirm], fallback: () => null });
      assert.ok(!res.fallback);
      if (i === 7) assert.equal(res.value, "remembered");
    }
    return finish();
  } }, seats(new LLMPlayer(provider, { maxContextChars: 100 }), new ScriptedPlayer(() => null)), { seed: 4 });
  assert.ok(sawCompactedNote);
  assert.ok(!JSON.stringify(table.log.viewFor("B")).includes("private-memento"));
});
