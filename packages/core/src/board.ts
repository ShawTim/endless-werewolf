/** Turn-based games. Rules never receive players, the table, or the event log. */
import { ToolRejected, type Tool } from './agent.ts';
import type { SeatId } from './events.ts';
import type { Game, GameRecord, Outcome } from './game.ts';
import { Rng } from './rng.ts';
import { validate, type S } from './schema.ts';
import type { SeatSpec, Table } from './table.ts';

export type BoardSeat = Pick<SeatSpec, 'id' | 'name'>;
export type BoardAction = { name: string; args: Record<string, unknown> };
/** Distribute over a move union so each name is paired with its own schema. */
export type LegalAction<A extends BoardAction> = A extends BoardAction ? {
  name: A['name']; params: S<A['args']>; description: string; ack?: string;
} : never;
export interface Decision { name: string; seats: readonly SeatId[]; maxSteps?: number }
export interface Move<A> { seat: SeatId; action: A }
export interface BoardView<A extends BoardAction, View> {
  observation: View; actions: readonly LegalAction<A>[]; prompt: string;
}
export type BoardEvent =
  | { kind: 'phase'; name: string; text?: string }
  | { kind: 'private'; seat: SeatId; text: string; pin?: string }
  | { kind: 'speech'; seat: SeatId; text: string }
  | { kind: 'public'; text: string; data?: Record<string, unknown> }
  | { kind: 'record'; data: Record<string, unknown> };
export interface Transition<State> { state: State; events?: BoardEvent[] }

/** States, observations, actions and events are plain JSON data. All hooks are
 * pure except for consuming the supplied RNG in setup, fallback and apply. */
export interface BoardGame<State, A extends BoardAction, View, Result> {
  id: string; title: string; minSeats: number; maxSeats: number; version: string;
  setup(seats: readonly BoardSeat[], rng: Rng): Transition<State>;
  systemPrompt(seat: BoardSeat, seats: readonly BoardSeat[]): string;
  /** One seat = sequential. Multiple seats = sealed, simultaneous, in this order. */
  decision(state: State): Decision;
  observe(state: State, seat: SeatId): View;
  prompt(view: View, seat: SeatId): string;
  legalActions(view: View, seat: SeatId): readonly LegalAction<A>[];
  /** Optional semantic checks beyond the schema. Only seat-visible input. */
  reject?(view: View, action: A, seat: SeatId): string | undefined;
  fallback(view: View, seat: SeatId, rng: Rng): A;
  apply(state: State, moves: readonly Move<A>[], rng: Rng): Transition<State>;
  /** null means play continues; a terminal state cannot have another decision. */
  outcome(state: State): Outcome<Result> | null;
  invariants?: Record<string, (state: State, previous?: State) => boolean>;
  /** Test hook: vary only facts that this seat must not be able to distinguish. */
  varyHidden?(state: State, seat: SeatId): State;
}

export interface BoardCheckpoint<State> {
  game: string; version: string; seats: readonly BoardSeat[]; turns: number; state: State; rng: number[];
}

// Clone once at the boundary. Frozen snapshots prevent a handler or failed rule
// from changing the authoritative board via an alias (including nested arrays).
function snapshot<T>(value: T): T {
  const path = new Set<object>();
  function freeze(node: unknown): void {
    if (typeof node === 'bigint' || (typeof node === 'number' && !Number.isFinite(node))) throw new Error('non-JSON board value');
    if (!node || typeof node !== 'object') return;
    if (path.has(node)) throw new Error('cyclic board data');
    if (Object.isFrozen(node)) return;
    if (!Array.isArray(node) && Object.getPrototypeOf(node) !== Object.prototype) throw new Error('board data must be plain objects and arrays');
    path.add(node);
    Object.freeze(node);
    for (const child of Object.values(node)) freeze(child);
    path.delete(node);
  }
  const copy = structuredClone(value);
  freeze(copy);
  return copy;
}

/** A host-side rules engine, independently usable without prompts or LLM calls. */
export class BoardSession<State, A extends BoardAction, View, Result> {
  readonly rules: BoardGame<State, A, View, Result>;
  readonly seats: readonly BoardSeat[];
  private readonly rng = new Rng(0);
  private current!: State;
  private count = 0;
  private pending: Decision | null = null;
  private end: Outcome<Result> | null = null;
  private emitted: readonly BoardEvent[] = [];
  private views = new Map<SeatId, BoardView<A, View>>();

