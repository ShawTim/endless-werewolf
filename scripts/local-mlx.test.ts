import { test } from 'node:test';
import assert from 'node:assert/strict';
import { t, tool, toolSchema } from '@endless-werewolf/core';
import { LocalMLX, MLX_MODEL, MLX_URL, localEnvelope } from './local-mlx.ts';

const bid = toolSchema(
  tool({
    name: 'bid',
    terminal: true,
    description: 'Offer coins.',
    params: t.object({ coins: t.int(0, 5) }),
    handler: (args) => args,
  }),
);
const content = '{"name":"bid","arguments":{"coins":3}}';

test('MLX only recovers a single complete envelope for a legal, offered tool', () => {
  assert.deepEqual(localEnvelope(content, [bid]), { name: 'bid', arguments: { coins: 3 } });
  assert.equal(localEnvelope(content, []), null);
  for (const message of [
    `Example: ${content}`,
    `[${content}]`,
    `${content}${content}`,
    content.slice(0, -1),
    content.replace('bid', 'peek'),
    content.replace('3', '8'),
    content.replace('3', '"3"'),
    content.replace('3', '3,"other":4'),
    content.replace('"name"', '"text":"extra","name"'),
    '{"name":"bid","arguments":null}',
  ])
    assert.equal(localEnvelope(message, [bid]), null);
});

test('loopback adapter distinguishes native, recovered, and raw text completions', async (ctx) => {
  let native = false;
  ctx.mock.method(globalThis, 'fetch', async (input: string, init: RequestInit) => {
    assert.equal(input, `${MLX_URL}/v1/chat/completions`);
    assert.equal(init.redirect, 'error');
    assert.equal(JSON.parse(String(init.body)).model, MLX_MODEL);
    const message = {
      role: 'assistant',
      content,
      ...(native && {
        tool_calls: [
          {
            type: 'function',
            id: 'original',
            function: { name: 'bid', arguments: '{"coins":2}' },
          },
        ],
      }),
    };
    return Response.json({ choices: [{ message }] });
  });
  const raw = new LocalMLX('test', 'native');
  assert.equal((await raw.complete([], [bid])).toolCalls.length, 0);
  const local = new LocalMLX('test');
  const result = await local.complete([], [bid]);
  assert.equal(result.toolCalls[0].arguments?.coins, 3);
  assert.equal(result.message.tool_calls?.[0].id, result.toolCalls[0].id);
  assert.equal(result.message.content, null);
  native = true;
  const next = await local.complete([], [bid]);
  assert.equal(next.toolCalls[0].id, 'original');
  assert.equal(next.toolCalls[0].arguments?.coins, 2);
  assert.equal(local.recovered, 1);
});
