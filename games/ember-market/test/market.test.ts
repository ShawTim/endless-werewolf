import assert from 'node:assert/strict';
import { it } from 'node:test';
import {
  BoardAdapter, BoardSession, LLMPlayer, MockProvider, RecordingProvider, ReplayProvider, ScriptedPlayer,
  ToolRejected, findLeaks, runGame, verifyGame, type CassetteEntry, type Move, type SeatSpec,
} from '@endless-werewolf/core';
import { emberMarket, type MarketAction } from '../src/index.ts';

const pair = [{ id: 'a', name: 'Ada' }, { id: 'b', name: 'Ben' }];
const offer = (seat: string, coins: number): Move<MarketAction> => ({ seat, action: { name: 'offer', args: { coins } } });

it('settles ties by rotating priority, charges only the winner, and skips insolvent seats', () => {
  const b = new BoardSession(emberMarket, pair, 1);
  b.advance([offer('b', 2), offer('a', 2)]);
  assert.deepEqual(b.state.coins, { a: 10, b: 12 });
  assert.deepEqual(b.decision!.seats, ['b', 'a']);
  b.advance([offer('a', 3), offer('b', 3)]);
  assert.deepEqual(b.state.coins, { a: 10, b: 9 });
  assert.throws(() => b.advance([offer('a', 1), offer('b', 10)]), ToolRejected);
  b.advance([offer('b', 1), offer('a', 10)]);
  assert.deepEqual(b.decision!.seats, ['b']);
  assert.deepEqual(b.view('a').actions, []);
  assert.throws(() => b.check('a', offer('a', 0).action), ToolRejected);
  b.advance([offer('b', 9)]);
  assert.ok(b.outcome);
  assert.equal(b.turns, 4);
  for (const { id } of pair) {
    const points = b.state.sales.filter(s => s.winner === id).reduce((n, l) => n + l.value + (l.relic === b.state.commissions[id] ? 3 : 0), 0);
    assert.equal(b.outcome.result.scores[id], points);
  }
});

it('all-pass games have unsold lots and shared victory', () => {
  const b = new BoardSession(emberMarket, pair, 2);
  for (let i = 0; i < 6; i++) b.advance(pair.map(p => ({ seat: p.id, action: null })));
  assert.deepEqual(b.outcome!.winners, ['a', 'b']);
  assert.deepEqual(b.outcome!.result.scores, { a: 4, b: 4 });
  assert.ok(b.outcome!.result.sales.every(s => !s.price && !s.winner));
});

it('seals losing bids at concurrency 1 and 2 and never includes them in player views', async () => {
  const play = async (concurrency: number) => {
    const seats: SeatSpec[] = pair.map(s => ({ ...s, player: new ScriptedPlayer(({ observation }) => ({ tool: 'offer', args: {
      coins: observation.includes('Round 1/6') ? (s.id === 'a' ? 7 : 11) : 0,
    } })) }));
    const { table, record } = await runGame(new BoardAdapter(emberMarket), seats, { seed: 37, concurrency });
    const first = record.events.find(e => e.data?.type === 'sale')!;
    assert.equal(first.data!.price, 11);
    assert.equal(record.events.slice(0, first.seq).filter(e => e.kind === 'act_end').length, 2);
    assert.ok(record.events.some(e => e.data?.type === 'board_decision' && e.visibility === 'gm'));
    assert.doesNotMatch(JSON.stringify(table.log.viewFor('b')), /"coins":7|board_decision/);
    assert.doesNotMatch(JSON.stringify(record.events.filter(e => e.visibility === 'public')), /commission|"coins":7/);
    return record.outcome;
  };
  assert.deepEqual(await play(1), await play(2));
});

it('passes seat leak checks, strict provider replay and rule simulation without a model', async () => {
  const tape: CassetteEntry[] = [];
  const players = (replay: boolean) => pair.map(s => ({ ...s, player: new LLMPlayer(replay
    ? new ReplayProvider(s.id, tape) : new RecordingProvider(new MockProvider(s.id, 7), e => tape.push(e))) }));
  const a = await runGame(new BoardAdapter(emberMarket), players(false), { seed: 9 });
  const b = await runGame(new BoardAdapter(emberMarket), players(true), { seed: 9, concurrency: 1 });
  assert.deepEqual(a.record.outcome, b.record.outcome);
  assert.deepEqual(await findLeaks(new BoardAdapter(emberMarket), players(false)), { leaks: [], undelivered: [] });
  for (const seats of [2, 4, 6]) {
    const stats = verifyGame(emberMarket, { seats, seeds: 10, maxTurns: 6 });
    assert.equal(stats.games, 10);
    assert.ok(stats.simultaneous >= stats.games);
    assert.equal(stats.choices, stats.isolationChecks);
  }
});