  constructor(rules: BoardGame<State, A, View, Result>, seats: readonly BoardSeat[], start: number | string | Rng | BoardCheckpoint<State>) {
    this.rules = rules;
    this.seats = snapshot(seats.map(({ id, name }) => ({ id, name })));
    if (seats.length < rules.minSeats || seats.length > rules.maxSeats || new Set(seats.map(s => s.id)).size !== seats.length
      || seats.some(s => !s.id || s.id === 'gm')) throw new Error(`${rules.id}: invalid seats (gm is reserved)`);
    if (typeof start === 'object' && 'turns' in start) {
      if (start.game !== rules.id || start.version !== rules.version || JSON.stringify(start.seats) !== JSON.stringify(this.seats)
        || !Number.isSafeInteger(start.turns) || start.turns < 0) throw new Error('incompatible board checkpoint');
      this.rng.restore(start.rng);
      this.count = start.turns;
      this.commit({ state: start.state }, this.rng);
    } else {
      const rng = new Rng(0);
      rng.restore((typeof start === 'object' ? start : new Rng(start)).snapshot());
      this.commit(rules.setup(this.seats, rng), rng);
    }
  }

  get state() { return this.current; }
  get turns() { return this.count; }
  get rngState() { return this.rng.snapshot(); }
  get decision() { return this.pending; }
  get outcome() { return this.end; }
  /** Only effects from the most recent successful transition. Empty on resume. */
  get events() { return this.emitted; }

  checkpoint(): BoardCheckpoint<State> {
    return structuredClone({ game: this.rules.id, version: this.rules.version, seats: this.seats,
      turns: this.count, state: this.state, rng: this.rng.snapshot() });
  }

  private commit(next: Transition<State>, rng: Rng): void {
    const { state, events = [] } = snapshot(next);
    for (const [name, check] of Object.entries(this.rules.invariants ?? {})) {
      if (!check(state, this.current)) throw new Error(`${this.rules.id}: invariant failed: ${name}`);
    }
    const known = (id: SeatId) => this.seats.some(s => s.id === id);
    const unique = (ids: readonly SeatId[]) => ids.every(known) && new Set(ids).size === ids.length;
    for (const e of events) {
      if ('seat' in e && !known(e.seat)) throw new Error(`unknown effect seat: ${e.seat}`);
    }
    const end = snapshot(this.rules.outcome(state));
    if (end && !unique(end.winners)) throw new Error('invalid winners');
    const decision = end ? null : snapshot(this.rules.decision(state));
    if (!end && (!decision?.name || !decision.seats.length || !unique(decision.seats)
      || (decision.maxSteps !== undefined && (!Number.isSafeInteger(decision.maxSteps) || decision.maxSteps < 1)))) {
      throw new Error('invalid decision');
    }
    // Materialize the entire next decision before publishing anything. Reuse
    // exactly the same frozen projection for tool checks and final validation.
    const views = new Map<SeatId, BoardView<A, View>>();
    for (const seat of decision?.seats ?? []) views.set(seat, this.project(state, seat, true));
    this.views = views;
    this.current = state;
    this.pending = decision;
    this.end = end;
    this.emitted = events;
    this.rng.restore(rng.snapshot());
  }

  view(seat: SeatId): BoardView<A, View> {
    if (!this.seats.some(s => s.id === seat)) throw new Error(`unknown seat: ${seat}`);
    return this.views.get(seat) ?? this.project(this.state, seat, false);
  }

  private project(state: State, seat: SeatId, active: boolean): BoardView<A, View> {
    const observation = snapshot(this.rules.observe(state, seat));
    const actions = active ? snapshot(this.rules.legalActions(observation, seat)) : [];
    if (active && (!actions.length || actions.some(a => !a.name) || new Set(actions.map(a => a.name)).size !== actions.length)) {
      throw new Error(`missing or duplicate actions for ${seat}`);
    }
    return Object.freeze({ observation, actions: Object.freeze(actions), prompt: active ? this.rules.prompt(observation, seat) : '' });
  }

  check(seat: SeatId, action: A): void {
    const { observation, actions } = this.view(seat);
    const spec = actions.find(a => a.name === action.name);
    if (!spec) throw new ToolRejected(`action unavailable for ${seat}: ${action.name}`);
    const errors = validate(action.args, spec.params.json);
    if (errors.length) throw new ToolRejected(errors.join('; '));
    const reason = this.rules.reject?.(observation, action, seat);
    if (reason) throw new ToolRejected(reason);
  }

  /** null requests the rule's fallback. No partial moves, reveals or RNG advances
   * are committed on a missing/invalid choice or a failed state invariant. */
  advance(choices: readonly Move<A | null>[]): readonly Move<A>[] {
    if (!this.pending) throw new Error('game already finished');
    const { seats } = this.pending;
    const bySeat = new Map(choices.map(m => [m.seat, m.action]));
    if (choices.length !== seats.length || !seats.every(s => bySeat.has(s))) throw new Error('expected exactly one decision per active seat');
    const rng = new Rng(0);
    rng.restore(this.rng.snapshot());
    const moves = seats.map(seat => {
      const choice = bySeat.get(seat);
      if (choice === undefined) throw new ToolRejected('missing action');
      const action = snapshot(choice === null ? this.rules.fallback(this.view(seat).observation, seat, rng) : choice);
      this.check(seat, action);
      return { seat, action };
    });
    const locked = snapshot(moves);
    this.commit(this.rules.apply(this.state, locked, rng), rng);
    this.count++;
    return locked;
  }
}

