#!/usr/bin/env node
/**
 * Unified CLI for Endless Werewolf.
 *
 * Commands:
 *   endless-werewolf probe                                      check all providers in .env
 *   endless-werewolf run <classic-werewolf|one-night-werewolf|trpg|liars-dice> [options]        run 1 game with live event stream
 *   endless-werewolf tournament <classic-werewolf|one-night-werewolf|trpg|liars-dice> [options] rotated-seat multi-game benchmark
 *   endless-werewolf inspect <events.jsonl> [--seat <id|gm>]    visibility-filtered Seat Inspector
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";
import {
  LLMPlayer, MockProvider, RecordingProvider, ReplayProvider, ScriptedPlayer, buildProvider, canSee,
  discoverEnvProfiles, formatEvent, parseSeatSpecs, randomPolicy, runGame, runTournament, t, tool, toolSchema,
  type Game, type GameEvent, type Provider, type ProviderProfile, type SeatSpec,
} from "@endless-werewolf/core";
import { cassetteWriter, gamesRoot, loadDotenv, readCassette, reserveGame } from "@endless-werewolf/core/node";
import { Werewolf, type WerewolfConfig } from "../games/werewolf/src/game.ts";
import { exportReplay, needsChinese } from "../games/werewolf/src/replay-export.ts";
import type { PlayerProfile } from "../games/werewolf/src/rules.ts";
import { ClassicWerewolf, type HuntOrder } from '../games/classic-werewolf/src/index.ts';
import { LiarsDice, heuristicPolicy } from "../games/liars-dice/src/index.ts";
import { TrpgAdventure, type AdventurerSpec, type TrpgScenario } from "../games/trpg/src/index.ts";
import { createCommandImageHook } from "../games/trpg/src/image-hook.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const readJson = <T>(p: string): T => JSON.parse(readFileSync(p, "utf8")) as T;

loadDotenv(join(ROOT, ".env"));
const providersPath = join(ROOT, "config/providers.json");
const providerProfiles = existsSync(providersPath) ? readJson<Record<string, ProviderProfile>>(providersPath) : {};

function usage(): never {
  console.log(`Usage:
  npm run endless-werewolf -- probe
  npm run endless-werewolf -- run <classic-werewolf|one-night-werewolf|trpg|liars-dice> [--mock] [--seats a,b] [--seed N] [--record] [--replay <file>] [--out <archive-root>] [--quiet] [--no-draft-review] [--event-only] [--first-hunt-order seat|shuffled] [--live-acts N] [--english-only | --inline-bilingual] [--image-cmd <cmd>] [--scenes N] [--scenario default|improvise|<file.json>] [--theme <prompt>]
  npm run endless-werewolf -- tournament <classic-werewolf|one-night-werewolf|trpg|liars-dice> [--games 6] [--mock] [--seats a,b] [--seed N] [--out <dir>]
  npm run endless-werewolf -- inspect <events.jsonl> [--seat <id|gm>]`);
  process.exit(0);
}

async function cmdProbe() {
  const found = discoverEnvProfiles(process.env);
  const names = Object.keys(found).sort();
  if (!names.length) {
    console.error("No providers found in .env. Set <NAME>_BASE_URL, <NAME>_API_KEY, <NAME>_MODEL.");
    process.exit(1);
  }
  const probeTool = tool({
    name: "probe", description: "[ENDS TURN] Report status.", terminal: true,
    params: t.object({ note: t.str({ max: 60 }), target: t.nullable(t.oneOf(["Alice", "Bob"])), score: t.int(0, 100) }),
    handler: (a) => a,
  });
  console.log(`Probing ${names.length} provider(s) from .env (native tool calling + nullable schema + reasoning_effort)...\n`);
  for (const name of names) {
    const p = buildProvider(name, providerProfiles, `probe-${name}`, process.env);
    try {
      const c = await p.complete(
        [{ role: "user", content: 'Call probe with note="ready", target=null, score=42.' }],
        [toolSchema(probeTool)],
        "required",
      );
      const ok = c.toolCalls.length > 0 && c.toolCalls[0].arguments !== null;
      console.log(`  ✓ ${name.padEnd(14)} model=${c.model}  latency=${c.latencyMs}ms  nativeTools=${ok}  tokens=${c.usage.promptTokens}/${c.usage.completionTokens}`);
    } catch (e) {
      console.log(`  ✗ ${name.padEnd(14)} model=${p.model}  ERROR: ${(e as Error).message.slice(0, 200)}`);
    }
  }
}

function makePlayer(spec: string, seatName: string, seed: number, opts: { mock?: boolean; record?: (e: any) => void; replay?: any[]; loose?: boolean }) {
  if (spec === "random") return { player: new ScriptedPlayer(randomPolicy, { seed, model: "baseline:random" }), model: "baseline:random" };
  if (spec === "heuristic") return { player: new ScriptedPlayer(heuristicPolicy(), { seed, model: "baseline:heuristic" }), model: "baseline:heuristic" };
  let provider: Provider = opts.replay
    ? new ReplayProvider(seatName, opts.replay, !opts.loose)
    : opts.mock
      ? new MockProvider(seatName, seed, spec === "mock" ? "mock" : `mock-${spec}`)
      : buildProvider(spec, providerProfiles, seatName, process.env, seed);
  if (opts.record) provider = new RecordingProvider(provider, opts.record);
  return { player: new LLMPlayer(provider), model: provider.model };
}

function resolveSpecs(seatCount: number, args: { seats?: string; mock?: boolean; replay?: string }): string[] {
  if (args.replay) return Array.from({ length: seatCount }, () => "replay");
  if (args.seats) return parseSeatSpecs(args.seats, seatCount);
  if (args.mock) return Array.from({ length: seatCount }, (_, i) => (i % 2 === 0 ? "mock-a" : "mock-b"));
  const envNames = Object.keys(discoverEnvProfiles(process.env)).filter((k) => k !== "translator").sort();
  if (!envNames.length) throw new Error("No providers configured. Pass --mock, --seats <spec>, or set <NAME>_BASE_URL + <NAME>_API_KEY in .env");
  return Array.from({ length: seatCount }, (_, i) => envNames[i % envNames.length]);
}

interface TrpgCastRow {
  id: string;
  role: "gm" | "adventurer";
  name: string;
  name_zh: string;
  persona: string;
  maxHp?: number;
  stats?: AdventurerSpec["stats"];
  items?: string[];
  secret?: string;
}

interface TrpgCliOpts {
  imageCmd?: string;
  maxScenes?: number;
  scenario?: "default" | "improvise" | TrpgScenario;
  theme?: string;
  quiet?: boolean;
}

function makeGameFactory(
  gameName: string,
  config?: Partial<WerewolfConfig>,
  firstHuntOrder: HuntOrder = 'seat',
  trpgOpts?: TrpgCliOpts,
): { seatDefs: { id: string; name: string; persona?: string }[]; create: (gameId: string, gameDir?: string) => Game<unknown>; isWerewolf: boolean } {
  if (gameName === 'classic-werewolf') {
    const cast = readJson<{ id: string; name: string; name_zh: string; persona: string }[]>(join(ROOT, 'data/classic_cast.json'));
    const seatDefs = cast.map((c) => ({ id: c.id, name: c.name, persona: c.persona }));
    const zhNames = Object.fromEntries(cast.map((c) => [c.name, c.name_zh]));
    return {seatDefs, create:()=>new ClassicWerewolf({firstHuntOrder,maxActs:config?.maxActsPerPlayer, eventOnly:config?.idleWakeMs===null,reviewDrafts:config?.reviewDrafts,bilingual:config?.inlineBilingual,zhNames}),isWerewolf:false};
  }
  if (gameName === "werewolf" || gameName === 'one-night-werewolf') {
    const profiles = readJson<PlayerProfile[]>(join(ROOT, "data/players.json"));
    const roles = readJson<string[]>(join(ROOT, "data/roles_pool.json"));
    return {
      seatDefs: profiles.map((p) => ({ id: p.id, name: p.name, persona: p.persona })),
      create: (gameId: string) => new Werewolf({ profiles, roles, gameId, config }),
      isWerewolf: true,
    };
  }
  if (gameName === "trpg") {
    const cast = readJson<TrpgCastRow[]>(join(ROOT, "data/trpg_cast.json"));
    const seatDefs = cast.map((c) => ({ id: c.id, name: c.name, persona: c.persona }));
    const zhNames = Object.fromEntries(cast.map((c) => [c.name, c.name_zh]));
    const adventurers: Partial<Record<string, Omit<AdventurerSpec, "name">>> = {};
    for (const c of cast) {
      if (c.role === "adventurer" && c.maxHp && c.stats && c.items && c.secret) {
        adventurers[c.name] = { maxHp: c.maxHp, stats: c.stats, items: c.items, secret: c.secret };
      }
    }
    return {
      seatDefs,
      create: (_gameId: string, gameDir?: string) => new TrpgAdventure({
        maxScenes: trpgOpts?.maxScenes,
        bilingual: config?.inlineBilingual,
        zhNames,
        adventurers,
        scenario: trpgOpts?.scenario,
        theme: trpgOpts?.theme,
        onSceneImage: trpgOpts?.imageCmd && gameDir
          ? createCommandImageHook(trpgOpts.imageCmd, gameDir, {
              onError: trpgOpts.quiet ? undefined : (msg) => console.error(`[trpg image] ${msg}`),
            })
          : undefined,
      }),
      isWerewolf: false,
    };
  }
  if (gameName === "liars-dice") {
    const seatDefs = readJson<{ id: string; name: string; persona: string }[]>(join(ROOT, 'data/classic_cast.json')).slice(0, 4).map((c) => ({ id: c.id, name: c.name, persona: c.persona }));
    return {
      seatDefs,
      create: () => new LiarsDice({ dicePerPlayer: 3 }),
      isWerewolf: false,
    };
  }
  throw new Error(`unknown game "${gameName}". Available: classic-werewolf, one-night-werewolf (alias: werewolf), trpg, liars-dice`);
}

async function cmdRun(gameName: string, rest: string[]) {
  const { values: args } = parseArgs({
    args: rest,
    options: {
      seats: { type: "string" },
      seed: { type: "string" },
      out: { type: "string" },
      mock: { type: "boolean", default: false },
      record: { type: "boolean", default: false },
      replay: { type: "string" },
      "event-only": { type: "boolean" },
      "first-hunt-order": { type: "string" },
      "english-only": { type: "boolean" },
      "inline-bilingual": { type: "boolean" },
      "no-draft-review": { type: "boolean" },
      "live-acts": { type: "string" },
      "image-cmd": { type: "string" },
      scenes: { type: "string" },
      scenario: { type: "string" },
      theme: { type: "string" },
      "loose-replay": { type: "boolean", default: false },
      quiet: { type: "boolean", default: false },
    },
  });
  const config: Partial<WerewolfConfig> = {};
  if (args['inline-bilingual']) {
    if (args['english-only']) throw new Error('--inline-bilingual conflicts with --english-only');
    config.inlineBilingual = true;
  }
  if (args["live-acts"] !== undefined) {
    const n = Number(args["live-acts"]);
    if (!Number.isSafeInteger(n) || n < 1) throw new Error("--live-acts requires a positive integer");
    config.maxActsPerPlayer = n;
  }
  if (args["event-only"]) config.idleWakeMs = null;
  if (args["no-draft-review"]) config.reviewDrafts = false;
  const werewolfOnlyKeys = Object.keys(config).filter((k) => k !== "inlineBilingual");
  if (!['werewolf','one-night-werewolf','classic-werewolf'].includes(gameName) && werewolfOnlyKeys.length) {
    throw new Error('live discussion options require a Werewolf variant');
  }
  if (config.inlineBilingual && !['werewolf','one-night-werewolf','classic-werewolf','trpg'].includes(gameName)) {
    throw new Error('--inline-bilingual requires a Werewolf variant or trpg');
  }
  let maxScenes: number | undefined;
  if (args.scenes !== undefined) {
    if (gameName !== "trpg") throw new Error("--scenes requires trpg");
    maxScenes = Number(args.scenes);
    if (!Number.isSafeInteger(maxScenes) || maxScenes < 1 || maxScenes > 8) {
      throw new Error("--scenes requires an integer from 1 to 8");
    }
  }
  if (args["image-cmd"] !== undefined && gameName !== "trpg") {
    throw new Error("--image-cmd requires trpg");
  }
  let scenarioOpt: "default" | "improvise" | TrpgScenario | undefined;
  if (args.scenario !== undefined) {
    if (gameName !== "trpg") throw new Error("--scenario requires trpg");
    if (args.scenario === "default" || args.scenario === "improvise") scenarioOpt = args.scenario;
    else {
      const scenarioPath = resolve(args.scenario);
      if (!existsSync(scenarioPath)) throw new Error(`scenario file not found: ${scenarioPath}`);
      scenarioOpt = readJson<TrpgScenario>(scenarioPath);
    }
  }
  if (args.theme !== undefined && gameName !== "trpg") {
    throw new Error("--theme requires trpg");
  }
  const order = args['first-hunt-order'];
  if (order !== undefined && (gameName !== 'classic-werewolf' || (order !== 'seat' && order !== 'shuffled'))) throw new Error('--first-hunt-order requires classic-werewolf and seat or shuffled');
  const factory = makeGameFactory(gameName, config, order, {
    imageCmd: args["image-cmd"],
    maxScenes,
    scenario: scenarioOpt,
    theme: args.theme,
    quiet: args.quiet,
  });
  const seed = args.seed ? Number(args.seed) : Math.floor(Math.random() * 2 ** 31);
  const replay = args.replay ? readCassette(resolve(args.replay)) : null;
  const specs = resolveSpecs(factory.seatDefs.length, { seats: args.seats, mock: args.mock, replay: args.replay });
  const archivePrefix =
    gameName === "classic-werewolf" ? "classic"
    : (gameName === "werewolf" || gameName === "one-night-werewolf") ? "onenight"
    : gameName.toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "") || "game";
  const { gameId, gameDir } = reserveGame(gamesRoot(ROOT, args.out), archivePrefix);
  console.log(`Game directory: ${gameDir}`);
  const record = args.record && !replay ? cassetteWriter(join(gameDir, "cassette.jsonl")) : null;
  const seatNames = Object.fromEntries(factory.seatDefs.map((s) => [s.id, s.name]));
  const seats: SeatSpec[] = factory.seatDefs.map((s, i) => {
    const { player, model } = makePlayer(specs[i], s.name, seed, { mock: args.mock, record: record ?? undefined, replay: replay ?? undefined, loose: args["loose-replay"] });
    return { id: s.id, name: s.name, persona: s.persona, player, meta: { profile: specs[i], model } };
  });
  const game = factory.create(gameId, gameDir);
  const { record: rec } = await runGame(game, seats, {
    seed,
    onEvent: args.quiet ? undefined : (e) => {
      const line = formatEvent(e, seatNames);
      if (line) console.log(line);
    },
  });
  if (factory.isWerewolf) exportReplay(rec as any, gameDir, needsChinese(rec, args));
  else {
    writeFileSync(join(gameDir, "record.json"), JSON.stringify(rec, null, 2));
    writeFileSync(join(gameDir, "events.jsonl"), rec.events.map((e) => JSON.stringify(e)).join("\n") + "\n");
    if (rec.game === 'classic-werewolf') {
      // Public report has only dawn deaths, aired speech, revealed ballots and the final team. Never ship the event log.
      writeFileSync(join(gameDir,'public_report.json'), JSON.stringify(rec.outcome.result,null,2));
      writeFileSync(join(gameDir,'manifest.json.tmp'), JSON.stringify({game_id:gameId,status:'completed',harness:{game:rec.game,seed,first_hunt_order:order ?? 'seat'},completed_at:rec.finishedAt},null,2));
      renameSync(join(gameDir,'manifest.json.tmp'),join(gameDir,'manifest.json'));
    } else if (rec.game === "trpg") {
      // Public TRPG chronicle has only aired scenes, actions, d20 rolls, state changes, and optional scene image paths. Never ship GM whispers/dossier.
      const rep = rec.outcome.result as { scenes?: unknown[]; ending?: string } | undefined;
      writeFileSync(join(gameDir, "trpg_report.json"), JSON.stringify(rec.outcome.result, null, 2));
      writeFileSync(join(gameDir, "manifest.json.tmp"), JSON.stringify({
        game_id: gameId,
        status: "completed",
        harness: { game: rec.game, seed, scenes: rep?.scenes?.length ?? 0, image_hook: Boolean(args["image-cmd"]) },
        completed_at: rec.finishedAt,
      }, null, 2));
      renameSync(join(gameDir, "manifest.json.tmp"), join(gameDir, "manifest.json"));
    }
  }
  const calls = rec.seats.reduce((a, s) => a + s.stats.calls, 0);
  const tokens = rec.seats.reduce((a, s) => a + s.stats.promptTokens + s.stats.completionTokens, 0);
  console.log(`\nSummary: ${gameName} (seed=${seed}) | ${rec.outcome.summary} | ${calls} calls, ~${tokens.toLocaleString()} tokens`);
}

async function cmdTournament(gameName: string, rest: string[]) {
  const { values: args } = parseArgs({
    args: rest,
    options: {
      seats: { type: "string" },
      games: { type: "string", default: "6" },
      seed: { type: "string", default: "100" },
      out: { type: "string" },
      mock: { type: "boolean", default: false },
      "no-rotate": { type: "boolean", default: false },
    },
  });
  const factory = makeGameFactory(gameName);
  const specs = resolveSpecs(factory.seatDefs.length, { seats: args.seats, mock: args.mock });
  const result = await runTournament({
    games: Number(args.games),
    baseSeed: Number(args.seed),
    rotateSeats: !args["no-rotate"],
    makeGame: ({ index }) => factory.create(`game_${String(index + 1).padStart(6, "0")}`),
    makeSeats: ({ seed }) => factory.seatDefs.map((s, i) => {
      const { player, model } = makePlayer(specs[i], s.name, seed, { mock: args.mock });
      return { id: s.id, name: s.name, persona: s.persona, player, meta: { profile: specs[i], model } };
    }),
    onGameDone: ({ index, seed, rotation, record }) => {
      console.log(`  [${index + 1}/${args.games}] seed=${seed} rot=${rotation}: ${record.outcome.summary}`);
    },
  });
  console.log("\n" + result.markdown);
  if (args.out) {
    const dir = resolve(args.out);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "tournament.json"), JSON.stringify(result.summary, null, 2));
    writeFileSync(join(dir, "tournament.md"), result.markdown);
  }
}

function cmdInspect(file: string, rest: string[]) {
  const { values: args } = parseArgs({ args: rest, options: { seat: { type: "string", default: "gm" } } });
  const events: GameEvent[] = readFileSync(resolve(file), "utf8").split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l));
  const start = events.find((e) => e.data?.type === "game_start");
  const seatNames: Record<string, string> = {};
  for (const s of (start?.data?.seats as { id: string; name: string }[] | undefined) ?? []) seatNames[s.id] = s.name;
  const view = args.seat === "gm" ? "gm" : args.seat!;
  console.log(`=== Seat Inspector: ${view === "gm" ? "GOD VIEW (all events)" : `SEAT ${view} (${seatNames[view] ?? view})`} ===`);
  let shown = 0;
  for (const e of events) {
    if (!canSee(e.visibility, view)) continue;
    const line = formatEvent(e, seatNames);
    if (line) { console.log(line); shown++; }
  }
  console.log(`\n(${shown} visible lines out of ${events.length} total events)`);
}

const [cmd, arg1, ...rest] = process.argv.slice(2);
if (!cmd || cmd === "-h" || cmd === "--help") usage();
if (cmd === "probe") await cmdProbe();
else if (cmd === "run") { if (!arg1) usage(); await cmdRun(arg1, rest); }
else if (cmd === "tournament") { if (!arg1) usage(); await cmdTournament(arg1, rest); }
else if (cmd === "inspect") { if (!arg1) usage(); cmdInspect(arg1, rest); }
else usage();
