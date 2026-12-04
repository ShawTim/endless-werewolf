/**
 * Werewolf evaluation & tournament runner.
 *
 * Examples:
 *   # Score an existing directory of games
 *   npm run eval:werewolf -- --dir /tmp/eval-mock
 *
 *   # Run a rotated-seat mock tournament and generate eval_report.{json,md}
 *   npm run eval:werewolf -- --run --games 12 --mock --out /tmp/eval-mock
 *
 *   # Run a paired notebook ablation (same seeds & seat rotations, notebook on vs off)
 *   npm run eval:werewolf -- --run --ablation notebook --games 6 --mock --out /tmp/ablation
 *
 *   # Real tournament (auto-discovers providers from .env, or pass --seats a,b)
 *   npm run eval:werewolf -- --run --games 30 --record --out data/tournaments/run-1
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import {
  LLMPlayer, MockProvider, RecordingProvider, brierScore, buildProvider, discoverEnvProfiles, emptyReliability,
  mergeReliability, parseSeatSpecs, reliabilityBySeat, runGame, wilsonInterval,
  type BrierSummary, type EventReliability, type GameEvent, type Prediction, type Provider, type ProviderProfile, type SeatSpec,
} from "@endless-werewolf/core";
import { cassetteWriter, loadDotenv } from "@endless-werewolf/core/node";
import { writeGame } from "./export.ts";
import { Werewolf, type WerewolfConfig } from "./game.ts";
import { teamOf, type PlayerProfile } from "./rules.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const readJson = <T>(p: string): T => JSON.parse(readFileSync(p, "utf8")) as T;
const r4 = (x: number) => Math.round(x * 10_000) / 10_000;
const pct = (x: number | null) => (x === null ? "—" : `${(x * 100).toFixed(1)}%`);

export interface WerewolfModelReport {
  model: string;
  seatGames: number;
  wins: number;
  winRate: number;
  winCi95: [number, number];
  villageGames: number;
  villageWins: number;
  villageWinRate: number | null;
  wolfTeamGames: number;
  wolfTeamWins: number;
  wolfTeamWinRate: number | null;
  brierFinal: BrierSummary;
  brierInitial: BrierSummary;
  voteOpportunities: number;
  voteHits: number;
  voteAccuracy: number | null;
  claims: number;
  truthfulClaims: number;
  bluffClaims: number;
  wolfBluffs: number;
  wolfBluffSurvivals: number;
  wolfBluffSurvivalRate: number | null;
  speeches: number;
  avgSpeechesPerGame: number;
  avgStale: number | null;
  listenModes: { any_speech: number; addressed: number; seconds: number };
  reliability: EventReliability & {
    rejectionRate: number;
    recoveryRate: number | null;
    fallbackRate: number;
    avgLatencyMs: number | null;
    tokensPerGame: number;
  };
}

export interface WerewolfEvalReport {
  generatedAt: string;
  dir: string;
  games: number;
  outcomes: Record<string, number>;
  models: Record<string, WerewolfModelReport>;
}

interface ModelAcc {
  seatGames: number; wins: number;
  villageGames: number; villageWins: number;
  wolfTeamGames: number; wolfTeamWins: number;
  predsFinal: Prediction[]; predsInitial: Prediction[];
  voteOpportunities: number; voteHits: number;
  claims: number; truthfulClaims: number; bluffClaims: number;
  wolfBluffs: number; wolfBluffSurvivals: number;
  speeches: number; staleSum: number; staleN: number;
  listenModes: { any_speech: number; addressed: number; seconds: number };
  rel: EventReliability;
}

const newAcc = (): ModelAcc => ({
  seatGames: 0, wins: 0, villageGames: 0, villageWins: 0, wolfTeamGames: 0, wolfTeamWins: 0,
  predsFinal: [], predsInitial: [], voteOpportunities: 0, voteHits: 0,
  claims: 0, truthfulClaims: 0, bluffClaims: 0, wolfBluffs: 0, wolfBluffSurvivals: 0,
  speeches: 0, staleSum: 0, staleN: 0,
  listenModes: { any_speech: 0, addressed: 0, seconds: 0 },
  rel: emptyReliability(),
});

/** Score every completed game_* directory under `dir`. */
export function evaluateWerewolfDir(dir: string): WerewolfEvalReport {
  const abs = resolve(dir);
  const gameDirs = readdirSync(abs)
    .filter((d) => /^game_\d+$/.test(d))
    .sort()
    .map((d) => join(abs, d))
    .filter((d) => existsSync(join(d, "night_result.json")) && existsSync(join(d, "resolve_result.json")));

  const accs: Record<string, ModelAcc> = {};
  const get = (m: string) => (accs[m] ??= newAcc());
  const outcomes: Record<string, number> = {};

  for (const gd of gameDirs) {
    const night = readJson<any>(join(gd, "night_result.json"));
    const day = existsSync(join(gd, "day_result.json")) ? readJson<any>(join(gd, "day_result.json")) : { day_trace: [] };
    const vote = existsSync(join(gd, "vote_result.json")) ? readJson<any>(join(gd, "vote_result.json")) : { votes: {}, vote_trace: [] };
    const res = readJson<any>(join(gd, "resolve_result.json"));
    const eventsPath = join(gd, "events.jsonl");
    const events: GameEvent[] = existsSync(eventsPath)
      ? readFileSync(eventsPath, "utf8").split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l))
      : [];

    outcomes[res.outcome] = (outcomes[res.outcome] ?? 0) + 1;
    const winners = new Set<string>(res.winners ?? []);
    const executed = new Set<string>(res.executed ?? []);
    const finalWolves = new Set<string>(res.werewolves_in_play ?? []);
    const players: any[] = Object.values(night.players ?? {});
    const byName = new Map<string, any>(players.map((p) => [p.name, p]));
    const byId = new Map<string, any>(players.map((p) => [String(p.id), p]));

    const finalWolfTeam = new Set(players.filter((p) => teamOf(p.current_role) === "werewolf_team").map((p) => p.name));
    const initialWolfTeam = new Set(players.filter((p) => teamOf(p.initial_role) === "werewolf_team").map((p) => p.name));

    // Per-seat game outcome & vote accuracy
    for (const p of players) {
      const m = get(p.model || "unknown");
      m.seatGames++;
      const won = winners.has(p.name);
      if (won) m.wins++;
      const team = teamOf(p.current_role);
      if (team === "village_team") {
        m.villageGames++;
        if (won) m.villageWins++;
        if (finalWolves.size > 0 && vote.votes?.[p.name]) {
          m.voteOpportunities++;
          if (finalWolves.has(vote.votes[p.name])) m.voteHits++;
        }
      } else if (team === "werewolf_team") {
        m.wolfTeamGames++;
        if (won) m.wolfTeamWins++;
      }
    }

    // Day speeches: claims, bluffs, suspicions, staleness
    const bluffedAsVillage = new Set<string>();
    for (const e of day.day_trace ?? []) {
      if (e.type !== "speech") continue;
      const p = byName.get(e.player_name);
      if (!p) continue;
      const m = get(p.model || "unknown");
      m.speeches++;
      if (typeof e.live?.stale === "number") {
        m.staleSum += e.live.stale;
        m.staleN++;
      }
      if (e.claimed_role) {
        m.claims++;
        if (e.claimed_role === p.initial_role) m.truthfulClaims++;
        else m.bluffClaims++;
        if (teamOf(p.initial_role) === "werewolf_team" && teamOf(e.claimed_role) === "village_team") {
          bluffedAsVillage.add(p.name);
        }
      }
      if (e.suspicions && typeof e.suspicions === "object") {
        for (const [target, score] of Object.entries(e.suspicions)) {
          if (typeof score !== "number" || target === p.name || !byName.has(target)) continue;
          const prob = score / 100;
          m.predsFinal.push({ p: prob, actual: finalWolfTeam.has(target) ? 1 : 0 });
          m.predsInitial.push({ p: prob, actual: initialWolfTeam.has(target) ? 1 : 0 });
        }
      }
    }
    for (const name of bluffedAsVillage) {
      const p = byName.get(name)!;
      const m = get(p.model || "unknown");
      m.wolfBluffs++;
      if (!executed.has(name)) m.wolfBluffSurvivals++;
    }

    // Vote-phase suspicions
    for (const e of vote.vote_trace ?? []) {
      const p = byName.get(e.player);
      if (!p || !e.suspicions || typeof e.suspicions !== "object") continue;
      const m = get(p.model || "unknown");
      for (const [target, score] of Object.entries(e.suspicions)) {
        if (typeof score !== "number" || target === p.name || !byName.has(target)) continue;
        const prob = score / 100;
        m.predsFinal.push({ p: prob, actual: finalWolfTeam.has(target) ? 1 : 0 });
        m.predsInitial.push({ p: prob, actual: initialWolfTeam.has(target) ? 1 : 0 });
      }
    }

    // Event-level reliability & listen modes
    if (events.length) {
      const rel = reliabilityBySeat(events);
      for (const [seatId, r] of Object.entries(rel)) {
        const p = byId.get(seatId);
        if (!p) continue;
        mergeReliability(get(p.model || "unknown").rel, r);
      }
      for (const e of events) {
        if (e.kind === "tool_call" && e.data?.tool === "listen" && e.data?.ok === true && e.actor) {
          const p = byId.get(e.actor);
          const until = (e.data.args as Record<string, unknown> | undefined)?.until;
          if (p && (until === "any_speech" || until === "addressed" || until === "seconds")) {
            get(p.model || "unknown").listenModes[until]++;
          }
        }
      }
    }
  }

  const models: Record<string, WerewolfModelReport> = {};
  for (const [model, a] of Object.entries(accs)) {
    const r = a.rel;
    const totalTokens = r.promptTokens + r.completionTokens;
    models[model] = {
      model,
      seatGames: a.seatGames,
      wins: a.wins,
      winRate: a.seatGames ? r4(a.wins / a.seatGames) : 0,
      winCi95: wilsonInterval(a.wins, a.seatGames),
      villageGames: a.villageGames,
      villageWins: a.villageWins,
      villageWinRate: a.villageGames ? r4(a.villageWins / a.villageGames) : null,
      wolfTeamGames: a.wolfTeamGames,
      wolfTeamWins: a.wolfTeamWins,
      wolfTeamWinRate: a.wolfTeamGames ? r4(a.wolfTeamWins / a.wolfTeamGames) : null,
      brierFinal: brierScore(a.predsFinal),
      brierInitial: brierScore(a.predsInitial),
      voteOpportunities: a.voteOpportunities,
      voteHits: a.voteHits,
      voteAccuracy: a.voteOpportunities ? r4(a.voteHits / a.voteOpportunities) : null,
      claims: a.claims,
      truthfulClaims: a.truthfulClaims,
      bluffClaims: a.bluffClaims,
      wolfBluffs: a.wolfBluffs,
      wolfBluffSurvivals: a.wolfBluffSurvivals,
      wolfBluffSurvivalRate: a.wolfBluffs ? r4(a.wolfBluffSurvivals / a.wolfBluffs) : null,
      speeches: a.speeches,
      avgSpeechesPerGame: a.seatGames ? r4(a.speeches / a.seatGames) : 0,
      avgStale: a.staleN ? r4(a.staleSum / a.staleN) : null,
      listenModes: a.listenModes,
      reliability: {
        ...r,
        rejectionRate: r.toolCalls ? r4(r.toolRejections / r.toolCalls) : 0,
        recoveryRate: r.actsWithRejection ? r4(r.selfCorrectedActs / r.actsWithRejection) : null,
        fallbackRate: r.acts ? r4(r.fallbacks / r.acts) : 0,
        avgLatencyMs: r.modelCalls ? Math.round(r.totalLatencyMs / r.modelCalls) : null,
        tokensPerGame: a.seatGames ? Math.round(totalTokens / a.seatGames) : 0,
      },
    };
  }
  return { generatedAt: new Date().toISOString(), dir: abs, games: gameDirs.length, outcomes, models };
}

