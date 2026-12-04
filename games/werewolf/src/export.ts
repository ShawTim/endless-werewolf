/** Write a finished game in the legacy file layout the replay site reads, plus the full event log. */
import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { GameRecord } from "@endless-werewolf/core";
import { projectTrack } from './bilingual.ts';
import type { WerewolfResult } from "./game.ts";

export const HARNESS = "endless-werewolf";
export const HARNESS_VERSION = "0.1.0";

export function nightResult(r: WerewolfResult) {
  const s = r.state;
  return {
    game_id: s.game_id,
    players: Object.fromEntries(s.seating_order.map((id) => {
      const p = s.players[id];
      return [id, { ...p, ...(p.$zh && { $zh: { ...p.$zh, night_memory_text: p.$zh.night_memory.join(' ') } }), night_memory_text: p.night_memory.join(" ") }];
    })),
    seating_order: s.seating_order,
    center_cards: s.center_cards,
    night_trace: s.night_trace,
  };
}

export function writeGame(record: GameRecord<WerewolfResult>, dir: string, extra: { config?: unknown; roster?: unknown; requireChinese?: boolean } = {}): void {
  mkdirSync(dir, { recursive: true });
  const r = record.outcome.result;
  const dump = (name: string, payload: unknown) => writeFileSync(join(dir, name), JSON.stringify(payload, null, 2), "utf8");
  const night = nightResult(r);
  const now = new Date().toISOString();
  const manifest = {
    game_id: r.state.game_id, status: "completed", created_at: record.startedAt, updated_at: now, completed_at: record.finishedAt,
    outcome: r.resolve.outcome,
    localization: (r.inlineBilingual || extra.requireChinese) ? { 'zh-Hant': 'pending' } : undefined,
    localization_source: r.inlineBilingual ? 'inline-tool-calls' : undefined,
    phases: Object.fromEntries(["night", "day", "vote", "resolve", "postgame"].map((k) => [k, { file: `${k}_result.json`, updated_at: now }])),
    harness: {
      name: HARNESS, version: HARNESS_VERSION, game: record.game, seed: record.seed, config: extra.config, roster: extra.roster,
      seats: record.seats.map((s) => ({ id: s.id, name: s.name, kind: s.kind, provider_model: s.model, display_name: s.displayName, meta: s.meta, usage: s.stats })),
    },
  };
  const phases = Object.entries({ night, day:r.day, vote:r.vote, resolve:r.resolve, postgame:r.postgame });
  const enNight: typeof night = r.inlineBilingual ? projectTrack(night, false) : night;
  for (const [phase, data] of phases) dump(`${phase}_result.json`, phase === "night" ? enNight : r.inlineBilingual ? projectTrack(data, false) : data);
  writeFileSync(join(dir, "chat_history.md"), r.chatHistory, "utf8");
  writeFileSync(join(dir, "events.jsonl"), record.events.map((e) => JSON.stringify(e)).join("\n") + "\n", "utf8");
  for (const p of Object.values(enNight.players)) {
    dump(`player_${p.id}.json`, {
      id: p.id, name: p.name, model: p.model, persona: p.persona, thinking: p.thinking,
      initial_role: p.initial_role, current_role: p.current_role, night_memory: p.night_memory_text,
      night_memory_list: p.night_memory, night_actions: p.night_actions,
    });
  }
  const commitManifest = () => {
    dump('manifest.json.tmp', manifest);
    renameSync(join(dir, 'manifest.json.tmp'), join(dir, 'manifest.json'));
  };
  if (r.inlineBilingual && manifest.localization) {
    try {
      for (const [phase, data] of phases) {
        const zh = projectTrack(data, true);
        dump(`${phase}_result_zh.json`, zh);
        if (phase === 'day') writeFileSync(join(dir, 'chat_history_zh.md'), zh.chat_history, 'utf8');
      }
      manifest.localization['zh-Hant'] = 'ready';
    } catch (err) {
      manifest.localization['zh-Hant'] = 'failed';
      commitManifest(); // original English record survives; never silently call a translator
      throw err;
    }
  }
  commitManifest();
}
