/** Game plugin interface and the runner. */
import type { EventListener, GameEvent, SeatId } from "./events.ts";
import type { PlayerStats } from "./agent.ts";
import { TABLE_PROTOCOL, Table, personaPrompt, type SeatSpec } from "./table.ts";

export interface Outcome<R = unknown> {
  winners: SeatId[];
  summary: string;
  result: R;
}

export interface Game<R = unknown> {
  readonly id: string;
  readonly title: string;
  readonly minSeats: number;
  readonly maxSeats: number;
  /** Deal / initialise hidden state. Use table.tell for private info, table.rng for randomness. */
  setup(table: Table): void | Promise<void>;
  /** The standing instructions for a seat (persona, rules, how to act). */
  systemPrompt(seat: SeatSpec, table: Table): string;
  /** Run the game to the end. */
  play(table: Table): Promise<Outcome<R>>;
}

export interface GameRecord<R = unknown> {
  game: string;
  seed: number | string;
  startedAt: string;
  finishedAt: string;
  outcome: Outcome<R>;
  events: GameEvent[];
  seats: { id: SeatId; name: string; kind: string; model: string; displayName?: string; meta?: Record<string, unknown>; stats: PlayerStats }[];
}

export interface RunOptions {
  seed: number | string;
  concurrency?: number;
  clock?: () => number;
  /** Called synchronously whenever any event is appended (live CLI output, dashboards, custom telemetry). */
  onEvent?: EventListener;
}

export async function runGame<R>(game: Game<R>, seats: SeatSpec[], opts: RunOptions): Promise<{ record: GameRecord<R>; table: Table }> {
  if (seats.length < game.minSeats || seats.length > game.maxSeats) {
    throw new Error(`${game.id} needs ${game.minSeats}-${game.maxSeats} seats, got ${seats.length}`);
  }
  const startedAt = new Date().toISOString();
  const table = new Table({ seats, seed: opts.seed, concurrency: opts.concurrency, clock: opts.clock, onEvent: opts.onEvent });
  table.record({ type: "game_start", game: game.id, seed: opts.seed, seats: seats.map((s) => ({ id: s.id, name: s.name, model: s.player.model })) });
  await game.setup(table);
  for (const s of seats) s.player.init({
    seat: s.id, name: s.name, systemPrompt: game.systemPrompt(s, table) + personaPrompt(s.persona) + TABLE_PROTOCOL, trace: table.traceFor(s.id),
    recentNotes: (limit) => table.workspace(s.id).recentNotes(limit),
  });
  const outcome = await game.play(table);
  table.log.phase = "done";
  table.log.append({ kind: "outcome", visibility: "public", text: outcome.summary, data: { winners: outcome.winners } });
  return {
    table,
    record: {
      game: game.id, seed: opts.seed, startedAt, finishedAt: new Date().toISOString(), outcome,
      events: table.log.events,
      seats: seats.map((s) => ({ id: s.id, name: s.name, kind: s.player.kind, model: s.player.model, displayName: s.player.displayName, meta: s.meta, stats: { ...s.player.stats } })),
    },
  };
}
