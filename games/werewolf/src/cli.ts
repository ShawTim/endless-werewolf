/**
 * Run Werewolf games with Endless Werewolf.
 *
 * Examples:
 *   npm run werewolf -- --mock --out /tmp/ww                               offline mock game
 *   npm run werewolf -- --record                                           auto-uses providers in .env
 *   npm run werewolf -- --seats openai:gpt-4o,openai:gpt-4o-mini --record  explicit per-seat models
 *   npm run werewolf -- --roster path/to/roster.json --record --post       custom roster file
 *   npm run werewolf -- --replay data/games/game_000010/cassette.jsonl --out /tmp/replay
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";
import {
  LLMPlayer, MockProvider, RecordingProvider, ReplayProvider, buildProvider, discoverEnvProfiles, parseSeatSpecs, runGame,
  type GameRecord, type Provider, type ProviderProfile, type SeatSpec,
} from "@endless-werewolf/core";
import { cassetteWriter, gamesRoot, loadDotenv, readCassette, reserveGame } from "@endless-werewolf/core/node";
import { Werewolf, type WerewolfConfig, type WerewolfResult } from "./game.ts";
import { exportReplay, needsChinese } from "./replay-export.ts";
import type { PlayerProfile } from "./rules.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const readJson = <T>(p: string): T => JSON.parse(readFileSync(p, "utf8")) as T;

interface Roster { name?: string; players_file?: string; seats: Record<string, { profile: string; model?: string }> }

const { values: args } = parseArgs({
  options: {
    seats: { type: "string" },
    roster: { type: "string" },
    games: { type: "string", default: "1" },
    seed: { type: "string" },
    out: { type: "string" },
    mock: { type: "boolean", default: false },
    record: { type: "boolean", default: false },
    replay: { type: "string" },
    "loose-replay": { type: "boolean", default: false },
    memory: { type: "string", default: "off" },
    "memory-dir": { type: "string" },
    debate: { type: "string", default: "live" },
    "no-notebook": { type: "boolean", default: false },
    "no-claims-board": { type: "boolean", default: false },
    "max-speeches": { type: "string", default: "14" },
    "live-acts": { type: "string" },
    post: { type: "boolean", default: false }, // legacy opt-in for offline archives
    "english-only": { type: "boolean", default: false },
    "inline-bilingual": { type: "boolean", default: false },
  },
});

loadDotenv(join(ROOT, ".env"));
const roster = args.roster ? readJson<Roster>(resolve(args.roster)) : null;
const profiles = readJson<PlayerProfile[]>(join(ROOT, roster?.players_file ?? "data/players.json"));
const providersPath = join(ROOT, "config/providers.json");
const providerProfiles = existsSync(providersPath) ? readJson<Record<string, ProviderProfile>>(providersPath) : {};
const roles = readJson<string[]>(join(ROOT, "data/roles_pool.json"));
const gamesDir = gamesRoot(ROOT, args.out);
const memoryDir = resolve(args["memory-dir"] ?? join(gamesDir, "agent_memory"));
const useRealData = !args.mock && !args.replay;

function resolveSeatAssignments(): { spec: string; label?: string }[] {
  if (args.seats) return parseSeatSpecs(args.seats, profiles.length).map((spec) => ({ spec }));
  if (roster) {
    return profiles.map((p) => {
      const seat = roster.seats[p.id];
      if (!seat) throw new Error(`roster has no seat for player ${p.id}`);
      return { spec: seat.profile, label: seat.model };
    });
  }
  if (args.mock) return profiles.map(() => ({ spec: "mock", label: "mock" }));
  const envNames = Object.keys(discoverEnvProfiles(process.env)).filter((k) => k !== "translator").sort();
  if (!envNames.length) {
    throw new Error("No providers configured. Pass --mock, --seats <spec>, --roster <file>, or set <NAME>_BASE_URL + <NAME>_API_KEY + <NAME>_MODEL in .env");
  }
  return profiles.map((_, i) => ({ spec: envNames[i % envNames.length] }));
}

function priorSpeeches(): string[] {
  const dir = gamesDir;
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

if (args['inline-bilingual'] && args['english-only']) throw new Error('--inline-bilingual conflicts with --english-only');
const liveActs = args["live-acts"] === undefined ? undefined : Number(args["live-acts"]);
if (liveActs !== undefined && (!Number.isSafeInteger(liveActs) || liveActs < 1)) throw new Error("--live-acts requires a positive integer");

const assignments: { spec: string; label?: string }[] = args.replay ? profiles.map(() => ({ spec: "replay" })) : resolveSeatAssignments();

function seatsFor(gameDir: string, seed: number): SeatSpec[] {
  const replay = args.replay ? readCassette(resolve(args.replay)) : null;
  const record = args.record && !replay ? cassetteWriter(join(gameDir, "cassette.jsonl")) : null;
  return profiles.map((p, i) => {
    const { spec, label } = assignments[i];
    let provider: Provider = replay ? new ReplayProvider(p.name, replay, !args["loose-replay"])
      : args.mock ? new MockProvider(p.name, seed, label ?? (spec === "mock" ? "mock" : `mock-${spec}`))
      : buildProvider(spec, providerProfiles, p.name, process.env, seed);
    if (record) provider = new RecordingProvider(provider, record);
    return { id: p.id, name: p.name, persona: p.persona, player: new LLMPlayer(provider), meta: { profile: spec, model: label ?? provider.model } };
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
  const { gameId, gameDir } = reserveGame(gamesDir, "onenight");
  console.log(`Game directory: ${gameDir}`);
  const config: Partial<WerewolfConfig> = {
    inlineBilingual: args['inline-bilingual'],
    memory: args.memory === "lessons" ? "lessons" : "off",
    debate: args.debate === "floor" ? "floor" : "live",
    notebook: !args["no-notebook"],
    claimsBoard: !args["no-claims-board"],
    maxSpeeches: Number(args["max-speeches"]),
    ...(liveActs !== undefined ? { maxActsPerPlayer: liveActs } : {}),
  };
  const game = new Werewolf({
    profiles, roles, gameId, config,
    priorSpeeches: useRealData ? priorSpeeches() : [],
    lessons: config.memory === "lessons" ? loadLessons() : {},
  });
  const { record } = await runGame(game, seatsFor(gameDir, seed + i), { seed: seed + i });
  console.log(summarize(record));
  if (useRealData && config.memory === "lessons") saveLessons(gameId, record.outcome.result.newLessons);
  exportReplay(record, gameDir, needsChinese(record, args), { config: game.cfg, roster: roster?.name ?? args.seats ?? "auto" });
}