/** Rebuild a rules-only branch from a trusted GM record. Successful moves are
 * revalidated; fallbacks must be regenerated to consume the exact RNG stream. */
export function replayBoard<State, A extends BoardAction, View, Result>(
  rules: BoardGame<State, A, View, Result>, record: GameRecord<Result>, throughTurn?: number,
): BoardSession<State, A, View, Result> {
  const steps = record.events.filter(e => e.kind === 'game' && e.visibility === 'gm' && e.data?.type === 'board_decision');
  const stop = throughTurn ?? steps.length;
  if (record.game !== rules.id || !Number.isSafeInteger(stop) || stop < 0 || stop > steps.length) throw new Error('invalid board replay');
  const board = new BoardSession(rules, record.seats, record.seed);
  for (let i = 0; i < stop; i++) {
    const data = steps[i].data!;
    if (data.version !== rules.version || data.turn !== i + 1 || board.decision?.name !== data.name
      || !Array.isArray(data.moves) || !Array.isArray(data.fallbacks)) throw new Error(`incompatible board turn ${i + 1}`);
    const fallbacks = new Set(data.fallbacks);
    const moves = board.advance(data.moves.map((m: Move<A>) => ({ seat: m.seat, action: fallbacks.has(m.seat) ? null : m.action })));
    if (JSON.stringify(moves) !== JSON.stringify(data.moves)) throw new Error(`board move drift at turn ${i + 1}`);
  }
  if (throughTurn === undefined && JSON.stringify(board.outcome) !== JSON.stringify(record.outcome)) throw new Error('board outcome drift');
  return board;
}

function publish(table: Table, events: readonly BoardEvent[]) {
  for (const e of events) {
    switch (e.kind) {
      case 'phase': table.phase(e.name, e.text); break;
      case 'private': e.pin ? table.tellPinned(e.seat, e.pin, e.text) : table.tell(e.seat, e.text); break;
      case 'speech': table.say(e.seat, e.text); break;
      case 'public': table.broadcast(e.text, e.data); break;
      case 'record': table.record(e.data); break;
    }
  }
}

/** Bridge to runGame, all existing player types, recording and tournaments. */
export class BoardAdapter<State, A extends BoardAction, View, Result> implements Game<Result> {
  readonly rules: BoardGame<State, A, View, Result>;
  readonly maxTurns: number;
  private readonly sessions = new WeakMap<Table, BoardSession<State, A, View, Result>>();
  get id() { return this.rules.id; }
  get title() { return this.rules.title; }
  get minSeats() { return this.rules.minSeats; }
  get maxSeats() { return this.rules.maxSeats; }

  constructor(rules: BoardGame<State, A, View, Result>, maxTurns = 1000) {
    if (!Number.isSafeInteger(maxTurns) || maxTurns < 1) throw new Error('invalid maxTurns');
    this.rules = rules;
    this.maxTurns = maxTurns;
  }

  setup(table: Table): void {
    const board = new BoardSession(this.rules, table.seats, table.rng);
    this.sessions.set(table, board);
    table.rng.restore(board.rngState);
    publish(table, board.events);
  }

  protected sessionFor(table: Table) {
    const board = this.sessions.get(table);
    if (!board) throw new Error('board not initialized');
    return board;
  }

  systemPrompt(seat: SeatSpec, table: Table): string {
    return this.rules.systemPrompt({ id: seat.id, name: seat.name }, this.sessionFor(table).seats);
  }

  async play(table: Table): Promise<Outcome<Result>> {
    const board = this.sessionFor(table);
    while (board.decision) {
      if (board.turns >= this.maxTurns) throw new Error(`${this.id}: exceeded ${this.maxTurns} turns`);
      const { name, seats, maxSteps } = board.decision;
      const results = await table.askAll(seats, seat => {
        const { actions, prompt } = board.view(seat);
        const tools: Tool[] = actions.map(spec => ({
          name: spec.name, description: spec.description, params: spec.params, terminal: true,
          handler: args => {
            board.check(seat, { name: spec.name, args } as A);
            return { ack: spec.ack ?? 'locked' };
          },
        }));
        return { name, prompt, tools, maxSteps, fallback: () => null };
      });
      const choices = results.map((r, i) => ({ seat: seats[i], action: r.fallback ? null : { name: r.tool, args: r.args } as A }));
      const moves = board.advance(choices);
      table.rng.restore(board.rngState);
      table.record({ type: 'board_decision', version: this.rules.version, turn: board.turns, name, moves,
        fallbacks: choices.filter(c => !c.action).map(c => c.seat) });
      publish(table, board.events);
    }
    return board.outcome!;
  }
}
