/**
 * Game-agnostic tournament & paired ablation runner.
 *
 * Works with ANY Game<R> (Werewolf, Liar's Dice, or custom user games):
 *  - Deterministic seed progression (`baseSeed + i`)
 *  - Automatic seat rotation so every model plays every seat/persona equally
 *  - Paired ablations on identical seeds and rotations
 *  - Markdown leaderboard & diff formatting
 */
import { evaluateRecords, type EvalSummary } from "./eval.ts";
import type { EventListener } from "./events.ts";
import { runGame, type Game, type GameRecord } from "./game.ts";
import type { SeatSpec } from "./table.ts";

export interface TournamentOptions<R> {
  games: number;
  baseSeed?: number;
  rotateSeats?: boolean;
  concurrency?: number;
  makeGame: (ctx: { index: number; seed: number; rotation: number }) => Game<R>;
  /** Return the base seat list; if `rotateSeats` is true, players are rotated across seats each game. */
  makeSeats: (ctx: { index: number; seed: number; rotation: number }) => SeatSpec[];
  onEvent?: EventListener;
  onGameDone?: (ctx: { index: number; seed: number; rotation: number; record: GameRecord<R> }) => void | Promise<void>;
}

export interface TournamentResult<R> {
  records: GameRecord<R>[];
  summary: EvalSummary;
  markdown: string;
}

/** Rotate `player` + `meta` across seats while keeping seat ids/names (personas) fixed. */
export function rotateSeatPlayers(seats: SeatSpec[], shift: number): SeatSpec[] {
  const n = seats.length;
  const k = ((shift % n) + n) % n;
  if (!k) return seats;
  return seats.map((s, i) => {
    const src = seats[(i + k) % n];
    return { id: s.id, name: s.name, persona: s.persona, player: src.player, meta: src.meta };
  });
}

export async function runTournament<R>(opts: TournamentOptions<R>): Promise<TournamentResult<R>> {
  const baseSeed = opts.baseSeed ?? 1;
  const rotate = opts.rotateSeats ?? true;
  const records: GameRecord<R>[] = [];
  for (let i = 0; i < opts.games; i++) {
    const seed = baseSeed + i;
    const rawSeats = opts.makeSeats({ index: i, seed, rotation: 0 });
    const rotation = rotate ? i % rawSeats.length : 0;
    const seats = rotate ? rotateSeatPlayers(rawSeats, rotation) : rawSeats;
    const game = opts.makeGame({ index: i, seed, rotation });
    const { record } = await runGame(game, seats, { seed, concurrency: opts.concurrency, onEvent: opts.onEvent });
    records.push(record);
    await opts.onGameDone?.({ index: i, seed, rotation, record });
  }
  const summary = evaluateRecords(records);
  return { records, summary, markdown: formatEvalMarkdown(summary, `${records[0]?.game ?? "Game"} Tournament`) };
}

export interface PairedAblationOptions<R> {
  games: number;
  baseSeed?: number;
  rotateSeats?: boolean;
  concurrency?: number;
  arms: [
    { label: string; makeGame: TournamentOptions<R>["makeGame"]; makeSeats: TournamentOptions<R>["makeSeats"] },
    { label: string; makeGame: TournamentOptions<R>["makeGame"]; makeSeats: TournamentOptions<R>["makeSeats"] },
  ];
  onGameDone?: (arm: string, ctx: { index: number; seed: number; rotation: number; record: GameRecord<R> }) => void | Promise<void>;
}

export async function runPairedAblation<R>(opts: PairedAblationOptions<R>) {
  const [a, b] = opts.arms;
  const resA = await runTournament({
    games: opts.games, baseSeed: opts.baseSeed, rotateSeats: opts.rotateSeats, concurrency: opts.concurrency,
    makeGame: a.makeGame, makeSeats: a.makeSeats, onGameDone: (c) => opts.onGameDone?.(a.label, c),
  });
  const resB = await runTournament({
    games: opts.games, baseSeed: opts.baseSeed, rotateSeats: opts.rotateSeats, concurrency: opts.concurrency,
    makeGame: b.makeGame, makeSeats: b.makeSeats, onGameDone: (c) => opts.onGameDone?.(b.label, c),
  });
  return {
    arms: { [a.label]: resA, [b.label]: resB },
    markdown: formatAblationDiff(a.label, resA.summary, b.label, resB.summary),
  };
}

const pct = (x: number | null) => (x === null ? "—" : `${(x * 100).toFixed(1)}%`);

export function formatEvalMarkdown(summary: EvalSummary, title = "Tournament Report"): string {
  const rows = Object.values(summary.models).sort((a, b) => b.winRate - a.winRate);
  const lines = [
    `# ${title}`,
    "",
    `- **Games:** ${summary.games}`,
    "",
    "| Model | Seat-Games | Win Rate (95% CI) | Tool Calls | Rejection Rate | Self-Correction | Fallback Rate | Tokens / Seat-Game | Avg Latency |",
    "|---|---:|---:|---:|---:|---:|---:|---:|---:|",
  ];
  for (const m of rows) {
    const ci = `${pct(m.winRate)} (${(m.winCi95[0] * 100).toFixed(0)}–${(m.winCi95[1] * 100).toFixed(0)}%)`;
    const tpg = m.games ? Math.round((m.promptTokens + m.completionTokens) / m.games).toLocaleString() : "0";
    const lat = m.avgLatencyMs === null ? "—" : `${m.avgLatencyMs}ms`;
    lines.push(`| ${m.model} | ${m.games} | ${ci} | ${m.toolCalls} | ${pct(m.rejectionRate)} | ${pct(m.recoveryRate)} | ${pct(m.fallbackRate)} | ${tpg} | ${lat} |`);
  }
  return lines.join("\n") + "\n";
}

export function formatAblationDiff(labelA: string, a: EvalSummary, labelB: string, b: EvalSummary): string {
  const names = [...new Set([...Object.keys(a.models), ...Object.keys(b.models)])].sort();
  const lines = [
    `# Paired Ablation: ${labelA} vs ${labelB}`,
    "",
    `- **Paired games per arm:** ${a.games} vs ${b.games}`,
    "",
    `| Model | Metric | ${labelA} | ${labelB} | Delta |`,
    "|---|---|---:|---:|---:|",
  ];
  const dpp = (x: number, y: number) => `${y - x >= 0 ? "+" : ""}${((y - x) * 100).toFixed(1)}pp`;
  for (const name of names) {
    const ma = a.models[name];
    const mb = b.models[name];
    if (!ma || !mb) continue;
    const tA = ma.games ? Math.round((ma.promptTokens + ma.completionTokens) / ma.games) : 0;
    const tB = mb.games ? Math.round((mb.promptTokens + mb.completionTokens) / mb.games) : 0;
    lines.push(`| ${name} | Win Rate | ${pct(ma.winRate)} | ${pct(mb.winRate)} | ${dpp(ma.winRate, mb.winRate)} |`);
    lines.push(`| ${name} | Rejection Rate | ${pct(ma.rejectionRate)} | ${pct(mb.rejectionRate)} | ${dpp(ma.rejectionRate, mb.rejectionRate)} |`);
    lines.push(`| ${name} | Fallback Rate | ${pct(ma.fallbackRate)} | ${pct(mb.fallbackRate)} | ${dpp(ma.fallbackRate, mb.fallbackRate)} |`);
    lines.push(`| ${name} | Tokens / Seat-Game | ${tA} | ${tB} | ${tB - tA >= 0 ? "+" : ""}${tB - tA} |`);
  }
  return lines.join("\n") + "\n";
}
