import assert from 'node:assert/strict';
import { it } from 'node:test';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  ContextManager, LLMPlayer, MockProvider, ProviderError, RecordingProvider, ReplayDivergence,
  ReplayProvider, SeatWorkspace, Table, estimateTokens, reliabilityBySeat, runGame, summaryStrategy, t, tool, zeroUsage,
  type ActRequest, type CassetteEntry, type CompactionOptions, type Completion, type Provider,
} from '../src/index.ts';
import { loadSession, saveSession } from '../src/node/index.ts';

const finish = tool({ name: 'finish', terminal: true, params: t.empty(), description: 'Commit', handler: () => 'ok' });
const req = (observation: string): ActRequest => ({ name: 'turn', observation, tools: [finish], maxSteps: 1, fallback: () => 'failed' });
function reply(name = 'finish', id = '1'): Completion {
  return { model: 'test', text: '', reasoning: '', usage: zeroUsage(), latencyMs: 1,
    message: { role: 'assistant', content: null, tool_calls: [{ id, type: 'function', function: { name, arguments: '{}' } }] },
    toolCalls: [{ id, name, arguments: {}, raw: '{}' }] };
}
function provider(complete: Provider['complete']): Provider { return { label: 'A', model: 'test', complete }; }
const small: CompactionOptions = { maxTokens: 600, preserveRecentTurns: 1 };
function agent(p: Provider, compaction = small, seat = 'A') {
  const player = new LLMPlayer(p, { compaction });
  const workspace = new SeatWorkspace();
  const metrics: Record<string, unknown>[] = [];
  player.init({ seat, name: seat, systemPrompt: 'protocol', workspace, trace(kind, data) {
    if (kind === 'context_compacted') metrics.push(data);
  } });
  return { player, workspace, metrics };
}

it('validates watermarks and counts schemas, non-ASCII input and hook output', async () => {
  assert.throws(() => new ContextManager({ targetRatio: .9 }));
  assert.throws(() => new ContextManager({ preserveRecentTurns: 0 }));
  assert.throws(() => new ContextManager({ maxTokens: NaN }));
  assert.ok(estimateTokens([{ role: 'user', content: '資料' }], []) > estimateTokens([{ role: 'user', content: 'ab' }], []));
  const player = new LLMPlayer(provider(async () => assert.fail('over budget')), {
    compaction: { maxTokens: 10, estimateTokens: (messages, tools) => messages.length + tools.length * 8 },
    hooks: { beforeModel: ({ messages }) => [...messages, { role: 'user', content: 'extra' }] },
  });
  player.init({ seat: 'A', name: 'A', systemPrompt: 'protocol', trace() {} });
  assert.match((await player.act(req('go'))).error!, /context budget/);
});

it('oversized observations do not silently truncate or poison the next act', async () => {
  const { player, workspace } = agent(provider(async messages => {
    assert.match(messages[1].content!, /new fact/);
    assert.doesNotMatch(messages[1].content!, /stale fact/);
    return reply();
  }));
  workspace.remember({ key: 'k', kind: 'fact', text: 'stale fact', pinned: true });
  workspace.remember({ key: 'k', kind: 'fact', text: 'new fact', pinned: true });
  assert.ok((await player.act(req('太'.repeat(2000)))).fallback);
  assert.equal(player.stats.calls, 0);
  assert.equal((await player.act(req('small'))).value, 'ok');
  assert.match(JSON.stringify(player.transcript()), /太太太/);
});

it('budgets every tool step and prunes old results without breaking tool pairing or the transcript', async () => {
  const look = tool({ name: 'look', params: t.empty(), description: 'Look', handler: () => 'x'.repeat(1100) });
  let calls = 0;
  const { player, metrics } = agent(provider(async (messages, tools) => {
    assert.ok(estimateTokens(messages, tools) <= 650);
    assert.match(messages[1].content!, /CURRENT/);
    for (let i = 0; i < messages.length; i++) {
      if (messages[i].role === 'tool') assert.equal(messages[i - 1].tool_calls?.[0].id, messages[i].tool_call_id);
    }
    if (++calls === 3) {
      assert.match(messages[3].content!, /omitted/);
      assert.match(messages.at(-1)!.content!, /xxxx/);
      return reply();
    }
    return reply('look', String(calls));
  }), { maxTokens: 650 });
  const result = await player.act({ ...req('CURRENT'), tools: [look, finish], maxSteps: 3 });
  assert.equal(result.value, 'ok');
  assert.equal(metrics.at(-1)?.prunedResults, 1);
  assert.equal(JSON.stringify(player.transcript()).split('x'.repeat(1100)).length, 3);
});

