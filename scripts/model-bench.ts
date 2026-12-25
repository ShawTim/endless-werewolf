/** Reproducible setup, not deterministic sampling. Does not load .env or publish game traces. */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { parseArgs } from 'node:util';
import { BoardAdapter, LLMPlayer, runGame, t, tool, toolSchema, type Game } from '@endless-werewolf/core';
import { Werewolf, type PlayerProfile } from '@endless-werewolf/werewolf';
import { emberMarket } from '@endless-werewolf/ember-market';
import { LiarsDice } from '@endless-werewolf/liars-dice';
import { checkMLX, LocalMLX, MLX_MODEL, MLX_URL, type LocalMode } from './local-mlx.ts';

const { values } = parseArgs({
  options: {
    mode: { type: 'string', default: 'auto' },
    game: { type: 'string', default: 'all' },
    seed: { type: 'string', default: '42' },
    runs: { type: 'string', default: '1' },
  },
});
const mode = values.mode as LocalMode;
const seed = Number(values.seed),
  runs = Number(values.runs);
const games = ['ember-market', 'liars-dice', 'one-night-werewolf'];
if (
  !['auto', 'native', 'json'].includes(mode) ||
  ![...games, 'all', 'probe'].includes(values.game!) ||
  !Number.isSafeInteger(seed) ||
  !Number.isSafeInteger(runs) ||
  runs < 1 ||
  runs > 100
) {
  throw new Error(
    'Use --mode auto|native|json --game all|probe|ember-market|liars-dice|one-night-werewolf --seed N --runs 1..100',
  );
}
const info = await checkMLX().catch(() => {
  throw new Error('Start npm run model:serve first (127.0.0.1:8081).');
});
const out = `logs/bench/${new Date().toISOString().replaceAll(':', '-')}`;
mkdirSync(out, { recursive: true });
console.log(`${info.model} · ${info.revision} · ${out}`);
const round = (x: number) => Math.round(x * 10) / 10;
const median = (values: number[]) => {
  const xs = [...values].sort((a, b) => a - b);
  return xs.length ? round((xs[Math.floor((xs.length - 1) / 2)] + xs[Math.floor(xs.length / 2)]) / 2) : null;
};

// Use the first nonempty streamed content delta. Throughput below includes prompt processing.
async function streamProbe(id: number) {
  const start = performance.now();
  const r = await fetch(`${MLX_URL}/v1/chat/completions`, {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(90000),
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: MLX_MODEL,
      temperature: 0,
      max_tokens: 64,
      stream: true,
      stream_options: { include_usage: true },
      messages: [
        {
          role: 'user',
          content: `Seat ${id}. In Traditional Chinese, explain in 100 words how a villager might detect a bluff in Werewolf.`,
        },
      ],
    }),
  });
  if (!r.ok || !r.body) throw new Error(`Stream probe failed: HTTP ${r.status}`);
  let ttft = 0,
    tokens = 0,
    pending = '';
  const reader = r.body.pipeThrough(new TextDecoderStream()).getReader();
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    const chunks = (pending + value).split('\n');
    pending = chunks.pop()!;
    for (const line of chunks) {
      if (!line.startsWith('data: ') || line.includes('[DONE]')) continue;
      const data = JSON.parse(line.slice(6));
      if (!ttft && data.choices?.[0]?.delta?.content) ttft = performance.now() - start;
      if (data.usage) tokens = data.usage.completion_tokens;
    }
  }
  if (!tokens || !ttft) throw new Error('Stream missing content or usage');
  return { ttft: round(ttft), tokens };
}
async function probes() {
  const results = [];
  const spec = toolSchema(
    tool({
      name: 'bid',
      description: 'Commit your bid.',
      params: t.object({ coins: t.int(0, 5) }),
      terminal: true,
      handler: (a) => a,
    }),
  );
  for (const type of ['native', 'json'] as const) {
    const engine = new LocalMLX('probe', type);
    for (const [language, content] of [
      ['en', 'Place a bid of 3 coins. Use the bid tool.'],
      ['zh-Hant', '請直接使用 bid 工具出價三枚金幣。'],
      ['yue', '我有五個金幣，幫我用 bid 出三個，留番兩個。'],
    ]) {
      const c = await engine.complete([{ role: 'user', content }], [spec], 'required');
      const call = c.toolCalls[0];
      const ok =
        c.toolCalls.length === 1 &&
        call.name === 'bid' &&
        call.arguments?.coins === 3 &&
        Object.keys(call.arguments).length === 1;
      results.push({ type, language, ok, ms: c.latencyMs });
    }
  }
  console.table(results);
  const streams = [];
  for (const concurrency of [1, 2, 4, 6]) {
    const started = performance.now();
    const samples = await Promise.all(
      Array.from({ length: concurrency }, (_, i) => streamProbe(concurrency * 10 + i)),
    );
    const wall = performance.now() - started;
    streams.push({
      concurrency,
      medianTTFTms: median(samples.map((s) => s.ttft)),
      wallMs: Math.round(wall),
      aggregateTokensPerSec: round((samples.reduce((a, s) => a + s.tokens, 0) * 1000) / wall),
    });
  }
  console.table(streams);
  // Synthetic recall smoke test. Report actual server token counts rather than
  // assuming a character count translates to a fixed number of tokens.
  const recall = [];
  for (const lines of [180, 360]) {
    const key = `moon-${lines + 73}`;
    const history = Array.from(
      { length: lines },
      (_, i) => `Turn ${i + 1}: Seat ${(i % 6) + 1} asks whether the village should trust the last public claim.`,
    ).join('\n');
    const content = `Private note: ${key}\n${history}\nReturn only the private note at the beginning, with no explanation.`;
    const c = await new LocalMLX('recall').complete([{ role: 'user', content }], []);
    recall.push({
      promptTokens: c.usage.promptTokens,
      cachedTokens: c.usage.cachedTokens,
      exact: c.text.trim() === key,
      ms: c.latencyMs,
    });
  }
  console.table(recall);
  return { results, streams, recall };
}

