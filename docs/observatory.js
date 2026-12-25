import { kind, number, base, modelName, tokens, benchmark, readSpectator, json, project } from './observation.js?v=20261217a';

const url = new URL(location.href);
if (url.searchParams.has('game')) location.replace(`./2d.html${url.search}${url.hash}`);
else if (['#isolation', '#arenas', '#excerpt', '#architecture', '#cast'].includes(url.hash))
  location.replace(`./framework.html${url.search}${url.hash}`);
else if (url.hash === '#archive') location.replace('#library');
const $ = (id) => document.getElementById(id);
const root = $('main');
// Do not navigate away from the replay when using the keyboard skip link.
document.querySelector('.skip').onclick = (event) => {
  event.preventDefault();
  root.focus();
};
const paths = {
  compass: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM16.5 7.5l-3 6-6 3 3-6Z',
  books: 'M4 4h4v16H4zM10 4h3v16h-3zM15 5l3-1 4 15-3 1z',
  chart: 'M4 20V10h4v10zm6 0V4h4v16zm6 0v-7h4v7z',
  box: 'M12 2 3 7v10l9 5 9-5V7Zm0 20V12m9-5-9 5-9-5m4.5-2.5 9 5',
  globe: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM2 12h20M12 2c-5 5-5 15 0 20 5-5 5-15 0-20Z',
  users:
    'M15 21v-2a5 5 0 0 0-5-5H7a5 5 0 0 0-5 5v2M8.5 3a4 4 0 1 1 0 8 4 4 0 1 1 0-8Zm8 0a4 4 0 0 1 0 8m2 3a5 5 0 0 1 3.5 5v2',
  chip: 'M5 5h14v14H5zM9 9h6v6H9zM9 2v3m6-3v3m-6 14v3m6-3v3M2 9h3m-3 6h3m14-6h3m-3 6h3',
  layers: 'm12 3 10 5-10 5L2 8Zm-10 9 10 5 10-5M2 16l10 5 10-5',
  play: 'M6 4v16l14-8z',
  pause: 'M6 4h4v16H6zm8 0h4v16h-4z',
  left: 'm15 5-7 7 7 7',
  right: 'm9 5 7 7-7 7',
  arrow: 'M4 12h16m-6-6 6 6-6 6',
  out: 'M5 19 19 5M6 5h13v13',
  link: 'M9 15l6-6m-4-3 2-2a5 5 0 0 1 7 7l-3 3M7 10l-3 3a5 5 0 0 0 7 7l2-2',
  log: 'M5 3h14v18H5zM8.5 8h7M8.5 12h7M8.5 16h4',
  magnify: 'M18 10a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0Zm-2 6 6 6',
  upload: 'M12 16V3M7 8l5-5 5 5M3 15v5h18v-5',
  star: 'M12 1C11 9 9 11 1 12c8 1 10 3 11 11 1-8 3-10 11-11-8-1-10-3-11-11Z',
  history: 'M4 10a9 9 0 1 1 1 7M4 4v6h6m2-3v5l3 2',
  trophy: 'M6 3h12v6a6 6 0 0 1-12 0zM6 5H2c0 5 1 7 5 7m11-7h4c0 5-1 7-5 7m-5 3v5m-5 1h10',
  grid: 'M3 3h7v7H3zm11 0h7v7h-7zM3 14h7v7H3zm11 0h7v7h-7z',
  github:
    'M12 2a10 10 0 0 0-3.2 19.5c.5.1.7-.2.7-.5v-2c-2.8.6-3.4-1.2-3.4-1.2-.5-1.2-1.1-1.5-1.1-1.5-.9-.6.1-.6.1-.6 1 .1 1.6 1 1.6 1 .9 1.6 2.4 1.1 3 .9.1-.7.4-1.1.7-1.4-2.2-.3-4.6-1.1-4.6-5 0-1 .4-2 1-2.7-.1-.2-.4-1.2.1-2.6 0 0 .9-.3 2.8 1 1.7-.5 3.5-.5 5.2 0 1.9-1.3 2.8-1 2.8-1 .5 1.4.2 2.4.1 2.6.6.7 1 1.7 1 2.7 0 3.9-2.4 4.7-4.6 5 .4.3.7 1 .7 1.9V21c0 .3.2.6.7.5A10 10 0 0 0 12 2Z',
};
const icon = (name) =>
  `<svg class="icon ${name}" viewBox="0 0 24 24" aria-hidden="true"><path d="${paths[name]}"/></svg>`;