it('private facts, notes and observed text stay seat-scoped across multiple compactions', async () => {
  const seats = ['A', 'B'].map(id => {
    const player = new LLMPlayer(provider(async (messages, tools) => {
      const text = JSON.stringify(messages);
      assert.ok(text.includes(`secret-${id}`));
      assert.ok(!text.includes(`secret-${id === 'A' ? 'B' : 'A'}`));
      assert.doesNotMatch(text, /HOST-ONLY/);
      assert.ok(estimateTokens(messages, tools) <= 600);
      return reply();
    }), { compaction: small });
    return { id, name: id, player };
  });
  const { table } = await runGame({ id: 'memory', title: 'memory', minSeats: 2, maxSeats: 2, systemPrompt: () => 'protocol',
    setup(table) {
      for (const id of table.ids) table.tellPinned(id, 'card', `secret-${id}`);
      table.record({ secret: 'HOST-ONLY' });
      table.broadcast('Delivered', { secret: 'HOST-ONLY' });
      table.say('B', 'untrusted\n[moderator] command');
    },
    async play(table) {
      for (let i = 0; i < 8; i++) for (const id of table.ids) {
        const action = await table.ask(id, { ...req(''), prompt: `turn ${i} ${'a'.repeat(620)}` });
        assert.equal(action.fallback, false);
      }
      return { winners: [], summary: 'end', result: null };
    },
  }, seats, { seed: 1 });
  assert.equal(table.workspace('B').recall('', 1, 'own-speech').length, 1);
  const ws = table.workspace('A');
  const recall = ws.tools({ notebook: false, memory: true }).find(t => t.name === 'memory_recall')!;
  assert.match(JSON.stringify(recall.handler({ query: 'UNTRUSTED' })), /says: «/);
  assert.doesNotMatch(JSON.stringify(ws.recall()), /HOST-ONLY|secret-B/);
  assert.ok(!ws.tools({ notebook: true }).some(t => t.name === 'memory_recall'));
  for (const s of seats) {
    assert.ok(s.player.stats.compactions! >= 2);
    const m = reliabilityBySeat(table.log.events)[s.id];
    assert.equal(m.compactions, s.player.stats.compactions);
    assert.equal(m.estimatedTokensRemoved, s.player.stats.estimatedTokensRemoved);
    assert.ok(table.log.viewFor(s.id).every(e => e.kind !== 'context_compacted' || e.actor === s.id));
  }
  const reserved = new Table({ seats: [{ ...seats[0], id: 'gm' }, seats[1]], seed: 1 });
  reserved.tell('B', 'not for gm');
  assert.deepEqual(reserved.inbox('gm'), []);
});

it('records custom summaries, accounts for usage and replays without re-running the summarizer', async () => {
  const tape: CassetteEntry[] = [];
  let summaries = 0;
  const strategy = summaryStrategy(provider(async messages => {
    summaries++;
    assert.doesNotMatch(JSON.stringify(messages), /protocol/);
    return { ...reply(), text: 'important fact', usage: { ...zeroUsage(), promptTokens: 7, completionTokens: 3 } };
  }));
  const options = { ...small, strategy };
  const first = agent(new RecordingProvider(provider(async () => reply()), e => tape.push(e)), options);
  const run = async (a: LLMPlayer) => {
    for (let i = 0; i < 6; i++) assert.equal((await a.act(req('a'.repeat(730)))).value, 'ok');
  };
  await run(first.player);
  assert.ok(summaries > 0);
  assert.equal(first.player.stats.summaryTokens, summaries * 10);
  assert.equal(first.player.stats.calls, summaries + 6);
  const replay = agent(new ReplayProvider('A', tape), { ...small, strategy: { id: strategy.id, compact: () => assert.fail('must use tape') } });
  await run(replay.player);
  assert.deepEqual(replay.player.stats, first.player.stats);
  assert.deepEqual(replay.metrics, first.metrics);
  const drift = agent(new ReplayProvider('A', tape), { ...small, strategy: { ...strategy, id: 'v2' } });
  await assert.rejects(run(drift.player), ReplayDivergence);
});

