/**
 * Run Werewolf games with Agent Table.
 *
 *   npm run werewolf -- --mock --out /tmp/ww                 offline mock game
 *   npm run werewolf -- --record --post                      real game (keys from .env), recorded
 *   npm run werewolf -- --replay data/games/game_000010/cassette.jsonl --out /tmp/replay
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";
import {
  LLMPlayer, MockProvider, RecordingProvider, ReplayProvider, buildProvider, runGame,
  type GameRecord, type Provider, type ProviderProfile, type SeatSpec,
} from "@agent-table/core";
import { cassetteWriter, loadDotenv, readCassette } from "@agent-table/core/node";
import { Werewolf, type WerewolfConfig, type WerewolfResult } from "./game.ts";
import { writeGame } from "./export.ts";
import type { PlayerProfile } from "./rules.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const readJson = <T>(p: string): T => JSON.parse(readFileSync(p, "utf8")) as T;

interface Roster { name?: string; players_file?: string; seats: Record<string, { profile: string; model?: string }> }

const { values: args } = parseArgs({
  options: {
    roster: { type: "string", default: join(ROOT, "data/rosters/hydrogen-vs-deepseek.json") },
    games: { type: "string", default: "1" },
    seed: { type: "string" },
    out: { type: "string" },
    mock: { type: "boolean", default: false },
    record: { type: "boolean", default: false },
    replay: { type: "string" },
    "loose-replay": { type: "boolean", default: false },
    memory: { type: "string", default: "off" },
    debate: { type: "string", default: "live" },
    "no-notebook": { type: "boolean", default: false },
    "no-claims-board": { type: "boolean", default: false },
    "max-speeches": { type: "string", default: "14" },
    post: { type: "boolean", default: false },
  },
});

loadDotenv(join(ROOT, ".env"));
const roster = readJson<Roster>(resolve(args.roster!));
const profiles = readJson<PlayerProfile[]>(join(ROOT, roster.players_file ?? "data/players.json"));
const providerProfiles = readJson<Record<string, ProviderProfile>>(join(ROOT, "config/providers.json"));
const roles = readJson<string[]>(join(ROOT, "data/roles_pool.json"));
const gamesDir = resolve(args.out ?? join(ROOT, "data/games"));
const memoryDir = join(ROOT, "data/agent_memory");
const useRealData = !args.mock && !args.replay && !args.out;

function nextGameId(): string {
  const nums = existsSync(gamesDir) ? readdirSync(gamesDir).map((d) => /^game_(\d+)$/.exec(d)?.[1]).filter(Boolean).map(Number) : [];
  return `game_${String((nums.length ? Math.max(...nums) : 0) + 1).padStart(6, "0")}`;
}

function priorSpeeches(): string[] {
  const dir = join(ROOT, "data/games");
  const out: string[] = [];
  for (const g of readdirSync(dir)) {
    const f = join(dir, g, "day_result.json");
    if (!existsSync(f)) continue;
    for (const e of readJson<{ day_trace?: { type: string; speech?: string }[] }>(f).day_trace ?? []) if (e.type === "speech" && e.speech) out.push(e.speech);
  }
  return out;
}

function loadLessons(): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const p of profiles) {
    const f = join(memoryDir, `player_${p.id}.json`);
    if (existsSync(f)) out[p.id] = readJson<{ lessons: { lesson: string }[] }>(f).lessons.map((l) => l.lesson);
  }
  return out;
}

function saveLessons(gameId: string, lessons: Record<string, string>): void {
  mkdirSync(memoryDir, { recursive: true });
  for (const [id, lesson] of Object.entries(lessons)) {
    const f = join(memoryDir, `player_${id}.json`);
    const data = existsSync(f) ? readJson<{ lessons: { game_id: string; lesson: string }[] }>(f) : { lessons: [] };
    data.lessons = [...data.lessons, { game_id: gameId, lesson }].slice(-10);
    writeFileSync(f, JSON.stringify(data, null, 2));
  }
}

function seatsFor(gameDir: string, seed: number): SeatSpec[] {
  const replay = args.replay ? readCassette(resolve(args.replay)) : null;
  const record = args.record && !replay ? cassetteWriter(join(gameDir, "cassette.jsonl")) : null;
  return profiles.map((p) => {
    const seat = roster.seats[p.id];
    if (!seat) throw new Error(`roster has no seat for player ${p.id}`);
    let provider: Provider = replay ? new ReplayProvider(p.name, replay, !args["loose-replay"])
      : args.mock ? new MockProvider(p.name, seed, `mock-${seat.profile}`)
      : buildProvider(seat.profile, providerProfiles, p.name, process.env, seed);
    if (record) provider = new RecordingProvider(provider, record);
    return { id: p.id, name: p.name, player: new LLMPlayer(provider), meta: { profile: seat.profile, model: seat.model ?? seat.profile } };
  });
}

function summarize(record: GameRecord<WerewolfResult>): string {
  const r = record.outcome.result;
  const s = record.seats.reduce((a, x) => ({ calls: a.calls + x.stats.calls, tools: a.tools + x.stats.toolCalls,
    tokens: a.tokens + x.stats.promptTokens + x.stats.completionTokens }), { calls: 0, tools: 0, tokens: 0 });
  const speeches = r.day.day_trace.filter((e) => e.type === "speech").length;
  return `${r.state.game_id}: ${r.resolve.outcome} | executed ${r.vote.executed.join(", ")} | ${speeches} speeches | ` +
    `${s.calls} model calls, ${s.tools} tool calls, ~${s.tokens} tokens`;
}

let seed = args.seed ? Number(args.seed) : Math.floor(Math.random() * 2 ** 31);
if (args.replay && !args.seed) {
  const m = join(dirname(resolve(args.replay)), "manifest.json");
  if (existsSync(m)) seed = readJson<{ harness: { seed: number } }>(m).harness.seed;
}

for (let i = 0; i < Number(args.games); i++) {
  const gameId = nextGameId();
  const gameDir = join(gamesDir, gameId);
  const config: Partial<WerewolfConfig> = {
    memory: args.memory === "lessons" ? "lessons" : "off",
    debate: args.debate === "floor" ? "floor" : "live",
    notebook: !args["no-notebook"],
    claimsBoard: !args["no-claims-board"],
    maxSpeeches: Number(args["max-speeches"]),
  };
  const game = new Werewolf({
    profiles, roles, gameId, config,
    priorSpeeches: useRealData ? priorSpeeches() : [],
    lessons: config.memory === "lessons" ? loadLessons() : {},
  });
  const { record } = await runGame(game, seatsFor(gameDir, seed + i), { seed: seed + i });
  writeGame(record, gameDir, { config: game.cfg, roster: roster.name });
  if (useRealData && config.memory === "lessons") saveLessons(gameId, record.outcome.result.newLessons);
  console.log(summarize(record));
  if (args.post) {
    execFileSync("python3", ["-c", `import sys; sys.path.insert(0, ${JSON.stringify(ROOT)})
from pathlib import Path
import tag_phase, translate_zh_phase
d = Path(${JSON.stringify(gameDir)})
tag_phase.run_tag_phase(game_dir=d)
translate_zh_phase.run_translate_zh_phase(game_dir=d)`], { stdio: "inherit", cwd: ROOT });
  }
}