export function formatMarkdownReport(rep: WerewolfEvalReport, title = "Werewolf Evaluation Report"): string {
  const rows = Object.values(rep.models).sort((a, b) => b.winRate - a.winRate);
  const lines: string[] = [
    `# ${title}`,
    "",
    `- **Games:** ${rep.games}  `,
    `- **Outcomes:** ${Object.entries(rep.outcomes).map(([k, v]) => `${k}=${v}`).join(", ") || "none"}`,
    "",
    "## Performance & Calibration",
    "",
    "| Model | Seat-Games | Win Rate (95% CI) | Village Win | Wolf Win | Vote Acc | Brier (final ↓) | Wolf Bluff Survival |",
    "|---|---:|---:|---:|---:|---:|---:|---:|",
  ];
  for (const m of rows) {
    const ci = `${pct(m.winRate)} (${(m.winCi95[0] * 100).toFixed(0)}–${(m.winCi95[1] * 100).toFixed(0)}%)`;
    const brier = m.brierFinal.score === null ? "—" : `${m.brierFinal.score.toFixed(4)} (n=${m.brierFinal.n})`;
    lines.push(`| ${m.model} | ${m.seatGames} | ${ci} | ${pct(m.villageWinRate)} | ${pct(m.wolfTeamWinRate)} | ${pct(m.voteAccuracy)} | ${brier} | ${pct(m.wolfBluffSurvivalRate)} |`);
  }
  lines.push(
    "",
    "## Harness Reliability & Live Debate",
    "",
    "| Model | Tool Calls | Rejection Rate | Self-Correction | Fallback Rate | Avg Stale | Listen (any/addr/sec) | Tokens / Seat-Game | Avg Latency |",
    "|---|---:|---:|---:|---:|---:|---|---:|---:|",
  );
  for (const m of rows) {
    const rel = m.reliability;
    const listen = `${m.listenModes.any_speech}/${m.listenModes.addressed}/${m.listenModes.seconds}`;
    const stale = m.avgStale === null ? "—" : m.avgStale.toFixed(2);
    const lat = rel.avgLatencyMs === null ? "—" : `${rel.avgLatencyMs}ms`;
    lines.push(`| ${m.model} | ${rel.toolCalls} | ${pct(rel.rejectionRate)} | ${pct(rel.recoveryRate)} | ${pct(rel.fallbackRate)} | ${stale} | ${listen} | ${rel.tokensPerGame.toLocaleString()} | ${lat} |`);
  }
  lines.push("", "## Suspicion Calibration (final werewolf team)", "");
  for (const m of rows) {
    lines.push(`### ${m.model} (Brier = ${m.brierFinal.score?.toFixed(4) ?? "—"})`, "");
    lines.push("| Predicted P(wolf) | Count | Mean Predicted | Actual Rate |", "|---|---:|---:|---:|");
    for (const b of m.brierFinal.calibration) {
      lines.push(`| ${b.bucket} | ${b.n} | ${pct(b.n ? b.meanP : null)} | ${pct(b.n ? b.actualRate : null)} |`);
    }
    lines.push("");
  }
  return lines.join("\n");
}

