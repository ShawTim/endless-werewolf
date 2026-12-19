/** Offline curated fixtures. Construct a public projection, never copy the private GM record. */
import { writeFileSync } from 'node:fs';
import { BoardAdapter, LLMPlayer, MockProvider, runGame } from '@endless-werewolf/core';
import { emberMarket } from '../games/ember-market/src/index.ts';
import { LiarsDice } from '../games/liars-dice/src/index.ts';

const names = ['North', 'East', 'South', 'West'];
const demos = [];
for (const game of ['liars-dice', 'ember-market']) {
  for (const seed of [37, 41, 56]) {
    const seats = names.map((name, i) => ({
      id: `p${i + 1}`,
      name,
      player: new LLMPlayer(new MockProvider(name, seed)),
    }));
    const { record } =
      game === 'ember-market'
        ? await runGame(new BoardAdapter(emberMarket), seats, { seed })
        : await runGame(new LiarsDice({ dicePerPlayer: 2 }), seats, { seed });
    const frames = [];
    for (const e of record.events) {
      if (e.visibility !== 'public' || e.kind !== 'info') continue;
      const d = e.data;
      if (d?.type === 'sale')
        frames.push({ type: 'sale', price: d.price, relic: d.relic, value: d.value, actor: d.winner });
      if (d?.type === 'bid') frames.push({ type: 'bid', actor: d.by, quantity: d.quantity, face: d.face });
      if (d?.type === 'reveal') frames.push({ type: 'reveal', dice: d.dice, count: d.count, loser: d.loser });
    }
    frames.push({ type: 'outcome', winners: record.outcome.winners });
    demos.push({ game, game_id: `${game}_${seed}`, seed, names, demo: true, frames });
  }
}
writeFileSync(new URL('../docs/demo-boards.json', import.meta.url), JSON.stringify(demos) + '\n');