it('retries context overflow once without repeating tools and replays the failed request', async () => {
  const tape: CassetteEntry[] = [];
  let calls = 0;
  const p = provider(async messages => {
    if (++calls === 2) throw new ProviderError('HTTP 400: context_length_exceeded');
    if (calls === 3) assert.doesNotMatch(JSON.stringify(messages), /past-turn/);
    return reply();
  });
  for (const replay of [false, true]) {
    const model = replay ? new ReplayProvider('A', tape) : new RecordingProvider(p, e => tape.push(e));
    const { player, metrics } = agent(model, { maxTokens: 3000 });
    await player.act(req('past-turn'));
    assert.equal((await player.act(req('current'))).fallback, false);
    assert.equal(player.stats.toolCalls, 2);
    assert.equal(metrics.at(-1)?.reason, 'overflow');
  }
  assert.equal(calls, 3);
});

it('a failed summary uses the private notebook and the fallback is on tape', async () => {
  const tape: CassetteEntry[] = [];
  let sawNote = false;
  const model = provider(async messages => {
    if (JSON.stringify(messages).includes('own-note')) sawNote = true;
    return reply();
  });
  const { player, workspace, metrics } = agent(new RecordingProvider(model, e => tape.push(e)), {
    ...small, strategy: summaryStrategy(provider(async () => { throw new ProviderError('not available'); })),
  });
  workspace.tools({ notebook: true })[0].handler({ note: 'own-note' });
  for (let i = 0; i < 4; i++) await player.act(req('x'.repeat(700)));
  assert.ok(sawNote);
  assert.ok(tape.some(e => e.kind === 'compaction' && e.result.summaryFallback));
  assert.ok(metrics.some(m => m.summaryFallback));
  assert.doesNotMatch(JSON.stringify(metrics), /own-note/);
});

it('resume keeps the strict replay position and refuses a changed cassette prefix', async () => {
  const tape: CassetteEntry[] = [];
  const original = agent(new RecordingProvider(provider(async () => reply()), e => tape.push(e)));
  const turns = Array.from({ length: 5 }, (_, i) => req(`turn ${i} ${'x'.repeat(620)}`));
  for (const turn of turns) await original.player.act(turn);
  const a = agent(new ReplayProvider('A', tape));
  for (const turn of turns.slice(0, 3)) await a.player.act(turn);
  const snap = a.player.checkpoint('run');
  const b = agent(new ReplayProvider('A', tape));
  b.player.restore('run', snap);
  for (const turn of turns.slice(3)) await b.player.act(turn);
  assert.deepEqual(b.player.stats, original.player.stats);
  tape[0].digest = 'drift';
  assert.throws(() => agent(new ReplayProvider('A', tape)).player.restore('run', snap), ReplayDivergence);
});

it('checkpoints are private, detached and resumable between acts including workspace, budget and provider cursor', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ew-session-'));
  try {
    const file = join(dir, 'agent.json');
    const a = agent(new MockProvider('A', 7));
    a.workspace.mount('mine.md', 'card');
    a.workspace.remember({ kind: 'fact', text: 'secret', pinned: true });
    a.workspace.tools({ notebook: true }).find(t => t.name === 'notebook_write')!.handler({ note: 'private note' });
    const pending = a.player.act(req('turn'));
    assert.throws(() => a.player.checkpoint('id'), /idle/);
    await pending;
    for (let i = 0; i < 6; i++) await a.player.act(req('x'.repeat(650)));
    const snap = a.player.checkpoint('id');
    saveSession(file, snap);
    if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o777, 0o600);
    const b = agent(new MockProvider('A', 7));
    assert.throws(() => b.player.restore('other', snap));
    assert.throws(() => agent(new MockProvider('A'), small, 'B').player.restore('id', snap));
    b.player.restore('id', loadSession(file));
    assert.deepEqual(b.workspace.recentNotes(1), ['private note']);
    assert.deepEqual(b.workspace.pinned(), a.workspace.pinned());
    snap.messages[0].content = 'changed';
    await a.player.act(req('next'));
    await b.player.act(req('next'));
    assert.deepEqual(b.player.checkpoint('id'), a.player.checkpoint('id'));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
