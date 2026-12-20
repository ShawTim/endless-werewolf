// Run from a built checkout: node --experimental-strip-types docs/examples/tie-test.mjs
// This is a scripted edge case, not a model benchmark or a measure of overall balance.
import assert from 'node:assert/strict';
import { BoardSession } from '@endless-werewolf/core';
import { emberMarket } from '@endless-werewolf/ember-market';

const seats = ['A', 'B', 'C', 'D'].map(id => ({ id, name: id }));

// Ember Market settles ties in decision order. Change only that priority,
// keeping the advertised order in each player's view consistent with the rule.
const fixedPriority = {
  ...emberMarket,
  decision(state) {
    const active = state.seats.map(s => s.id).filter(id => state.coins[id] > 0);
    return { ...emberMarket.decision(state), seats: active };
  },
  observe(state, id) {
    return { ...emberMarket.observe(state, id), priority: this.decision(state).seats };
  },
};

function play(rules) {
  const board = new BoardSession(rules, seats, 37);
  while (board.decision) {
    board.advance(board.decision.seats.map(seat => ({
      seat, action: { name: 'offer', args: { coins: 1 } },
    })));
  }
  const { sales } = board.outcome.result;
  return seats.map(({ id }) => sales.filter(sale => sale.winner === id).length);
}

const fixed = play(fixedPriority);
const rotating = play(emberMarket);
console.log('Lots won by seat (A, B, C, D)');
console.log('Fixed priority:', fixed);
console.log('Rotating priority:', rotating);
assert.deepEqual(fixed, [6, 0, 0, 0]);
assert.deepEqual(rotating, [2, 2, 1, 1]);
