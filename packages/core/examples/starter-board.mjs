// Copy this file as a starting point. No API keys or network access required.
import { BoardAdapter, ScriptedPlayer, randomPolicy, replayBoard, runGame, t, verifyGame } from '@endless-werewolf/core';

const split = {
  id: 'split', version: '1', title: 'Split or take', minSeats: 2, maxSeats: 2,
  setup: seats => ({ state: { ids: seats.map(s => s.id), payout: null } }),
  systemPrompt: seat => `You are ${seat.name}. Both split: 3 each. One taker: 6 to the taker. Both take: 0 each.`,
  decision: state => ({ name: 'choose', seats: state.ids }),
  observe: (_, seat) => ({ seat }),
  prompt: view => `${view.seat}, secretly choose split or take.`,
  legalActions: () => ['split', 'take'].map(name => ({ name, description: name, params: t.empty() })),
  fallback: () => ({ name: 'split', args: {} }),
  apply(state, moves) {
    const takers = moves.filter(m => m.action.name === 'take');
    const payout = Object.fromEntries(state.ids.map(id => [id, !takers.length ? 3 : takers.length === 1 && takers[0].seat === id ? 6 : 0]));
    return { state: { ...state, payout }, events: [{ kind: 'public', text: `Payout: ${JSON.stringify(payout)}` }] };
  },
  outcome({ ids, payout }) {
    if (!payout) return null;
    return { winners: ids.filter(id => payout[id] > 0), summary: 'Settled', result: payout };
  },
  invariants: { 'no extra coins': s => !s.payout || Object.values(s.payout).reduce((a, b) => a + b, 0) <= 6 },
};

verifyGame(split, { seeds: 20, maxTurns: 1 });
const seats = ['Ada', 'Ben'].map(id => ({ id, name: id, player: new ScriptedPlayer(randomPolicy) }));
const { record } = await runGame(new BoardAdapter(split), seats, { seed: 42 });
console.log('Original:', replayBoard(split, record).outcome.result);
const branch = replayBoard(split, record, 0);
branch.advance(seats.map(({ id }) => ({ seat: id, action: { name: 'split', args: {} } })));
console.log('Both split:', branch.outcome.result);