const read = <T>(file: string): T => JSON.parse(readFileSync(new URL('../data/' + file, import.meta.url), 'utf8'));
async function match(name: string, gameSeed: number) {
  let game: Game<unknown>;
  let cast: { id: string; name: string; persona?: string }[];
  if (name === 'ember-market') {
    game = new BoardAdapter(emberMarket);
    cast = ['North', 'East', 'South', 'West'].map((name, i) => ({ id: `p${i + 1}`, name }));
  } else if (name === 'liars-dice') {
    game = new LiarsDice({ dicePerPlayer: 3 });
    cast = read<PlayerProfile[]>('classic_cast.json').slice(0, 4);
  } else {
    const profiles = read<PlayerProfile[]>('players.json');
    game = new Werewolf({
      profiles,
      roles: read<string[]>('roles_pool.json'),
      config: { fixedThinkMs: 3000, maxActsPerPlayer: 3 },
    });
    cast = profiles;
  }
  const providers = cast.map((s) => new LocalMLX(s.name, mode));
  const seats = cast.map(({ id, name, persona }, i) => ({
    id,
    name,
    persona,
    player: new LLMPlayer(providers[i]),
  }));
  const start = performance.now();
  const { record } = await runGame(game, seats, {
    seed: gameSeed,
    onEvent: (e) => {
      if (e.kind === 'provider_error')
        throw new Error(`Local provider failed during ${e.phase}; not counting a fallback game.`);
    },
  });
  const events = record.events;
  const llm = events.filter((e) => e.kind === 'llm_call');
  const calls = events.filter((e) => e.kind === 'tool_call');
  const counts = (kind: string) => events.filter((e) => e.kind === kind).length;
  return {
    game: name,
    mode,
    seed: gameSeed,
    seconds: round((performance.now() - start) / 1000),
    acts: counts('act_start'),
    completed: counts('act_end'),
    fallbacks: counts('fallback'),
    requests: llm.length,
    noTool: llm.filter((e) => Array.isArray(e.data?.toolCalls) && !e.data.toolCalls.length).length,
    toolAttempts: calls.length,
    rejections: calls.filter((e) => !e.data?.ok).length,
    recovered: providers.reduce((a, p) => a + p.recovered, 0),
    publicLines: events.filter((e) => e.data?.fromPlayer).length,
    listen: events.filter((e) => e.kind === 'act_end' && e.data?.tool === 'listen').length,
    medianCallMs: median(llm.map((e) => Number(e.data!.latencyMs))),
    peakRequestTokens: Math.max(
      0,
      ...llm.map((e) => {
        const u = e.data!.usage as { promptTokens: number; completionTokens: number };
        return u.promptTokens + u.completionTokens;
      }),
    ),
    input: record.seats.reduce((a, s) => a + s.stats.promptTokens, 0),
    output: record.seats.reduce((a, s) => a + s.stats.completionTokens, 0),
  };
}

const probe = values.game === 'probe' || values.game === 'all' ? await probes() : null;
const matches: Awaited<ReturnType<typeof match>>[] = [];
async function save() {
  const { peakMlxBytes } = await checkMLX();
  const rows = matches.map((row) => Object.values(row).join(','));
  const headings = Object.keys(matches[0] ?? {}).join(',');
  const md = [
    `# ${info.model} · ${mode}`,
    `Revision: ${info.revision}`,
    `Server lifetime peak MLX allocations: ${round(peakMlxBytes / 2 ** 20)} MiB (not total system RAM).`,
  ];
  for (const [label, items] of [
    ['Tool probes', probe?.results],
    ['Concurrent streaming', probe?.streams],
    ['Synthetic recall', probe?.recall],
    ['Game decisions', matches],
  ] as const) {
    if (!items?.length) continue;
    const keys = Object.keys(items[0]);
    md.push(
      `## ${label}`,
      [
        keys.join(' | '),
        keys.map(() => '---').join(' | '),
        ...items.map((row) => Object.values(row).join(' | ')),
      ].join('\n'),
    );
  }
  writeFileSync(
    `${out}/results.json`,
    JSON.stringify({ model: info.model, revision: info.revision, mode, peakMlxBytes, probe, matches }, null, 2),
  );
  writeFileSync(`${out}/report.md`, md.join('\n\n') + '\n');
  if (rows.length) writeFileSync(`${out}/games.csv`, [headings, ...rows].join('\n') + '\n');
}
if (probe) await save();
for (let i = 0; i < runs; i++)
  for (const game of games) {
    if (values.game !== game && values.game !== 'all') continue;
    console.log(`Running ${game}, seed ${seed + i}…`);
    const row = await match(game, seed + i);
    matches.push(row);
    console.log(row);
    await save();
  }