const esc = (s) =>
  String(s ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
let zh = url.searchParams.get('lang') !== 'en';
const t = (zhText, en) => (zh ? zhText : en);
const lang = () => t('zh', 'en');
const fmt = (n) => n.toLocaleString('en-US');
const pct = (n) => `${(100 * n).toFixed(1)}%`;
const catalogue = {
  classic: ['傳統狼人殺', 'Classic Werewolf', '社交推理', 'Social deduction', 8],
  onenight: ['一夜狼人殺', 'One Night Werewolf', '隱藏身份', 'Hidden roles', 6],
  trpg: ['圖文跑團', 'Illustrated RPG', '角色扮演', 'Roleplaying', 4],
  'liars-dice': ['大話骰', 'Liar’s Dice', '心理博弈', 'Bluffing', 4],
  'ember-market': ['餘燼市集', 'Ember Market', '秘密競價', 'Sealed bidding', 4],
  local: ['本機對局', 'Local replay', '公開紀錄', 'Public log', 0],
};
const kinds = Object.keys(catalogue).filter((k) => k !== 'local');
const title = (k) => catalogue[k][zh ? 0 : 1];
const genre = (k) => catalogue[k][zh ? 2 : 3];
const art = (k) => `./art/${k === 'local' ? 'moonrise' : k}.webp`;
const id = (game) =>
  game.demo ? `MOCK · ${game.seed}` : game.game_id === 'local' ? 'JSONL' : `#${number(game)}`;
const name = (game) => esc((zh && game.adventure_zh) || game.adventure || title(kind(game)));
const hasStage = k => k === 'classic' || k === 'onenight';
const stageLabel = k => k === 'classic' ? t('3D 公開重播', '3D public replay') : t('3D 全知重播','3D full reveal');
const reader = (game, mode, step = 1) =>
  `./${mode}.html?lang=${lang()}&game=${encodeURIComponent(game.game_id)}${mode === '2d' ? `&step=${step}` : kind(game)==='classic' ? '&mode=classic' : ''}`;
const button = (key, label, action, cls = '') =>
  `<button type="button" class="${cls}" data-action="${action}" title="${label}" aria-label="${label}">${icon(key)}</button>`;
const heading = (key, label, href, more) =>
  `<div class="section-head"><h2>${icon(key)}${label}</h2>${href ? `<a href="${href}">${more} ${icon('arrow')}</a>` : ''}</div>`;
let games = [],
  demo = [],
  featured = [],
  slide = 0,
  local = null,
  page = 0,
  term = '',
  generation = 0;
let playback,
  timer,
  speed = 1,
  sort = 'rate',
  partial = false;
const set = (k) => [...games, ...demo].filter((g) => kind(g) === k);
const route = () => location.hash.slice(1).split('/');
function nav(active) {
  document.documentElement.lang = t('zh-Hant', 'en');
  const section = active === 'models' ? t('模型表現', 'Model results')
    : active === 'library' ? t('對局庫', 'Replay library') : t('AI 桌遊觀測站', 'AI Board Game Observatory');
  document.title = section + ' · Endless Werewolf';
  $('lang').innerHTML = `${icon('globe')}${t('EN', '繁中')}`;
  $('lang').setAttribute('aria-label', t('Switch to English', '切換為繁體中文'));
  $('repo').innerHTML = `${icon('github')}<span>GitHub</span>`;
  document.querySelector('.brand').href = t('./', './en/');
  $('notes-link').textContent = t('工程筆記 ↗', 'Engineering Notes ↗');
  $('nav').innerHTML = [
    ['home', 'compass', t('觀測站', 'Overview')],
    ['library', 'books', t('對局庫', 'Replays')],
    ['models', 'chart', t('模型表現', 'Model results')],
    ['framework', 'box', t('框架首頁', 'Harness')],
  ]
    .map(
      ([key, i, text]) =>
        `<a href="${key === 'framework' ? t('./', './en/') : `#${key}`}" ${active === key ? 'aria-current="page"' : ''}>${icon(i)}${text}</a>`,
    )
    .join('');
}

function feature() {
  if (!featured.length) return;
  const game = featured[slide],
    k = kind(game),
    night = k === 'onenight';
  const models = new Set((game.seats || []).map(modelName).filter(Boolean)).size;
  const description = {
    onenight: t(
      '六位 AI，三張暗牌。夜裡身份悄然交換，天亮後，誰能在最後一票前識破謊言？',
      'Six AI players. Three hidden cards. Roles change overnight. Can the village uncover the lie before the final vote?',
    ),
    classic: t(
      '兩名狼人混進八人村莊。循著每天的證詞與投票，找出藏在村民之間的獵手。',
      'Two wolves hide among eight villagers. Follow the shifting testimony and the ballots to uncover the pack.',
    ),
    trpg: t(
      '一位 AI 主持，三位冒險者。跟隨隊伍翻開插畫場景，看一顆骰子如何改寫旅程。',
      'One AI game master, three adventurers. Follow their illustrated journey and see how a single roll changes the story.',
    ),
  }[k];
  const extra = models ? t(`${models} 款模型`, `${models} models`) : genre(k);
  $('feature').innerHTML =
    `<img class="feature-art" src="${night ? './art/moonrise.webp' : k === 'classic' ? './plate-classic.webp' : art(k)}" alt="" fetchpriority="high">
    <div class="feature-body">
      <div class="eyebrow">${icon('star')} ${t('精選對局', 'Featured match')} <i></i> ${t('第 ' + Number(number(game)) + ' 局', 'Game ' + number(game))}</div>
      <h1>${name(game)}</h1>
      <div class="facts"><span>${icon('users')}${catalogue[k][4]} ${t('位 AI', 'AI agents')}</span><span>${icon(models ? 'chip' : 'layers')}${extra}</span><span>${icon('box')}${hasStage(k) ? '2D / 3D' : t('2D 戰報', '2D replay')}</span></div>
      <p>${description}</p>
      <div class="ctas"><a class="btn primary" href="${reader(game, hasStage(k) ? '3d' : '2d')}${hasStage(k) ? '&play=1' : ''}">${icon('play')}${hasStage(k) ? stageLabel(k) : t('觀看 2D 重播', 'Watch in 2D')}</a><a class="btn" href="#watch/${game.game_id}">${icon('log')}${t('對局詳情', 'Match details')}</a></div>
    </div>
    ${featured.length > 1 ? `<div class="slides">${featured.map((g, i) => `<button data-slide="${i}" aria-label="${name(g)}" aria-pressed="${slide === i}"></button>`).join('')}${button('left', t('上一場', 'Previous'), 'back')}${button('right', t('下一場', 'Next'), 'forward')}</div>` : ''}`;
}
function cards() {
  return kinds
    .map((k) => {
      const list = set(k);
      return `<a class="game-card" href="#library/${k}"><img src="${art(k)}" alt=""><div class="count">${icon('layers')}${t(`${list.length} 局`, `${list.length} games`)}</div>
      <div class="card-caption"><h3>${title(k)}</h3><div>${genre(k)} <b>·</b> ${list[0]?.demo ? t('模擬局', 'Mock') : `${catalogue[k][4]} ${t('人', 'players')}`}</div></div>${icon('arrow')}</a>`;
    })
    .join('');
}
function row(g) {
  const k = kind(g);
  return `<a class="row" href="#watch/${g.game_id}"><img loading="lazy" alt="" src="${art(k)}"><div><strong>${name(g)} <b>·</b> ${id(g)}</strong><small>${genre(k)} <b>·</b> ${catalogue[k][4]} ${t('人', 'players')}${g.scenes ? t(` · ${g.scenes} 幕`, ` · ${g.scenes} scenes`) : ''}</small></div><span>${g.demo ? t('模擬', 'Mock') : hasStage(k) ? '2D / 3D' : '2D'}</span>${icon('right')}</a>`;
}
function modelRows(list) {
  return list
    .map(
      (m, i) =>
        `<a class="model-row" href="#models/${encodeURIComponent(m.name)}"><span class="rank">0${i + 1}</span><div><strong>${esc(m.name)}</strong><div class="meter"><i style="width:${pct(m.rate)}"></i></div></div><span>${pct(m.rate)}</span></a>`,
    )
    .join('');
}
function home() {
  const rows = benchmark(games);
  root.innerHTML = `<section id="feature" aria-live="polite" aria-label="${t('精選對局', 'Featured replay')}" ${featured.length ? '' : 'hidden'}></section>
    <section class="collection">${heading('grid', t('遊戲館', 'Game collection'), '#library', t('全部對局', 'All replays'))}<div class="games">${cards()}</div></section>
    <div class="panels"><section class="panel">${heading('history', t('各館最新對局', 'Latest by game'), '#library', t('查看全部', 'Browse all'))}${kinds
      .map((k) => set(k)[0])
      .filter(Boolean)
      .map(row)
      .join('')}</section>
    <section class="panel">${heading('trophy', t('模型勝率', 'Model win rates'), '#models', t('詳細統計', 'Model results'))}<p class="muted">${t('一夜狼人殺 · 按參賽席次統計', 'One Night Werewolf · per seat played')}</p>${modelRows(rows.slice(0, 4)) || noData()}<p class="muted">${t('只描述已收錄的實際對局，不含模擬局，並非受控排名。', 'Archive only. Mock games excluded. Not a controlled ranking.')}</p></section></div>`;
  feature();
}
const noData = () => `<p class="empty">${t('未有符合條件的紀錄', 'No matching records')}</p>`;
function library(k) {
  const all = [...games, ...demo];
  root.innerHTML = `<div class="page-head"><div><div class="eyebrow">${icon('books')} REPLAY ARCHIVE</div><h1>${t('對局庫', 'Replay library')}</h1><p class="muted">${t(`${games.length} 場公開對局 · ${demo.length} 場模擬示範`, `${games.length} public matches · ${demo.length} mock demos`)}</p></div><button class="btn" data-action="import">${icon('upload')}${t('開啟本機 JSONL', 'Open local JSONL')}</button></div>
    <div id="import-note" class="muted" role="status"></div>
    <div class="tools"><div class="filters">${['all', ...kinds].map((f) => `<a class="${f === k ? 'selected' : ''}" href="#library/${f}">${f === 'all' ? t('全部', 'All') : title(f)} <span>${f === 'all' ? all.length : set(f).length}</span></a>`).join('')}</div><label class="search">${icon('magnify')}<input id="query" type="search" placeholder="${t('搜尋遊戲、局號', 'Game or number')}" value="${esc(term)}"></label></div>
    <div id="list"></div>`;
  function results() {
    const filtered = (k === 'all' ? all : set(k)).filter((g) =>
      [title(kind(g)), g.game_id, id(g), g.adventure, g.adventure_zh]
        .join(' ')
        .toLowerCase()
        .includes(term.trim().toLowerCase()),
    );
    const slice = filtered.slice(0, 12 * (page + 1));
    $('list').innerHTML =
      `<section class="panel ledger">${slice.map(row).join('') || noData()}</section>${filtered.length > slice.length ? `<button class="btn more" id="more">${t('載入更多', 'Load more')} · ${filtered.length - slice.length}</button>` : ''}`;
    if ($('more'))
      $('more').onclick = () => {
        page++;
        results();
      };
  }
  $('query').oninput = (e) => {
    term = e.target.value;
    page = 0;
    results();
  };
  results();
}
function modelHistory(selected) {
  const list = games.filter((g) => selected.games.has(g.game_id));
  return `<section class="panel">${heading('history', esc(selected.name))}
    ${list
      .map((g) => {
        const seats = g.seats.filter((s) => modelName(s) === selected.name);
        const wins = seats.filter((s) => g.winners.includes(s.name)).length;
        return `<a class="row" href="#watch/${g.game_id}"><img src="${art('onenight')}" alt=""><div><strong>${title('onenight')} ${id(g)}</strong><small>${seats.map((s) => esc(s.name)).join(' · ')}</small></div><span>${t('勝出', 'Won')} ${wins}/${seats.length}</span>${icon('right')}</a>`;
      })
      .join('')}
  </section>`;
}
function models(focus) {
  const rows = benchmark(games);
  const total = new Set(rows.flatMap((r) => [...r.games])).size;
  const selected = rows.find((r) => encodeURIComponent(r.name) === focus);
  const metrics = {
    rate: t('勝率', 'Win rate'),
    tokens: t('每席 Tokens', 'Tokens / seat'),
    calls: t('每席呼叫', 'Calls / seat'),
  };
  const mean = (r, key) => (r.measured ? r[key] / r.measured : Infinity);
  rows.sort((a, b) => (sort === 'rate' ? b.rate - a.rate : mean(a, sort) - mean(b, sort)));
  const maxValue = sort === 'rate' ? 1 : Math.max(1, ...rows.map((r) => mean(r, sort)).filter(Number.isFinite));
  const value = (r) => (sort === 'rate' ? r.rate : r.measured ? mean(r, sort) / maxValue : 0);
  const formatted = (r, key) =>
    key === 'rate'
      ? pct(r.rate)
      : !r.measured
        ? '—'
        : key === 'tokens'
          ? fmt(Math.round(mean(r, key)))
          : mean(r, key).toFixed(1);
  root.innerHTML = `<div class="page-head"><div><div class="eyebrow">${icon('chart')} ${t('對局統計', 'ARCHIVE STATISTICS')}</div><h1>${t('模型表現', 'Model results')}</h1><p class="muted">${t(`一夜狼人殺 · ${total} 場對局 · ${rows.reduce((s, r) => s + r.n, 0)} 個參賽席次`, `One Night Werewolf · ${total} games · ${rows.reduce((s, r) => s + r.n, 0)} seat appearances`)}</p></div>
    <div class="filters">${Object.entries(metrics)
      .map(([key, val]) => `<button class="${key === sort ? 'selected' : ''}" data-sort="${key}">${val}</button>`)
      .join('')}</div></div>
    <section class="panel compare">${
      rows.length
        ? rows
            .map(
              (
                r,
                i,
              ) => `<a class="model-detail ${r === selected ? 'expanded' : ''}" href="#models${r === selected ? '' : '/' + encodeURIComponent(r.name)}"><div class="model-row"><span class="rank">0${i + 1}</span><div><strong>${esc(r.name)}</strong><div class="meter"><i style="width:${pct(value(r))}"></i></div></div><span>${formatted(r, sort)}</span></div>
      <span><small>${t('勝出 / 席次', 'Wins / seats')}</small>${r.wins} / ${r.n}</span>${Object.keys(metrics)
        .filter((key) => key !== sort)
        .map((key) => `<span><small>${metrics[key]}</small>${formatted(r, key)}</span>`)
        .join('')}${icon('right')}</a>`,
            )
            .join('')
        : noData()
    }</section>
    <p class="muted methodology">${t('按公開對局的參賽席次計算，同一模型每局可佔多席。Tokens 為輸入與輸出總和，並非實際費用。排除模擬局及缺少模型資料的對局。樣本有限，角色及座位未經平衡，勝率只描述這批紀錄。', 'One sample per seat; models may occupy multiple seats. Tokens include input and output, not actual cost. Mock games and games without model data are excluded. Small sample, unbalanced roles and seats: these rates describe the archive only.')}</p>
    ${selected ? modelHistory(selected) : ''}`;
}

const who = (id) => playback.players.find((p) => p.name === id)?.label || id;
const pip = (n) => `<span class="die" aria-label="${n}">${'⚀⚁⚂⚃⚄⚅'[n - 1]}</span>`;
function stop() {
  clearTimeout(timer);
  timer = null;
  if ($('transport')) $('transport').innerHTML = controls();
}
function controls() {
  const { i, steps } = playback;
  return `<div class="position">${i + 1} <span>/ ${steps.length}</span></div><div class="cluster">${button('left', t('上一步', 'Previous'), 'prev')}${button(timer ? 'pause' : 'play', timer ? t('暫停', 'Pause') : t('播放', 'Play'), 'play', 'primary')}${button('right', t('下一步', 'Next'), 'next')}</div><button data-action="speed">${speed}×</button>`;
}
function schedule() {
  clearTimeout(timer);
  if (playback.i >= playback.steps.length - 1) {
    stop();
    return;
  }
  const text = playback.steps[playback.i].text;
  timer = setTimeout(
    () => {
      playback.i++;
      schedule();
      frame();
    },
    Math.max(3000, Math.min(14000, (text?.length || 0) * (zh ? 65 : 32))) / speed,
  );
  $('transport').innerHTML = controls();
}
function seek(n) {
  stop();
  playback.i = Math.max(0, Math.min(n, playback.steps.length - 1));
  frame();
}
function frame() {
  const { game, i, steps, players, pin } = playback;
  const s = steps[i],
    past = steps.slice(0, i + 1);
  const focus = pin || s.actor || players[0]?.name;
  const player = players.find((p) => p.name === focus);
  const events = past.flatMap((f, j) =>
    focus && (f.actor === focus || f.votes?.[focus] || f.dice?.[focus]) ? [j] : [],
  );
  const latest = past.findLast((f) => f.money || f.dice);
  const balance = latest?.money?.[focus];
  const dice = latest?.dice?.[focus];
  const resources =
    balance != null
      ? `<p>${t('餘額', 'Balance')} · ${balance} ${t('金幣', 'coins')}</p>`
      : dice
        ? `<p>${t('上次揭盅', 'Last reveal')} · ${dice.map(pip).join('')}</p>`
        : '';
  const k = kind(game);
  const detail = s.votes
    ? Object.entries(s.votes)
        .map(([from, to]) => `<div class="pair">${esc(who(from))} ${icon('arrow')} ${esc(who(to))}</div>`)
        .join('')
    : s.dice
      ? Object.entries(s.dice)
          .map(([p, d]) => `<div class="pair">${esc(who(p))} <span>${d.map(pip).join('')}</span></div>`)
          .join('')
      : s.money
        ? Object.entries(s.money)
            .map(([p, n]) => `<div class="pair">${esc(who(p))}<span>${n} ${t('金幣', 'coins')}</span></div>`)
            .join('')
        : s.bid
          ? `<div class="bid">${s.bid.quantity} × ${pip(s.bid.face)}</div>`
          : '';
  $('stage').innerHTML =
    `<img src="${s.image || art(k)}" alt=""><div class="scene"><div class="eyebrow">${icon('star')} ${esc(s.title)}</div>${s.actor ? `<h2>${esc(who(s.actor))}</h2>` : ''}<p>${esc(s.text)}</p>${detail}</div>`;
  $('seek').value = i + 1;
  $('seek').setAttribute('aria-valuetext', `${i + 1} / ${steps.length} · ${s.title}`);
  $('transport').innerHTML = controls();
  $('timeline').innerHTML = past
    .slice(-50)
    .map((f, index) => {
      const j = Math.max(0, past.length - 50) + index;
      return `<button data-jump="${j}" class="${i === j ? 'selected' : ''}">${j + 1} · ${esc(f.actor ? who(f.actor) : f.title)}</button>`;
    })
    .join('');
  $('timeline').scrollLeft = $('timeline').scrollWidth;
  $('inspect').innerHTML =
    `${heading('users', t('玩家觀察', 'Player inspector'))}<div class="roster">${players.map((p, j) => `<button class="${p.name === focus ? 'selected' : ''}" data-seat="${j}">${esc(p.label)}</button>`).join('')}</div>
    ${player ? `<h3>${esc(player.label)}</h3><small>${esc(player.model || t('未提供模型', 'Model not listed'))}</small>${player.bio ? `<p>${esc(player.bio)}</p>` : ''}${player.usage ? `<p class="muted">${t('全局用量', 'Full game')} · ${fmt(tokens(player))} tokens · ${esc(player.usage.calls ?? '—')} ${t('次呼叫', 'calls')}</p>` : ''}${resources}<div class="history">${t('相關公開事件', 'Public events')} · ${events.length}<div>${events.map((j) => `<button data-jump="${j}">#${j + 1}</button>`).join('')}</div></div>` : `<p>${t('未有公開玩家資料。', 'No public player data.')}</p>`}
    ${pin ? `<button class="btn" data-action="follow">${t('跟隨目前事件', 'Follow current event')}</button>` : ''}`;
  if ($('to-reader')) $('to-reader').href = reader(game, '2d', i + 1);
  if ($('to-stage')) $('to-stage').href = reader(game, '3d') + '&publicStep=' + (i + 1);
  if (k !== 'local') history.replaceState(null, '', `#watch/${game.game_id}/${i + 1}`);
}
async function watch(game, step, ticket) {
  root.innerHTML = `<p class="loading muted">${t('正在載入對局…', 'Loading replay…')}</p>`;
  if (kind(game)==='onenight') await readSeats(game);
  if (generation!==ticket) return;
  const data = await project(game, zh);
  if (ticket !== generation) return;
  if (!data.steps.length) throw new Error('Empty game');
  const k = kind(game);
  playback = { game, ...data, i: Math.max(0, Math.min(data.steps.length - 1, (parseInt(step, 10) || 1) - 1)) };
  root.innerHTML = `<div class="page-head"><div><a class="eyebrow" href="#library${k === 'local' ? '' : '/' + k}">${icon('left')}${t('對局庫', 'Replays')} / ${id(game)}</a><h1>${name(game)}</h1></div><div class="ctas">
    ${game.demo || k === 'local' ? '' : `<a class="btn" id="to-reader">${icon('log')}${t('2D 戰報', '2D report')}</a>`}${hasStage(k) ? `<a class="btn primary" id="to-stage">${icon('box')}${stageLabel(k)}</a>` : ''}</div></div>
    <div class="watch"><section class="theater"><div id="stage" aria-live="polite"></div><div class="console"><input type="range" id="seek" min="1" max="${data.steps.length}" aria-label="${t('時間軸', 'Timeline')}"><div id="transport"></div><div id="timeline"></div></div></section><aside id="inspect" class="panel"></aside></div>`;
  $('seek').oninput = (e) => seek(Number(e.target.value) - 1);
  frame();
}
function error() {
  root.innerHTML = `<div class="empty">${t('無法讀取對局。', 'Replay unavailable.')} <a href="#library">${t('返回對局庫', 'Back to library')}</a> · <button data-action="reload">${t('重試', 'Retry')}</button></div>`;
}
function render() {
  stop();
  playback = null;
  const [key, sub, step] = route();
  const ticket = ++generation;
  nav(key === 'models' ? 'models' : key === 'watch' || key === 'library' ? 'library' : 'home');
  if (!ready) {
    root.innerHTML = `<p class="loading muted">${t('讀取對局中…', 'Loading replays…')}</p>`;
    return;
  }
  if (key === 'library') library(kinds.includes(sub) ? sub : 'all');
  else if (key === 'models') {
    if (set('onenight').some(g=>!g.seats)) {
      root.innerHTML = `<p class="loading muted">${t('讀取統計中…','Loading results…')}</p>`;
      loadBenchmarks(ticket);
      return;
    }
    models(sub);
  }
  else if (key === 'watch') {
    const game = [...games, ...demo, local].find((g) => g && g.game_id === sub);
    if (!game) return error();
    watch(game, step, ticket).catch(() => {
      if (ticket === generation) error();
    });
  } else {
    home();
    if (set('onenight').some(g=>!g.seats)) loadBenchmarks(ticket);
  }
  if (partial && key !== 'watch')
    root.insertAdjacentHTML(
      'afterbegin',
      `<p class="muted">${t('部分資料未能載入', 'Some data could not be loaded')} · <button data-action="reload">${t('重試', 'Retry')}</button></p>`,
    );
}
$('lang').onclick = () => {
  zh = !zh;
  const next = new URL(location.href);
  next.searchParams.set('lang', lang());
  history.replaceState(null, '', next);
  render();
};
$('import').onchange = async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  e.target.value = '';
  try {
    if (file.size > 4 * 1024 * 1024) throw new Error();
    local = readSpectator(await file.text());
    location.hash = 'watch/local';
  } catch {
    if ($('import-note'))
      $('import-note').textContent = t(
        '請選用 spectate 輸出的公開 JSONL（上限 4 MB、5,000 筆）。',
        'Choose public JSONL from spectate (up to 4 MB / 5,000 events).',
      );
  }
};
root.onclick = (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  const { action, slide: index, seat, jump, sort: metric } = b.dataset;
  if (action === 'reload') location.reload();
  if (action === 'import') $('import').click();
  if (index !== undefined || ['back', 'forward'].includes(action)) {
    slide =
      index !== undefined
        ? Number(index)
        : (slide + featured.length + (action === 'back' ? -1 : 1)) % featured.length;
    feature();
  }
  if (metric) {
    sort = metric;
    models(route()[1]);
  }
  if (!playback) return;
  if (action === 'prev') seek(playback.i - 1);
  if (action === 'next') seek(playback.i + 1);
  if (action === 'play') {
    if (timer) stop();
    else {
      if (playback.i === playback.steps.length - 1) seek(0);
      schedule();
    }
  }
  if (action === 'speed') {
    speed = speed === 1 ? 1.5 : speed === 1.5 ? 2 : 1;
    if (timer) schedule();
    else stop();
  }
  if (action === 'follow') {
    playback.pin = null;
    frame();
  }
  if (jump !== undefined) seek(Number(jump));
  if (seat !== undefined) {
    playback.pin = playback.players[seat].name;
    frame();
  }
};
window.addEventListener('keydown', (e) => {
  if (!playback || e.altKey || e.metaKey || e.ctrlKey || e.target.closest('button,a,input')) return;
  if (e.key === 'ArrowLeft') seek(playback.i - 1);
  if (e.key === 'ArrowRight') seek(playback.i + 1);
  if (e.key === ' ') {
    e.preventDefault();
    root.querySelector('[data-action="play"]').click();
  }
});
window.addEventListener('hashchange', () => {
  page = 0;
  term = '';
  render();
  window.scrollTo(0, 0);
});
// Classic records have no model manifest. Load comparison data only for the
// rankings or the specific One Night match being inspected, not on every route.
const seatsPending = new Map();
async function readSeats(game) {
  if (game.seats) return;
  if (!seatsPending.has(game.game_id)) {
    seatsPending.set(game.game_id, json(base(game)+'manifest.json').then(m=>m.harness?.seats ?? []).catch(()=>{
      partial=true;
      return [];
    }));
  }
  game.seats = await seatsPending.get(game.game_id);
}
async function loadBenchmarks(ticket) {
  await Promise.all(set('onenight').map(readSeats));
  if (generation===ticket) render();
}
let ready = false;
nav('home');
async function init() {
  const [index, examples] = await Promise.all([
    json('./data/index.json'),
    json('./demo-boards.json').catch(() => {
      partial = true;
      return [];
    }),
  ]);
  games = index.games.filter(
    (g) =>
      /^[a-z][a-z0-9-]*_\d+$/.test(g.game_id) &&
      [undefined, 'werewolf', 'one-night-werewolf', 'classic-werewolf', 'trpg'].includes(g.game),
  );
  demo = examples;
  featured = ['onenight', 'classic', 'trpg'].map((k) => set(k)[0]).filter(Boolean);
  ready = true;
  render();
}
init().catch(error);
