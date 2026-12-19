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

/** Minimal public viewer contract. Never spread an event: raw data, timestamps
 * and sequence gaps may expose moderator activity. Treat all text as text. */
export type SpectatorEvent =
  | { type: 'phase' | 'announcement' | 'outcome'; text: string }
  | { type: 'speech'; actor: SeatId; text: string };

export function spectatorEvent(e: GameEvent): SpectatorEvent | null {
  if (e.visibility !== 'public' || typeof e.text !== 'string') return null;
  if (e.kind === 'phase' || e.kind === 'outcome') return { type: e.kind, text: e.text };
  if (e.kind !== 'info') return null;
  if (e.data?.fromPlayer && typeof e.actor === 'string') return { type: 'speech', actor: e.actor, text: e.text };
  return { type: 'announcement', text: e.text };
}

export type EventListener = (event: GameEvent) => void;

export class EventLog {
  readonly events: GameEvent[] = [];
  phase = "setup";
  private readonly started = Date.now();
  private clock: () => number;
  private readonly listeners = new Set<EventListener>();

  constructor(clock?: () => number, onEvent?: EventListener) {
    this.clock = clock ?? (() => Date.now() - this.started);
    if (onEvent) this.listeners.add(onEvent);
  }

  subscribe(fn: EventListener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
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
    for (const fn of this.listeners) fn(event);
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

/** Human-readable one-line formatter for live terminal feeds and the Seat Inspector. */
export function formatEvent(e: GameEvent, seatNames: Record<string, string> = {}): string | null {
  const sec = `${(e.t / 1000).toFixed(1)}s`.padStart(6);
  const who = e.actor ? (seatNames[e.actor] ?? `seat:${e.actor}`) : "";
  const vis = e.visibility === "public" ? "PUB" : e.visibility === "gm" ? "GM " : `S:${e.visibility.join(",")}`;
  if (e.kind === "phase") return `\n=== [${sec}] PHASE: ${e.text ?? e.phase} ===`;
  if (e.kind === "outcome") return `\n*** [${sec}] OUTCOME: ${e.text ?? ""} ***`;
  if (e.kind === "info") {
    if (e.data?.fromPlayer && who) {
      const to = e.data.to ? ` → ${e.data.to}` : "";
      const tag = e.data.tag ? ` (${e.data.tag})` : "";
      const stale = typeof e.data.stale === "number" ? ` [stale=${e.data.stale}]` : "";
      return `[${sec}] [${vis}] 🎙 ${who}${to}${tag}${stale}: ${e.text ?? ""}`;
    }
    return `[${sec}] [${vis}] ${e.text ?? ""}`;
  }
  if (e.kind === "game" && e.data?.type === "live_wake") {
    const cause = e.data.eventSeq === undefined ? "" : ` from event #${e.data.eventSeq}`;
    return `[${sec}] [${vis}] ${who} woke: ${e.data.reason}${cause}`;
  }
  if (e.kind === "game" && e.data?.type === "draft_decision") return `[${sec}] [${vis}] ${who} draft: ${e.data.decision}`;
  if (e.kind === "tool_call") {
    const tool = String(e.data?.tool ?? "");
    const ok = e.data?.ok === false ? "✗ REJECTED" : "✓";
    const detail = e.data?.ok === false
      ? ` (${e.data?.result})`
      : tool === "listen" ? ` (until=${(e.data?.args as any)?.until ?? "?"})`
      : tool === "notebook_write" ? ` (${String((e.data?.args as any)?.note ?? "").slice(0, 80)})`
      : "";
    if (tool === "speak" && e.data?.ok !== false) return null; // avoid duplicating the aired speech line
    return `[${sec}] [${vis}] 🔧 ${who} ${tool} ${ok}${detail}`;
  }
  if (e.kind === "fallback" || e.kind === "provider_error") {
    return `[${sec}] [${vis}] ⚠ ${who} ${e.kind}: ${e.data?.reason ?? e.data?.error ?? ""}`;
  }
  return null;
}