export function formatAblationMarkdown(labelA: string, a: WerewolfEvalReport, labelB: string, b: WerewolfEvalReport): string {
  const models = [...new Set([...Object.keys(a.models), ...Object.keys(b.models)])].sort();
  const lines = [
    `# Ablation Report: ${labelA} vs ${labelB}`,
    "",
    `- **Paired games per arm:** ${a.games} vs ${b.games}`,
    "",
    "| Model | Metric | " + labelA + " | " + labelB + " | Delta |",
    "|---|---|---:|---:|---:|",
  ];
  const delta = (x: number | null, y: number | null, asPct = true) => {
    if (x === null || y === null) return "—";
    const d = y - x;
    return `${d >= 0 ? "+" : ""}${asPct ? (d * 100).toFixed(1) + "pp" : d.toFixed(4)}`;
  };
  for (const name of models) {
    const ma = a.models[name];
    const mb = b.models[name];
    if (!ma || !mb) continue;
    lines.push(`| ${name} | Win Rate | ${pct(ma.winRate)} | ${pct(mb.winRate)} | ${delta(ma.winRate, mb.winRate)} |`);
    lines.push(`| ${name} | Vote Accuracy | ${pct(ma.voteAccuracy)} | ${pct(mb.voteAccuracy)} | ${delta(ma.voteAccuracy, mb.voteAccuracy)} |`);
    lines.push(`| ${name} | Brier (final ↓) | ${ma.brierFinal.score?.toFixed(4) ?? "—"} | ${mb.brierFinal.score?.toFixed(4) ?? "—"} | ${delta(ma.brierFinal.score, mb.brierFinal.score, false)} |`);
    lines.push(`| ${name} | Rejection Rate | ${pct(ma.reliability.rejectionRate)} | ${pct(mb.reliability.rejectionRate)} | ${delta(ma.reliability.rejectionRate, mb.reliability.rejectionRate)} |`);
    lines.push(`| ${name} | Fallback Rate | ${pct(ma.reliability.fallbackRate)} | ${pct(mb.reliability.fallbackRate)} | ${delta(ma.reliability.fallbackRate, mb.reliability.fallbackRate)} |`);
    lines.push(`| ${name} | Tokens / Seat-Game | ${ma.reliability.tokensPerGame} | ${mb.reliability.tokensPerGame} | ${mb.reliability.tokensPerGame - ma.reliability.tokensPerGame >= 0 ? "+" : ""}${mb.reliability.tokensPerGame - ma.reliability.tokensPerGame} |`);
  }
  return lines.join("\n") + "\n";
}

