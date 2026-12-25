// Local-only prototype. The browser has no generic proxy, filesystem or GM endpoint.
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket, WebSocketServer } from 'ws';
import { discoverEnvProfiles, LLMPlayer, OpenAICompatProvider, Rng } from '@endless-werewolf/core';
import { loadDotenv } from '@endless-werewolf/core/node';
import { deal, type PlayerProfile } from '@endless-werewolf/werewolf';
import { roleZh } from '../../games/werewolf/src/bilingual.ts';
import { Room } from './room.ts';
import { checkMLX, LocalMLX } from '../../scripts/local-mlx.ts';
import { HUMAN, speeds } from './floor.ts';

const root = fileURLToPath(new URL('../../', import.meta.url));
const host = '127.0.0.1';
const port = Number(process.env.PLAY_PORT ?? 8220);
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Invalid PLAY_PORT');
const address = `${host}:${port}`;
const localOnly = process.argv.includes('--local-mlx');
if (!localOnly) loadDotenv(join(root, '.env'));
const configured = discoverEnvProfiles(localOnly ? {} : process.env);
const models = Object.keys(configured).filter((k) => process.env[configured[k].modelEnv!]?.trim());
const hasMLX = await checkMLX().then(
  () => true,
  () => false,
);
if (localOnly && !hasMLX) throw new Error('Start npm run model:serve in another terminal first.');
if (hasMLX) models.unshift('local-mlx');
const deck: string[] = JSON.parse(await readFile(join(root, 'data/roles_pool.json'), 'utf8'));
const profiles: PlayerProfile[] = JSON.parse(await readFile(join(root, 'data/players.json'), 'utf8'));
for (const p of profiles) p.name = p.id === HUMAN ? '旅人' : p.name_zh!;
const names = profiles.map((p) => p.name);
const assets = new Map([
  ['/', 'apps/play/ui/index.html'],
  ['/play.css', 'apps/play/ui/play.css'],
  ['/play.js', 'apps/play/ui/play.js'],
  ...[
    'app.min.js',
    'styles.min.css',
    'favicon.ico',
    'favicon-32.png',
    'apple-touch-icon.png',
    'tex-stone.webp',
    'tex-wood.webp',
    'tex-grass.webp',
    'tex-cottage.webp',
    'tex-roof.webp',
    'card-back-foil.webp',
    'art/moonrise.webp',
    'art/roles.webp',
    'art/valley.webp',
    'art/astrolabe.webp',
  ].map((f) => [`/${f}`, `docs/${f}`] as const),
]);
const mime: Record<string, string> = {
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.html': 'text/html',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};
// Render only the scenery and public avatars. No game archives are served, even to the iframe.
const stage = (await readFile(join(root, 'docs/3d.html'), 'utf8'))
  .replace(/<link[^>]+https:\/\/fonts\.[^>]+>/g, '')
  .replaceAll('https://unpkg.com/three@0.169.0/', '/three/')
  .replace(
    '<body>',
    `<body data-play><style>
    body > :not(#c, #tags) {display:none!important} #tags .tag-sub-row {display:none!important}
    #tags .tag {min-width:auto; padding:3px 8px; font:600 14px system-ui; background:#0c1721dd; color:white}
    #tags .tag-name {font:600 14px system-ui} #tags .tag.speaking {border:2px solid #ffdd94!important}
    @media(max-height:310px){#tags .tag{padding:1px 4px}#tags .tag-name{font-size:11px}#tags .speaking-label{display:none!important}}
    @media(max-height:170px){#tags .tag:not(.speaking){display:none}}
    </style>`,
  );
const server = createServer(async (req, res) => {
  if (req.headers.host !== address || req.method !== 'GET') return res.writeHead(403).end();
  const path = req.url!.split('?')[0];
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader(
    'Content-Security-Policy',
    `default-src 'self'; connect-src 'self' ws://${address}; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'${path === '/stage' ? " 'unsafe-inline'" : ''}; frame-ancestors ${path === '/stage' ? "'self'" : "'none'"}; base-uri 'none'`,
  );
  if (path === '/stage') return res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(stage);
  let file = assets.get(path);
  if (/^\/three\/(?:build|examples\/jsm)\/[a-zA-Z0-9_/-]+(?:\.module)?\.js$/.test(path))
    file = 'node_modules' + path;
  if (!file) return res.writeHead(404).end();
  try {
    const content = await readFile(join(root, file));
    res.writeHead(200, { 'Content-Type': mime[extname(file)] }).end(content);
  } catch {
    res.writeHead(404).end();
  }
});
const ws = new WebSocketServer({ noServer: true, maxPayload: 4096, perMessageDeflate: false });
server.on('upgrade', (req, socket, head) => {
  if (req.headers.host !== address || req.url !== '/live' || req.headers.origin !== `http://${address}`)
    return socket.destroy();
  ws.handleUpgrade(req, socket, head, (client) => ws.emit('connection', client));
});

function agent(profile: string, seat: string, signal: AbortSignal) {
  if (profile === 'local-mlx') {
    // Small models frequently omit native call wrappers. The human table has a
    // small tool schema, so use explicit JSON and a seat-local reminder instead.
    return new LLMPlayer(new LocalMLX(`seat-${seat}`, 'json', signal), {
      maxTotalCalls: 14,
      hooks: {
        beforeModel: ({ act, name, messages }) => {
          if (act !== 'discuss' && act !== 'review') return;
          const content =
            `你是${name}，不是旅人。用第一人稱直接跟桌上玩家交談，不要總結對話或重複別人的話。` +
            '想提供線索、反駁或直接問某人時用 speak，參數 text 用繁體中文。沒有新話可說就用 listen，參數為空物件。';
          return [...messages, { role: 'user', content }];
        },
      },
    });
  }
  const p = configured[profile];
  const provider = new OpenAICompatProvider({
    baseUrl: process.env[p.baseUrlEnv!]!,
    apiKey: process.env[p.apiKeyEnv!]!,
    model: process.env[p.modelEnv!]!,
    label: `seat-${seat}`,
    toolMode: p.toolMode,
    temperature: p.temperature,
    reasoningEffort: p.reasoningEffort,
    maxTokens: Math.min(p.maxTokens || 1024, 1024),
    maxRetries: 1,
    timeoutMs: 30000,
    fetch: (input, init) => fetch(input, { ...init, signal: AbortSignal.any([signal, init!.signal!]) }),
  });
  return new LLMPlayer(provider, { maxTotalCalls: 14 });
}

// A single tabletop on this machine. A tab may reconnect with its opaque ticket.
let owner = '';
let peer: WebSocket | undefined;
let game: Room | undefined;
let mode = '';
let expiry: ReturnType<typeof setTimeout> | undefined;
function send(socket: WebSocket, data: unknown) {
  if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(data));
}
function update() {
  if (peer) send(peer, { type: 'state', state: game?.view() ?? null, mode });
}
function leave() {
  game?.close();
  game = undefined;
  mode = '';
  update();
  peer = undefined;
  owner = '';
}
ws.on('connection', (socket) => {
  let ticket: string | undefined;
  const reject = (text: string) => send(socket, { type: 'notice', text });
  socket.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return;
    }
    if (!msg || typeof msg !== 'object') return;
    if (!ticket) {
      if (msg.type !== 'hello') return socket.close();
      ticket = randomUUID();
      send(socket, { type: 'ready', ticket, names, deck, roleZh, models, localOnly });
      if (game && msg.ticket === owner && !peer) {
        clearTimeout(expiry);
        peer = socket;
        owner = ticket;
        update();
      } else send(socket, { type: 'state', state: null });
      return;
    }
    if (game && peer !== socket) return reject('本機只支援一局。請先在原分頁離桌，或關閉原分頁後等待 15 秒。');
    if (msg.type === 'leave' && game && msg.room === game.id) return leave();
    if (msg.type === 'start' && !game) {
      if (
        typeof msg.pace !== 'string' ||
        !Object.hasOwn(speeds, msg.pace) ||
        (msg.model !== '' && !models.includes(msg.model))
      )
        return reject('無法使用這項設定。');
      peer = socket;
      owner = ticket;
      mode = msg.model;
      let seed: string = randomUUID();
      // Practice can request a starting card, but never receives the deal seed.
      if (!mode && deck.includes(msg.role)) {
        // Bound the search even if a custom deck or profile file is malformed.
        for (let attempt = 0; attempt < 256; attempt++) {
          if (deal(profiles, deck, new Rng(seed).fork('deal'), '').players[HUMAN].initial_role === msg.role) break;
          seed = randomUUID();
        }
      }
      const profile = mode;
      game = new Room(
        {
          profiles:
            profile === 'local-mlx'
              ? profiles.map((p) => ({ ...p, persona: p.persona_zh || p.persona }))
              : profiles,
          deck,
          pace: speeds[msg.pace],
          seed,
          makeAgent: profile ? (seat, signal) => agent(profile, seat, signal) : undefined,
        },
        update,
      );
      const room = game;
      void room.run().catch(() => {
        if (game !== room) return;
        leave();
        reject('開局失敗，請檢查本機模型設定。');
      });
      return;
    }
    if (!game?.receive(msg)) reject('行動無效、已過時或發送太快，請再試。');
  });
  socket.on('error', () => socket.terminate());
  socket.on('close', () => {
    if (peer !== socket) return;
    peer = undefined;
    if (game) expiry = setTimeout(leave, 15000);
  });
});
server.listen(port, host, () => console.log(`One Night · local table → http://${address}/`));
