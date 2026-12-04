import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { LLMPlayer, MockProvider, runGame, type SeatSpec } from '@endless-werewolf/core';
import { ClassicWerewolf } from '../src/index.ts';

const root = new URL('../../../', import.meta.url);
const read = (p: string) => readFileSync(new URL(p, root), 'utf8');
type Cast = { id: string; name: string; name_zh: string; title: string; title_zh: string; icon: string; color: number; persona: string; persona_zh: string }[];
const cast = JSON.parse(read('data/classic_cast.json')) as Cast;
const oneNight = JSON.parse(read('data/players.json')) as { name: string }[];
const CJK = /[\u3400-\u9fff]/u;

test('classic cast: eight unique, fully bilingual titled characters', () => {
  assert.equal(cast.length, 8);
  assert.equal(new Set(cast.map(c => c.name)).size, 8);
  assert.equal(new Set(cast.map(c => c.name_zh)).size, 8);
  assert.equal(new Set(cast.map(c => c.icon)).size, 8, 'distinct icons keep avatars readable');
  for (const c of cast) {
    assert.match(c.name, /^The [A-Z][a-z]+$/, 'titles map naturally onto personas');
    for (const k of ['title', 'persona'] as const) assert.ok(c[k] && !CJK.test(c[k]), `${c.name}.${k} should be English`);
    for (const k of ['name_zh', 'title_zh', 'persona_zh'] as const) assert.ok(CJK.test(c[k]), `${c.name}.${k} should be Chinese`);
    assert.ok(Number.isInteger(c.color));
  }
  const clash = cast.filter(c => oneNight.some(p => p.name === c.name));
  assert.deepEqual(clash, [], 'classic titles stay distinct from the One Night cast');
});

test('classic cast personas never hint at a hidden role', () => {
  for (const c of cast) {
    assert.doesNotMatch(c.persona, /\b(wolf|wolves|werewolf|seer|villager|pack)\b/i, c.name);
    assert.doesNotMatch(c.persona_zh, /狼|預言家|村民/u, c.name);
  }
});

test('the published reader copy matches the source cast', () => {
  assert.deepEqual(JSON.parse(read('docs/classic_cast.json')), cast);
});

test('the harness appends each seat persona to its system prompt', async () => {
  const seats: SeatSpec[] = cast.map(c => ({ id: c.id, name: c.name, persona: c.persona, player: new LLMPlayer(new MockProvider(c.name, 1)) }));
  await runGame(new ClassicWerewolf({ maxActs: 1 }), seats, { seed: 1 });
  for (const [i, s] of seats.entries()) {
    const system = (s.player.transcript()[0] as { content: string }).content;
    assert.ok(system.includes(cast[i].persona), `${s.name} missing persona`);
    assert.equal(system.split(cast[i].persona).length, 2, 'persona injected exactly once');
    for (const other of cast) if (other !== cast[i]) assert.ok(!system.includes(other.persona), 'no other persona leaks in');
  }
});
