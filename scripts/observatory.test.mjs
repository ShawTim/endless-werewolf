import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { benchmark, project, readSpectator } from '../docs/observation.js';
import { classicSteps, publicRecord } from '../docs/classic-replay.js';
import { loadClassic } from '../docs/classic-stage.js';
import { ballotRoutes } from '../docs/council-cues.js';

const read = async (file) => JSON.parse(await readFile(new URL('../docs/' + file, import.meta.url), 'utf8'));

test('benchmarks count each seat once, use prompt + completion, and exclude mock, missing and non-comparable records', () => {
  const seat = {
    name: 'A',
    kind: 'llm',
    provider_model: 'real',
    display_name: 'Alpha',
    usage: { promptTokens: 100, completionTokens: 10, cachedTokens: 50, calls: 3 },
  };
  const game = { game_id: 'onenight_1', winners: ['A'], seats: [seat, { ...seat, name: 'B' }] };
  const [result] = benchmark([
    game,
    { ...game, game: 'trpg' },
    { ...game, demo: true },
    { ...game, seats: [{ ...seat, provider_model: 'mock-test' }] },
    { ...game, seats: null },
  ]);
  assert.deepEqual(result, {
    name: 'Alpha',
    n: 2,
    wins: 1,
    rate: 0.5,
    tokens: 220,
    measured: 2,
    calls: 6,
    games: new Set(['onenight_1']),
  });
});

test('local player only accepts public spectator frames, never raw GM or seat events', async () => {
  for (const input of [
    '',
    '{}',
    '{"kind":"info","visibility":["a"],"text":"private"}',
    '{"type":"speech","actor":"A","text":"hi","data":{"private":true}}',
    '{"type":"speech","text":"hi"}',
  ]) {
    assert.throws(() => readSpectator(input));
  }
  const g = readSpectator('{"type":"speech","actor":"A","text":"<script>"}\n{"type":"outcome","text":"done"}\n');
  const { players, steps } = await project(g, true);
  assert.deepEqual(players, [{ name: 'A', label: 'A' }]);
  assert.equal(steps[0].text, '<script>');
  assert.equal(steps.length, 2);
});

test('curated demos include only public effects and never expose commissions, sealed offers or traces', async () => {
  const demos = await read('demo-boards.json');
  const allowed = {
    bid: ['actor', 'quantity', 'face'],
    reveal: ['dice', 'count', 'loser'],
    sale: ['actor', 'price', 'relic', 'value'],
    outcome: ['winners'],
  };
  assert.deepEqual(new Set(demos.map((d) => d.game)), new Set(['liars-dice', 'ember-market']));
  for (const demo of demos) {
    assert.equal(demo.demo, true);
    assert.deepEqual(Object.keys(demo).sort(), ['demo', 'frames', 'game', 'game_id', 'names', 'seed']);
    for (const frame of demo.frames)
      assert.deepEqual(Object.keys(frame).sort(), ['type', ...allowed[frame.type]].sort());
    assert.equal(demo.frames.at(-1).type, 'outcome');
    for (const zh of [true, false]) {
      const { steps } = await project(demo, zh);
      assert.equal(steps.length, demo.frames.length);
      assert.ok(steps.every((s) => s.title && s.text));
      if (demo.game === 'ember-market') {
        let remaining = demo.names.length * 12;
        for (const [i, event] of demo.frames.slice(0, -1).entries()) {
          remaining -= event.price;
          assert.equal(
            Object.values(steps[i].money).reduce((a, b) => a + b),
            remaining,
          );
        }
      }
    }
  }
});

test('Classic 3D loader accepts only listed public games and never falls back to private traces', async () => {
  const calls = [];
  const index = await read('data/index.json');
  const game = index.games.find((g) => g.game === 'classic-werewolf');
  const reader = (path) => {
    calls.push(path);
    return read(path);
  };
  const params = new URLSearchParams({ game: game.game_id });
  const data = await loadClassic(params, reader);
  assert.equal(data.report.players.length, 8);
  assert.deepEqual(calls, [
    './data/index.json',
    './classic_cast.json',
    `./data/games/${game.game_id}/public_report.json`,
  ]);
  for (const id of ['onenight_000009', 'classic_999999', '../classic_000001']) {
    calls.length = 0;
    await assert.rejects(loadClassic(new URLSearchParams({ game: id }), reader), /unavailable/);
    assert.deepEqual(calls, ['./data/index.json']);
  }
});

test('every Classic cursor restores the public seats, vote arrows and player history without future events', async () => {
  const { games } = await read('data/index.json');
  for (const game of games.filter((g) => g.game === 'classic-werewolf')) {
    const report = await read(`data/games/${game.game_id}/public_report.json`);
    const frames = classicSteps(report, false);
    const zh = classicSteps(report, true);
    const roster = report.players.map((name) => ({ name }));
    let cursor = 0;
    for (const d of report.days) {
      const dawn = frames[cursor++];
      assert.equal(dawn.type, 'dawn');
      assert.deepEqual(dawn.alive, d.survivors);
      assert.equal(dawn.eliminated, d.dawnVictim);
      for (const speech of d.speeches) {
        assert.equal(frames[cursor].actor, speech.speaker);
        assert.equal(zh[cursor].text, speech.zh || speech.text);
        assert.deepEqual(frames[cursor++].alive, d.survivors);
      }
      if (!Object.keys(d.votes).length) continue;
      const ballot = frames[cursor++];
      assert.equal(ballot.type, 'ballot');
      const routes = ballotRoutes(roster, ballot.votes, ballot.eliminated ? [ballot.eliminated] : []);
      assert.equal(routes.length, d.survivors.length);
      for (const r of routes) assert.equal(roster[r.to].name, d.votes[roster[r.from].name]);
      assert.deepEqual(
        ballot.alive,
        d.survivors.filter((n) => n !== d.expelled),
      );
    }
    assert.equal(frames.length, cursor + 1);
    assert.equal(frames[cursor].winner, report.winner);
    for (let i = cursor - 1; i >= 0; i--) {
      assert.ok(!('winner' in frames[i]));
      assert.equal(frames[i].alive.length + frames[i].out.length, 8);
      for (const player of report.players) {
        const history = publicRecord(frames, i, player);
        assert.ok(history.every((e) => e.index <= i));
        assert.equal(
          history.filter((e) => e.vote).length,
          frames.slice(0, i + 1).filter((e) => e.votes?.[player]).length,
        );
      }
    }
  }
});

test('public archive has matching step order across languages, without fetching night data', async (t) => {
  const index = await read('data/index.json');
  t.mock.method(globalThis, 'fetch', async (path) => {
    assert.doesNotMatch(path, /night_result|events.jsonl|cassette|record.json/);
    const data = await read(path);
    return { ok: true, json: () => data };
  });
  for (const game of index.games) {
    const en = await project(game, false),
      zh = await project(game, true);
    assert.deepEqual(
      en.steps.map((s) => s.actor),
      zh.steps.map((s) => s.actor),
      game.game_id,
    );
    assert.ok(en.players.length > 0 && en.steps.length > 0);
    assert.ok(
      zh.steps.every(
        (s) => typeof s.text === 'string' && (!s.actor || zh.players.some((p) => p.name === s.actor)),
      ),
    );
    assert.doesNotMatch(JSON.stringify(zh.steps), /initial_role|current_role|night_memory|vote_trace/);
  }
});
