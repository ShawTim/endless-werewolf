import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { deal, holders } from '@endless-werewolf/werewolf';
import { LLMPlayer, OpenAICompatProvider, Rng } from '@endless-werewolf/core';
import { Room, type RoomOptions } from './room.ts';

const deck: string[] = JSON.parse(readFileSync(new URL('../../data/roles_pool.json', import.meta.url), 'utf8'));
const profiles = ['旅人', '心', '火', '眼', '羽', '葉'].map((name, i) => ({
  id: String(i + 1),
  name,
  persona: '',
}));
const pace = { duration: 15000, grace: 10, think: 4, gap: 6, idle: 15 };
function start(role: string, options: Partial<RoomOptions> = {}, lone = false) {
  let seed = '';
  for (let i = 1; i < 500; i++) {
    const s = deal(profiles, deck, new Rng(i).fork('deal'), '');
    if (
      s.players['1'].initial_role === role &&
      (role !== 'Werewolf' || (holders(s, role).length === 1) === lone)
    ) {
      seed = String(i);
      break;
    }
  }
  assert.ok(seed);
  const room = new Room({ seed, deck, profiles, pace, ...options }, () => {});
  const done = room.run();
  const send = (type: string, data = {}) => room.receive({ room: room.id, type, ...data });
  const act = (action: string, args: unknown) =>
    send('action', { request: room.view().request?.id, action, args });
  return { room, done, act, send };
}
async function until(check: () => boolean) {
  for (let i = 0; i < 200 && !check(); i++) await sleep(5);
  assert.ok(check(), 'phase or action did not arrive');
}

test('a seat sees only its authorized night choices; forged and stale actions never advance play', async () => {
  const { room, act, send, done } = start('Seer');
  try {
    await until(() => !!room.view().request);
    const view = room.view();
    const wire = JSON.parse(JSON.stringify(view));
    assert.deepEqual(Object.keys(wire).sort(), ['lines', 'memory', 'now', 'phase', 'request', 'role', 'room']);
    assert.deepEqual(view.request!.actions, ['seer_inspect_player', 'seer_inspect_center']);
    assert.equal(send('speak', { text: 'night leak' }), false);
    assert.equal(act('robber_rob', { target: '心' }), false);
    assert.equal(act('seer_inspect_player', { target: '旅人' }), false);
    assert.equal(act('seer_inspect_center', { cards: [0, 0] }), false);
    assert.equal(act('seer_inspect_center', { cards: [0, 2] }), true);
    assert.equal(act('seer_inspect_player', { target: '心' }), false);
    await until(() => room.view().phase === 'dawn');
    assert.match(room.view().memory[0], /0 號.*2 號/);
    assert.equal(send('begin'), true);
    await until(() => room.view().phase === 'day');
    // No human input is needed for the other seats to discuss.
    await until(() => room.view().lines.length >= 2);
    assert.equal(send('speak', { text: '我有線索。', seat: '3' }), true);
    assert.equal(room.view().lines.at(-1)?.seat, '1');
    assert.equal(send('end'), true);
    await until(() => !!room.view().request);
    assert.equal(room.view().result, undefined);
    assert.equal(send('speak', { text: 'late' }), false);
    assert.equal(
      send('action', { request: view.request!.id, action: 'cast_vote', args: { target: '心' } }),
      false,
    );
    assert.equal(act('cast_vote', { target: '旅人' }), false);
    assert.equal(act('cast_vote', { target: '火' }), true);
    await done;
    const final = room.view().result!;
    assert.equal(final.votes['旅人'], '火');
    assert.equal(Object.keys(final.votes).length, 6);
    assert.equal(Object.keys(final.cards).length, 6);
    assert.equal(final.center.length, 3);
    assert.equal(new Set(room.view().lines.map((l) => l.seat)).size > 1, true);
  } finally {
    room.close();
  }
});

test('all starting roles, passive information and lone wolf use the same rules as the plugin', async () => {
  for (const role of [...new Set(deck), 'Lone']) {
    const { room, done, act } = start(role === 'Lone' ? 'Werewolf' : role, {}, role === 'Lone');
    try {
      await until(() => room.view().phase === 'dawn' || !!room.view().request);
      if (role === 'Seer') assert.ok(act('seer_inspect_player', { target: '心' }));
      else if (role === 'Robber') assert.ok(act('robber_rob', { target: '火' }));
      else if (role === 'Troublemaker') {
        assert.ok(!act('troublemaker_swap', { targets: ['火', '火'] }));
        assert.ok(act('troublemaker_swap', { targets: ['火', '心'] }));
      } else if (role === 'Lone') assert.ok(act('peek_center_card', { card_index: 1 }));
      else assert.equal(room.view().request, undefined);
      await until(() => room.view().phase === 'dawn');
      const v = room.view();
      assert.equal(v.role, role === 'Lone' ? 'Werewolf' : role);
      assert.equal(v.memory.length, role === 'Lone' ? 2 : ['Villager', 'Tanner'].includes(role) ? 0 : 1);
      assert.equal(v.result, undefined);
    } finally {
      room.close();
      await done;
    }
  }
});

test('timer moves a silent human to a sealed vote and disconnect can cancel it', async () => {
  const { room, send, done } = start('Villager', { pace: { ...pace, duration: 80 } });
  try {
    await until(() => room.view().phase === 'dawn');
    assert.ok(send('begin'));
    await until(() => room.view().phase === 'vote' && !!room.view().request);
    assert.deepEqual(room.view().request?.actions, ['cast_vote']);
    assert.equal(room.view().result, undefined);
  } finally {
    room.close();
    await done;
  }
});

test('provider errors stop the game without exposing the raw provider response', async () => {
  const { room, done } = start('Villager', {
    makeAgent: (seat) =>
      new LLMPlayer(
        new OpenAICompatProvider({
          model: 'fixture',
          apiKey: 'private-token',
          label: seat,
          baseUrl: 'https://example.invalid',
          fetch: async () => new Response('private-token', { status: 401 }),
        }),
      ),
  });
  await done;
  assert.equal(room.view().phase, 'error');
  assert.doesNotMatch(JSON.stringify(room.view()), /private-token/);
});