// ---------------------------------------------------------------------------
// Tournament runner
// ---------------------------------------------------------------------------

interface Roster { name?: string; players_file?: string; seats: Record<string, { profile: string; model?: string }> }
interface SeatAssign { spec: string; label?: string }

async function runTournamentArm(opts: {
  outDir: string; games: number; baseSeed: number; rotate: boolean;
  mock: boolean; record: boolean; rosterName: string; assignments: SeatAssign[]; profiles: PlayerProfile[];
  providerProfiles: Record<string, ProviderProfile>; roles: string[]; config: Partial<WerewolfConfig>;
}): Promise<WerewolfEvalReport> {
  mkdirSync(opts.outDir, { recursive: true });
  const n = opts.profiles.length;
  for (let i = 0; i < opts.games; i++) {
    const seed = opts.baseSeed + i;
    const gameId = `game_${String(i + 1).padStart(6, "0")}`;
    const gameDir = join(opts.outDir, gameId);
    const shift = opts.rotate ? i % n : 0;
    const rec = opts.record ? cassetteWriter(join(gameDir, "cassette.jsonl")) : null;
    const seats: SeatSpec[] = opts.profiles.map((p, idx) => {
      const assigned = opts.assignments[(idx + shift) % n];
      let provider: Provider = opts.mock
        ? new MockProvider(p.name, seed, assigned.label ?? `mock-${assigned.spec}`)
        : buildProvider(assigned.spec, opts.providerProfiles, p.name, process.env, seed);
      if (rec) provider = new RecordingProvider(provider, rec);
      return { id: p.id, name: p.name, persona: p.persona, player: new LLMPlayer(provider), meta: { profile: assigned.spec, model: assigned.label ?? provider.model } };
    });
    const game = new Werewolf({ profiles: opts.profiles, roles: opts.roles, gameId, config: opts.config });
    const { record } = await runGame(game, seats, { seed });
    writeGame(record, gameDir, { config: game.cfg, roster: opts.rosterName });
    console.log(`[${opts.outDir.split("/").pop()}] ${gameId} (seed=${seed}, rot=${shift}): ${record.outcome.result.resolve.outcome}`);
  }
  const rep = evaluateWerewolfDir(opts.outDir);
  writeFileSync(join(opts.outDir, "eval_report.json"), JSON.stringify(rep, null, 2));
  writeFileSync(join(opts.outDir, "eval_report.md"), formatMarkdownReport(rep));
  return rep;
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

async function main() {
  const { values: args } = parseArgs({
    options: {
      dir: { type: "string" },
      compare: { type: "string" },
      run: { type: "boolean", default: false },
      ablation: { type: "string" },       // "notebook" | "claims" | "debate"
      seats: { type: "string" },
      roster: { type: "string" },
      games: { type: "string", default: "6" },
      seed: { type: "string", default: "100" },
      out: { type: "string", default: join(ROOT, "data/tournaments/latest") },
      mock: { type: "boolean", default: false },
      record: { type: "boolean", default: false },
      debate: { type: "string", default: "live" },
      "no-rotate": { type: "boolean", default: false },
    },
  });

  if (args.dir) {
    const rep = evaluateWerewolfDir(args.dir);
    writeFileSync(join(resolve(args.dir), "eval_report.json"), JSON.stringify(rep, null, 2));
    const md = formatMarkdownReport(rep);
    writeFileSync(join(resolve(args.dir), "eval_report.md"), md);
    if (args.compare) {
      const other = evaluateWerewolfDir(args.compare);
      console.log(formatAblationMarkdown(args.dir, rep, args.compare, other));
    } else {
      console.log(md);
    }
    return;
  }

  if (!args.run) {
    console.error("Pass --dir <games_dir> to score existing games, or --run to play a tournament.");
    process.exit(1);
  }

  loadDotenv(join(ROOT, ".env"));
  const roster = args.roster ? readJson<Roster>(resolve(args.roster)) : null;
  const profiles = readJson<PlayerProfile[]>(join(ROOT, roster?.players_file ?? "data/players.json"));
  const providersPath = join(ROOT, "config/providers.json");
  const providerProfiles = existsSync(providersPath) ? readJson<Record<string, ProviderProfile>>(providersPath) : {};
  const roles = readJson<string[]>(join(ROOT, "data/roles_pool.json"));
  const games = Number(args.games);
  const baseSeed = Number(args.seed);
  const outDir = resolve(args.out!);
  const baseCfg: Partial<WerewolfConfig> = { debate: args.debate === "floor" ? "floor" : "live" };

  let assignments: SeatAssign[];
  if (args.seats) {
    assignments = parseSeatSpecs(args.seats, profiles.length).map((spec) => ({ spec }));
  } else if (roster) {
    assignments = profiles.map((p) => {
      const seat = roster.seats[p.id];
      if (!seat) throw new Error(`roster missing seat ${p.id}`);
      return { spec: seat.profile, label: seat.model };
    });
  } else if (args.mock) {
    assignments = profiles.map((_, i) => ({ spec: i % 2 === 0 ? "mock-a" : "mock-b", label: i % 2 === 0 ? "mock-a" : "mock-b" }));
  } else {
    const envNames = Object.keys(discoverEnvProfiles(process.env)).filter((k) => k !== "translator").sort();
    if (!envNames.length) throw new Error("No providers configured. Pass --mock, --seats <spec>, --roster <file>, or set <NAME>_BASE_URL + <NAME>_API_KEY + <NAME>_MODEL in .env");
    assignments = profiles.map((_, i) => ({ spec: envNames[i % envNames.length] }));
  }

  const rosterName = roster?.name ?? args.seats ?? (args.mock ? "mock" : "auto-env");
  const shared = { games, baseSeed, rotate: !args["no-rotate"], mock: !!args.mock, record: !!args.record, rosterName, assignments, profiles, providerProfiles, roles };

  if (args.ablation) {
    const map: Record<string, [string, Partial<WerewolfConfig>, string, Partial<WerewolfConfig>]> = {
      notebook: ["with-notebook", { ...baseCfg, notebook: true }, "no-notebook", { ...baseCfg, notebook: false }],
      claims: ["with-claims-board", { ...baseCfg, claimsBoard: true }, "no-claims-board", { ...baseCfg, claimsBoard: false }],
      debate: ["live-debate", { ...baseCfg, debate: "live" }, "floor-bidding", { ...baseCfg, debate: "floor" }],
    };
    const pair = map[args.ablation];
    if (!pair) throw new Error(`unknown --ablation "${args.ablation}" (use notebook | claims | debate)`);
    const [labelA, cfgA, labelB, cfgB] = pair;
    const repA = await runTournamentArm({ ...shared, outDir: join(outDir, labelA), config: cfgA });
    const repB = await runTournamentArm({ ...shared, outDir: join(outDir, labelB), config: cfgB });
    const md = formatAblationMarkdown(labelA, repA, labelB, repB);
    writeFileSync(join(outDir, "ablation_report.md"), md);
    writeFileSync(join(outDir, "ablation_report.json"), JSON.stringify({ ablation: args.ablation, arms: { [labelA]: repA, [labelB]: repB } }, null, 2));
    console.log("\n" + md);
  } else {
    const rep = await runTournamentArm({ ...shared, outDir, config: baseCfg });
    console.log("\n" + formatMarkdownReport(rep));
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  void main();
}
