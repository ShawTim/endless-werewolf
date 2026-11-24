/**
 * The event log: the single source of truth for a game.
 *
 * Every event carries a `visibility`:
 *   "public"      everyone at the table may know it
 *   "gm"          only the moderator / spectators (hidden state, bids, deals)
 *   SeatId[]      only these seats
 *
 * Only `info` events are ever delivered to agents (through their inbox), so
 * what an agent can know is exactly: its system prompt + the info events it
 * may see + results of its own tool calls. Spectator views and leak tests are
 * derived from the same log.
 */

export type SeatId = string;
export type Visibility = "public" | "gm" | readonly SeatId[];

export type EventKind =
  | "phase"          // phase change (public)
  | "info"           // tell / broadcast: delivered to agents
  | "game"           // moderator records: deal, floor bids, resolution...
  | "act_start" | "llm_call" | "tool_call" | "act_end" | "fallback" | "provider_error" | "context_compacted"
  | "outcome";

export interface GameEvent {
  seq: number;
  t: number;                 // ms since game start
  phase: string;
  kind: EventKind;
  visibility: Visibility;
  actor?: SeatId;
  text?: string;
  data?: Record<string, unknown>;
}

export function canSee(visibility: Visibility, seat: SeatId | "gm"): boolean {
  if (seat === "gm") return true;
  if (visibility === "public") return true;
  if (visibility === "gm") return false;
  return visibility.includes(seat);
}

export class EventLog {
  readonly events: GameEvent[] = [];
  phase = "setup";
  private readonly started = Date.now();
  private clock: () => number;

  constructor(clock?: () => number) {
    this.clock = clock ?? (() => Date.now() - this.started);
  }

  now(): number {
    return this.clock();
  }

  /** Swap the time source (e.g. a virtual clock during a live discussion). Returns the previous one. */
  setClock(clock: () => number): () => number {
    const prev = this.clock;
    this.clock = clock;
    return prev;
  }

  append(e: Omit<GameEvent, "seq" | "t" | "phase"> & { phase?: string }): GameEvent {
    const event: GameEvent = { seq: this.events.length, t: this.clock(), phase: e.phase ?? this.phase, ...e } as GameEvent;
    for (const k of Object.keys(event) as (keyof GameEvent)[]) if (event[k] === undefined) delete event[k];
    this.events.push(event);
    return event;
  }

  /** Events a given seat (or the gm / a spectator) may see. */
  viewFor(seat: SeatId | "gm"): GameEvent[] {
    return this.events.filter((e) => canSee(e.visibility, seat));
  }

  toJSONL(): string {
    return this.events.map((e) => JSON.stringify(e)).join("\n") + "\n";
  }
}
