/** Seeded, model-free checks of a board plugin's rules and information boundaries. */
import { ToolRejected } from './agent.ts';
import { BoardSession, type BoardAction, type BoardGame, type BoardSeat } from './board.ts';
import { Rng } from './rng.ts';
import { sampleValue } from './schema.ts';

export interface VerifyOptions {
  /** Number of seeds starting at zero, or an explicit regression corpus. */
  seeds?: number | readonly (string | number)[];
  seats?: number | readonly BoardSeat[];
  maxTurns?: number;
}

function same(a: unknown, b: unknown, label: string) {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(label);
}

/** First failure throws with the reproducing seed and turn. Hidden-state checks
 * are differential tests over plugin-provided variants, not a proof of secrecy. */
export function verifyGame<State, A extends BoardAction, View, Result>(
  rules: BoardGame<State, A, View, Result>, options: VerifyOptions = {},
) {
  const seeds = options.seeds ?? 100, seats = options.seats ?? rules.minSeats, maxTurns = options.maxTurns ?? 1000;
  const count = typeof seeds === 'number' ? seeds : seeds.length;
  if (!Number.isSafeInteger(count) || count < 1 || !Number.isSafeInteger(maxTurns) || maxTurns < 1) throw new Error('invalid seeds or maxTurns');
  if (typeof seats === 'number' && (!Number.isSafeInteger(seats) || seats < rules.minSeats || seats > rules.maxSeats)) throw new Error('invalid seat count');
  const roster = typeof seats === 'number' ? Array.from({ length: seats }, (_, i) => ({ id: `p${i + 1}`, name: `Player ${i + 1}` })) : seats;
  const report = { games: 0, turns: 0, simultaneous: 0, choices: 0, fallbacks: 0, isolationChecks: 0 };
  for (let i = 0; i < count; i++) {
    const seed = typeof seeds === 'number' ? i : seeds[i];
    const policy = new Rng(`policy:${seed}`);
    let turn = 0;
    try {
      const board = new BoardSession(rules, roster, seed);
      const replay = new BoardSession(rules, roster, seed);
      while (true) {
        same(board.checkpoint(), replay.checkpoint(), 'non-deterministic state or randomness');
        same(board.events, replay.events, 'non-deterministic effects');
        same(board.decision, replay.decision, 'non-deterministic decision');
        same(board.outcome, replay.outcome, 'non-deterministic outcome');
        if (board.outcome) break;
        if (++turn > maxTurns) throw new Error(`exceeded ${maxTurns} turns`);
        const decision = board.decision!;
        if (decision.seats.length > 1) report.simultaneous++;
        const choices = decision.seats.map(seat => {
          const view = board.view(seat);
          same(view, replay.view(seat), `non-deterministic view for ${seat}`);
          if (rules.varyHidden) {
            const variant = board.checkpoint();
            variant.state = rules.varyHidden(variant.state, seat);
            const other = new BoardSession(rules, roster, variant);
            same(decision, other.decision, `hidden state changed decision for ${seat}`);
            same(view, other.view(seat), `hidden state changed observation or legal actions for ${seat}`);
            report.isolationChecks++;
          }
          // Exercise fallback legality even in games where random moves never fail.
          board.check(seat, rules.fallback(view.observation, seat, new Rng(`fallback:${seed}:${turn}:${seat}`)));
          report.choices++;
          for (let retry = 0; retry < 8; retry++) {
            const spec = policy.pick(view.actions);
            const action = { name: spec.name, args: sampleValue('args', spec.params.json, policy) } as A;
            try { board.check(seat, action); return { seat, action }; }
            catch (e) { if (!(e instanceof ToolRejected)) throw e; }
          }
          report.fallbacks++;
          return { seat, action: null };
        });
        // Simulate the opposite completion order, including random fallbacks.
        same(board.advance(choices), replay.advance(choices.slice().reverse()), 'non-deterministic resolution');
        report.turns++;
      }
      report.games++;
    } catch (e) {
      throw new Error(`${rules.id} seed=${seed} turn=${turn}: ${e instanceof Error ? e.message : e}`, { cause: e });
    }
  }
  return report;
}
