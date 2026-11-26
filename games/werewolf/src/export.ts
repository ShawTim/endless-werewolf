/** Write a finished game in the legacy file layout the replay site reads, plus the full event log. */
import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { GameRecord } from "@agent-table/core";
import type { WerewolfResult } from "./game.ts";

export const HARNESS = "agent-table";
export const HARNESS_VERSION = "0.1.0";

export function nightResult(r: WerewolfResult) {
  const s = r.state;
  return {
    game_id: s.game_id,
    players: Object.fromEntries(s.seating_order.map((id) => {
      const p = s.players[id];
      return [id, { ...p, night_memory_text: p.night_memory.join(" ") }];
    })),
    seating_order: s.seating_order,
    center_cards: s.center_cards,
    night_trace: s.night_trace,
  };
}

export function writeGame(record: GameRecord<WerewolfResult>, dir: string, extra: { config?: unknown; roster?: unknown } = {}): void {
  mkdirSync(dir, { recursive: true });
  const r = record.outcome.result;
  const dump = (name: string, payload: unknown) => writeFileSync(join(dir, name), JSON.stringify(payload, null, 2), "utf8");
  const night = nightResult(r);
  const now = new Date().toISOString();
  const manifest = {
    game_id: r.state.game_id, status: "completed", created_at: record.startedAt, updated_at: now, completed_at: record.finishedAt,
    outcome: r.resolve.outcome,
    phases: Object.fromEntries(["night", "day", "vote", "resolve", "postgame"].map((k) => [k, { file: `${k}_result.json`, updated_at: now }])),
    harness: {
      name: HARNESS, version: HARNESS_VERSION, game: record.game, seed: record.seed, config: extra.config, roster: extra.roster,
      seats: record.seats.map((s) => ({ id: s.id, name: s.name, kind: s.kind, provider_model: s.model, display_name: s.displayName, meta: s.meta, usage: s.stats })),
    },
  };
  dump("night_result.json", night);
  dump("day_result.json", r.day);
  dump("vote_result.json", r.vote);
  dump("resolve_result.json", r.resolve);
  dump("postgame_result.json", r.postgame);
  writeFileSync(join(dir, "chat_history.md"), r.chatHistory, "utf8");
  writeFileSync(join(dir, "events.jsonl"), record.events.map((e) => JSON.stringify(e)).join("\n") + "\n", "utf8");
  for (const p of Object.values(night.players)) {
    dump(`player_${p.id}.json`, {
      id: p.id, name: p.name, model: p.model, persona: p.persona, thinking: p.thinking,
      initial_role: p.initial_role, current_role: p.current_role, night_memory: p.night_memory_text,
      night_memory_list: p.night_memory, night_actions: p.night_actions,
    });
  }
  // Publishing the completed manifest is the archive builder's commit point.
  dump("manifest.json.tmp", manifest);
  renameSync(join(dir, "manifest.json.tmp"), join(dir, "manifest.json"));
}
