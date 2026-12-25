// Static product pages for GitHub Pages and portable replay archives. No build dependencies.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { archiveURL, feedURL, fetchNotes, notesHTML, notesList } from '../docs/engineering-notes.js';

// Regular builds and CI must work offline. Only an explicit refresh updates the snapshot.
const snapshot = new URL('./engineering-notes.json', import.meta.url);
const refresh = process.argv.includes('--refresh-notes');
const notes = refresh ? await fetchNotes() : JSON.parse(readFileSync(snapshot, 'utf8'));

const site = 'https://shawt.im/endless-werewolf/';
const repo = 'https://github.com/ShawTim/endless-werewolf';
const npm = 'https://www.npmjs.com/package/@endless-werewolf/core';
const sdk = `${repo}/tree/master/packages/core#readme`;
const routes = ['', 'llm-evaluation/', 'playtesting/'];
const escape = (s) => s.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');
const logo = `<svg viewBox="0 0 48 50" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round">
  <path d="M24 1 45 13v23L24 49 3 36V13Z" opacity=".48"/>
  <path d="m5 7 13 9 6-3 6 3 13-9-4 17 3 8-8 1-10 12-10-12-8-1 3-8Z" fill="#111821"/>
  <path d="m5 7 9 17 6 4 4 13 4-13 6-4 9-17M9 24l5 9m25-9-5 9M18 16l-4 8m16-8 4 8"/>
  <path fill="currentColor" stroke="none" d="m24 4 1 4 4 1-4 1-1 4-1-4-4-1 4-1ZM12 23l8 4-1 2-5-2Zm24 0-8 4 1 2 5-2ZM21 36h6l-3 4Z"/>
</svg>`;

function page(route, en) {
  const t = (zh, english) => (en ? english : zh);
  const lang = t('zh', 'en');
  const prefix = en ? 'en/' : '';
  const root = '../'.repeat(Number(en) + Number(!!route)) || './';
  const home = root + prefix;
  const canonical = site + prefix + route;
  const observe = `${root}observatory.html?lang=${lang}`;
  const classic = `${root}3d.html?lang=${lang}&amp;mode=classic&amp;game=classic_000016&amp;play=1`;
  const night = `${root}3d.html?lang=${lang}&amp;game=onenight_000009&amp;play=1`;
  const image = site + t('og-zh.jpg', 'og-image.jpg?v=2');
  const title = {
    '': t(
      'Endless Werewolf｜AI 桌遊框架、LLM 行為觀察與自動化試玩',
      'Endless Werewolf – AI Board Game Harness for LLM Evaluation & Playtesting',
    ),
    'llm-evaluation/': t(
      '以狼人殺觀察 LLM 行為與自由討論｜Endless Werewolf',
      'LLM Evaluation in Werewolf: How AI Agents Discuss and Vote | Endless Werewolf',
    ),
    'playtesting/': t(
      '桌遊自動化試玩：比較規則與座位優勢｜Endless Werewolf',
      'Automated Board Game Playtesting with TypeScript | Endless Werewolf',
    ),
  }[route];
  const description = {
    '': t(
      '用開源 TypeScript 多代理桌遊框架，觀察 AI 如何在資訊不完整的環境下討論、合作與投票。重播狼人殺對局，或比較不同規則，為真人試玩做好準備。',
      'Study how LLM agents discuss, bluff and vote in hidden-information board games. Use this open-source TypeScript harness to simulate matches and playtest rules.',
    ),
    'llm-evaluation/': t(
      '透過狼人殺實際對局，觀察 AI 自主發言、等待和改稿。了解私人記憶、虛擬時鐘與配對實驗如何影響模型評測。',
      'Follow a Werewolf replay to study LLM decisions, private memory and open discussion. Learn how to compare models while controlling for seats and timing.',
    ),
    'playtesting/': t(
      '以 Ember Market 示範桌遊自動化試玩。固定出價，只改平手規則，比較座位優勢，並以可重現的模擬檢查遊戲規則及隱藏資訊。',
      'Run a reproducible board game playtest. Compare two tie-breaking rules in Ember Market, then check invariants and hidden information in your own TypeScript plugin.',
    ),
  }[route];
  const schema = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'WebSite',
        '@id': site + '#site',
        url: site,
        name: 'Endless Werewolf',
        inLanguage: ['zh-Hant', 'en'],
      },
      {
        '@type': 'SoftwareSourceCode',
        '@id': site + '#software',
        name: 'Endless Werewolf',
        codeRepository: repo,
        programmingLanguage: 'TypeScript',
        license: `${repo}/blob/master/LICENSE`,
        url: site,
        sameAs: npm,
      },
      {
        '@type': 'WebPage',
        url: canonical,
        name: title,
        description,
        inLanguage: t('zh-Hant', 'en'),
        isPartOf: { '@id': site + '#site' },
        about: { '@id': site + '#software' },
        mentions: { '@id': canonical + '#engineering-notes' },
      },
      { '@id': canonical + '#engineering-notes', ...notesList(notes) },
    ],
  };
  const nav = (href, label, active = false) =>
    `<a href="${href}"${active ? ' aria-current="page"' : ''}>${label}</a>`;
  const guide = (path, label) => nav(home + path, label, route === path);
  const examples = `<section class="examples" aria-label="${t('應用案例', 'Use cases')}">
    <article>
      <div class="eyebrow">${t('LLM 行為觀察', 'LLM behavior')} <i></i> ${t('傳統狼人殺', 'Classic Werewolf')}</div>
      <h2>${t('樂手沒說話，是他的選擇嗎？', 'Did the Musician choose to stay silent?')}</h2>
      <p>${t('第一天，七位 AI 可以自由發言，只有五位成功開口。樂手一句話也沒說，卻投了票。第二天，他怎樣向其他玩家解釋自己的沉默？', 'On day one, seven agents could speak without waiting for a turn. Only five did. The Musician voted without saying a word. How did he explain his silence the next day?')}</p>
      <a href="${classic}">${t('觀看第 016 局 3D 公開重播', 'Watch match #016 in 3D')} →</a>
    </article>
    <article>
      <div class="eyebrow">${t('自動化試玩', 'Automated playtesting')} <i></i> ${t('餘燼市集', 'Ember Market')}</div>
      <h2>${t('每輪都出價相同，誰佔優勢？', 'Who benefits when every bid ties?')}</h2>
      <p>${t('四位腳本玩家每輪都出一枚金幣。固定座位優先時，第一席拿走了全部六件拍品。改成輪流優先，出價不變，分配就變成 2、2、1、1。', 'Four scripted players bid one coin each on six lots. With fixed priority, the first seat won all six. With rotating priority, the same bids split the lots 2–2–1–1.')}</p>
      <a href="${home}playtesting/">${t('重跑規則對照測試', 'Reproduce the rule comparison')} →</a>
    </article>
  </section>`;
  const gallery = `<section id="observe">
    <div class="section-head"><h2>${t('AI 桌遊觀測站', 'AI Board Game Observatory')}</h2><a href="${observe}#library">${t('瀏覽所有對局', 'Browse all replays')} →</a></div>
    <div class="games">${[
      ['classic', t('傳統狼人殺', 'Classic Werewolf'), t('公開重播', 'Public replay')],
      ['onenight', t('一夜狼人殺', 'One Night Werewolf'), t('全知重播', 'Full reveal')],
      ['trpg', t('圖文跑團', 'Illustrated RPG'), t('角色扮演', 'Roleplaying')],
      ['liars-dice', t('大話骰', 'Liar’s Dice'), t('模擬重播', 'Mock replay')],
      ['ember-market', t('餘燼市集', 'Ember Market'), t('模擬重播', 'Mock replay')],
    ]
      .map(
        ([id, name, kind]) => `
      <a class="game-card" href="${observe}#library/${id}"><img alt="" loading="lazy" src="${root}art/${id}.webp"><div class="card-caption"><h3>${name}</h3><div>${kind}</div></div></a>`,
      )
      .join('')}
    </div>
  </section>`;
  const results = `<section class="examples" aria-label="${t('觀察模型', 'Observe agents')}">
    <article><div class="eyebrow">${t('自主討論', 'Open discussion')}</div>
      <h2>${t('誰先開口？誰選擇等待？', 'When do agents speak up?')}</h2>
      <p>${t('每位 AI 都有私人記憶，根據公開對話決定發言或等待。有人提出新線索時，等候中的 AI 可以改寫草稿。', 'Each seat has a private memory. Agents follow public speech, decide whether to respond and can revise a queued draft as the discussion changes.')}</p>
      <a href="${home}llm-evaluation/">${t('了解如何觀察 LLM 行為', 'Study LLM behavior')} →</a>
    </article>
    <article><div class="eyebrow">${t('對局統計', 'Archive statistics')}</div>
      <h2>${t('比較模型表現', 'Compare model results')}</h2>
      <p>${t('比較一夜狼人殺的勝率、Token 用量和模型呼叫次數。統計不含模擬局。角色和座位未經平衡，結果僅描述已收錄的對局，不代表模型排名。', 'Compare win rates, token use and model calls in One Night Werewolf. Mock games are excluded. Roles and seats were not balanced, so these are archive statistics, not a model ranking.')}</p>
      <a href="${observe}#models">${t('查看對局數據', 'Explore the results')} →</a>
    </article>
  </section>`;
  const reading = `<section id="engineering-notes" aria-labelledby="notes-title">
    <div class="section-head">
      <h2 id="notes-title">${t('工程筆記', 'Engineering Notes')}</h2>
      <a href="${archiveURL}" hreflang="en">${t('所有專案文章（英文）', 'All project notes')} ↗</a>
    </div>
    <ol>${notesHTML(notes)}</ol>
  </section>`;
  const start = `<article class="docs" id="install"><div class="eyebrow">@endless-werewolf/core</div>
    <h2>${t('建立第一個實驗', 'Build your first experiment')}</h2>
    <p>${t('核心沒有執行期相依套件。雲端模型需要端點和 API key，Apple Silicon 用戶亦可在本機運行 Qwen3。以下範例使用腳本玩家，示範如何同時決策、重播對局和改變一個行動。', 'The TypeScript core has zero runtime dependencies. Use a hosted model with an API key or run Qwen3 locally on Apple Silicon. This example uses scripted players to demonstrate simultaneous moves, replay and branching.')}</p>
    <pre>npm install @endless-werewolf/core
node node_modules/@endless-werewolf/core/examples/starter-board.mjs</pre>
    <a href="${npm}">npm ↗</a><a href="${sdk}">${t('SDK 文件', 'SDK guide')} ↗</a><a href="${repo}#run-with-real-llms-any-openai-compatible-provider">${t('設定模型', 'Configure a model')} ↗</a><a href="${repo}/blob/master/scripts/LOCAL_MODEL.md">${t('本機 MLX 指南', 'Local MLX guide')} ↗</a><a href="${root}framework.html?lang=${lang}">${t('框架導覽', 'Harness walkthrough')} →</a>
  </article>`;
  const hero = (label, first, second, lead, actions) => `<section id="feature">
    <img class="feature-art" src="${root}art/moonrise.webp" alt="" fetchpriority="high">
    <div class="feature-body">
      <div class="eyebrow tag">${label}</div>
      <h1>${first}<br><span>${second}</span></h1>
      <p>${lead}</p>
      <div class="ctas">${actions}</div>
      <div class="install"><code>npm install @endless-werewolf/core</code><a href="${npm}">npm ↗</a></div>
    </div>
  </section>`;
  let content;
  if (!route) {
    content =
      hero(
        t('開源 TypeScript 多代理框架', 'Open-source TypeScript harness'),
        t('用桌遊測試 AI。', 'Test AI with board games.'),
        t('用 AI 測試桌遊。', 'Test board games with AI.'),
        t(
          '觀察 AI 如何在資訊不完整的環境中合作、欺瞞和決定何時發言。把遊戲規則寫成插件，在真人試玩前比較不同設計。',
          'Observe how LLM agents bluff, cooperate and decide when to speak. Build a game plugin to compare rule variants before human playtesting.',
        ),
        `<a class="btn primary" href="${home}llm-evaluation/">${t('觀察 AI 對局', 'Observe AI agents')} →</a><a class="btn" href="${home}playtesting/">${t('測試桌遊規則', 'Playtest a game')} →</a>`,
      ) +
      examples +
      gallery +
      results;
  } else if (route === 'playtesting/') {
    content =
      hero(
        t('桌遊自動化試玩', 'Automated board game playtesting'),
        t('固定每次出價，', 'Keep the bids fixed.'),
        t('只改一條規則。', 'Change one rule.'),
        t(
          '在餘燼市集，每輪出價最高的人贏得拍品。如果人人都出同一個價，平手規則會讓誰佔優勢？',
          'In Ember Market, the highest bid wins each auction. What happens when everyone offers the same amount? Test two tie-breaks before your next human playtest.',
        ),
        `<a class="btn primary" href="#run">${t('重跑測試', 'Run the test')} ↓</a><a class="btn" href="${observe}#library/ember-market">${t('觀看模擬對局', 'Watch mock games')} →</a>`,
      ) +
      `<article class="docs" id="playtest"><div class="eyebrow">${t('餘燼市集 · 種子 37', 'Ember Market · Seed 37')}</div>
      <h2>${t('哪個座位會拿走最多拍品？', 'Which seat wins the most lots?')}</h2>
      <p>${t('四位腳本玩家連續六輪都出一枚金幣。兩組使用相同座位、拍品及出價，只改平手時的優先次序。下方數字是 A、B、C、D 各席取得的拍品數量，不是最終分數。', 'Four scripted players bid one coin each for six rounds. Both runs use the same seats, lots and bids. Only the priority order changes. These counts are lots won by seats A, B, C and D, not final scores.')}</p>
      <div class="scores"><div>${t('固定優先', 'Fixed priority')}<b>6 · 0 · 0 · 0</b></div><div>${t('輪流優先', 'Rotating priority')}<b>2 · 2 · 1 · 1</b></div></div>
      <p>${t('固定優先時每次都由 A 勝出。遊戲原有的輪流優先規則使六輪的贏家依次為 A、B、C、D、A、B。這個邊界測試展示特定情境下的座位優勢，不能證明整體平衡，也不能取代真人對遊戲樂趣的評價。', 'Fixed priority always favors A here. The game’s original rotating rule gives the lots to A, B, C, D, A, B. This edge case reveals one seat advantage. It cannot establish overall balance or tell you whether the game is fun.')}</p>
      </article>
      <article class="docs" id="run"><h2>${t('在本機重跑對照測試', 'Reproduce the comparison')}</h2>
      <p>${t('需要 Node 22.6+ 和 npm。請使用完整 GitHub 專案，因為 CLI 和遊戲插件不在 npm 核心套件內。這個測試不會呼叫模型。', 'Use Node 22.6+ and npm. The CLI and game plugins are in the repository, not the npm core. The test runs locally without model calls.')}</p>
      <pre>git clone ${repo}.git
cd endless-werewolf
npm ci
npm run build
node --experimental-strip-types docs/examples/tie-test.mjs</pre>
      <a href="${root}examples/tie-test.mjs" download>${t('下載程式', 'Download script')} ↓</a><a href="${repo}/blob/master/games/ember-market/src/index.ts">${t('查看原有規則', 'Read the original rules')} ↗</a>
      </article>
      <article class="docs"><h2>${t('測試自己的規則', 'Test your own rules')}</h2>
      <p>${t('以 TypeScript 實作 BoardGame，定義每席可見的資訊、合法行動和結算方式。以 invariants 檢查資源守恆等規則，再用 varyHidden 改變對手的私人資料，檢查本席可見內容有否意外改變。', 'Implement a TypeScript BoardGame plugin with seat observations, legal moves and resolution rules. Add invariants such as coin conservation. With varyHidden, change an opponent’s secret and check whether the current seat’s view changes unexpectedly.')}</p>
      <p>${t('以下 CLI 指令用於檢查內建遊戲的規則，與上面的固定出價測試不同。自訂插件可直接使用 verifyGame()。', 'These CLI commands exercise the bundled rule sets, not the fixed-bid comparison. Use verifyGame() directly for custom plugins.')}</p>
      <pre>npm run endless-werewolf -- verify ember-market --seeds 1000 --players 4
npm run endless-werewolf -- verify liars-dice --seeds 1000 --players 4</pre>
      <a href="${repo}#write-or-verify-a-game-plugin">${t('編寫遊戲插件', 'Write a game plugin')} ↗</a>
      <a href="https://shawt.im/notes/canary-testing-multi-agent-visibility/" hreflang="en">${t('如何測試玩家之間的資訊隔離（英文）', 'How to test hidden information across seats')} ↗</a></article>`;
  } else {
    content =
      hero(
        t('LLM 行為觀察與評測', 'LLM behavior & evaluation'),
        t('保持沉默，', 'Was silence'),
        t('是自己的選擇嗎？', 'a choice?'),
        t(
          '傳統狼人殺第 016 局，樂手第一天沒發言，卻投了掌櫃一票。第二天，他解釋自己本來想說話。從公開紀錄可以推斷甚麼？',
          'In Classic Werewolf #016 the Musician voted against the Innkeeper without speaking. On day two he said he had tried to speak. What can the public record tell us?',
        ),
        `<a class="btn primary" href="${classic}">${t('觀看 3D 公開重播', 'Watch in 3D')} →</a><a class="btn" href="${root}2d.html?lang=${lang}&amp;game=classic_000016">${t('閱讀公開對話', 'Read the debate')} →</a>`,
      ) +
      `<article class="docs"><div class="eyebrow">runLive() · ${t('自由討論', 'Open discussion')}</div>
      <h2>${t('同一場討論，各自決定何時發言', 'One discussion, independent decisions')}</h2>
      <p>${t('七位倖存者中，只有五位在第一天成功發言。每位 AI 各自掌握私人記憶，接收公開發言後可自行決定開口或繼續聆聽，不必等待主持人點名。新發言、被提及或計時器都可以觸發下一次判斷。', 'Only five of the seven survivors spoke on day one. Each agent has private memory and can choose to speak or keep listening without waiting for a turn. A new public statement, a mention or a timer can trigger another decision.')}</p>
      <p>${t('虛擬時鐘會計入模型回應延遲和發言時間。其他玩家發言期間，等候中的 AI 有機會改寫或撤回草稿。發言也可能趕不上限時。僅憑公開紀錄，無法判斷沉默是否出於策略。', 'The virtual clock accounts for model latency and speaking time. A queued speaker can revise or withdraw a draft after relevant news. A draft may also miss the deadline. Silence alone does not reveal intent.')}</p>
      <a href="${night}">${t('比較一夜狼人殺第 009 局 · 全知重播', 'Compare One Night #009 · Full reveal')} →</a>
      <a href="https://shawt.im/notes/event-driven-open-floor-multi-agent-debate/" hreflang="en">${t('樂手為何沉默？深入了解討論排程（英文）', 'Why the Musician missed the floor: inside the scheduler')} ↗</a></article>
      <article class="docs"><h2>${t('設計可比較的實驗', 'Compare runs, not just winners')}</h2>
      <p>${t('想研究回應速度的影響？保持模型、規則與提示不變，比較實測延遲和固定虛擬思考時間。兩組使用相同種子，跨局輪換座位，記錄各席發言次數、被截停次數及投票結果。這是建議的實驗設計，不是已得出的結論。', 'Does model speed affect who gets heard? Hold the models, rules and prompts fixed. Compare measured latency against a fixed virtual decision time on matched seeds. Rotate seats across games and track speeches, cutoffs and votes. This is a suggested experiment, not a finding.')}</p>
      <p>${t('在完整專案中設定本機模型或雲端模型及其 API key，於其中一組加入下列選項。它只固定虛擬決策延遲，不保證發言次數或費用相同。不要公開原始事件、私人筆記或模型錄帶。', 'Configure a local model or a hosted endpoint with an API key in a checkout. Add this option to one arm of a Werewolf run or tournament. It fixes virtual decision latency, not speech counts or costs. Keep raw events, private notes and provider recordings private.')}</p>
      <pre>--fixed-think-ms 2000</pre>
      <a href="${observe}#models">${t('查看對局統計，並非受控排名', 'Explore archive statistics, not a controlled ranking')} →</a><a href="${repo}/blob/master/SECURITY.md">${t('分享資料須知', 'Sharing guidelines')} ↗</a></article>` +
      `<article class="docs"><div class="eyebrow">MLX · Qwen3-1.7B</div>
      <h2>${t('遊戲結束，模型就算成功了嗎？', 'Did the model actually play?')}</h2>
      <p>${t('在一次 Apple M4 測試中，一夜狼人殺順利結算，但 32 次行動全部由框架的預設機制代為處理。評估小型模型時，應把成功決策、無效工具呼叫和代替行動分開統計。這是單次試跑，並非勝率比較。', 'In one Apple M4 run, One Night Werewolf finished even though the harness supplied fallback actions for all 32 decisions. Count accepted decisions, invalid tool calls and fallbacks separately. This was a single smoke test, not a win-rate comparison.')}</p>
      <a href="https://shawt.im/notes/running-qwen3-1-7b-local-mlx-multi-agent-werewolf/" hreflang="en">${t('閱讀本機模型實驗筆記（英文）', 'Read the local MLX experiment')} ↗</a>
      <a href="${repo}/blob/master/research/local-model/reports/qwen3-1.7b-mlx-baseline.md">${t('查看基準測試報告', 'Inspect the baseline results')} ↗</a></article>` +
      gallery;
  }
  return `<!doctype html>
<!-- Generated by scripts/build_landing.mjs. Edit the generator, not this file. -->
<html lang="${t('zh-Hant', 'en')}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <title>${escape(title)}</title>
  <meta name="description" content="${escape(description)}">
  <link rel="canonical" href="${canonical}">
  <link rel="alternate" hreflang="zh-Hant" href="${site}${route}">
  <link rel="alternate" hreflang="en" href="${site}en/${route}">
  <link rel="alternate" hreflang="x-default" href="${site}${route}">
  <link rel="alternate" type="application/feed+json" title="ShawTim Engineering Notes (all projects)" href="${feedURL}">
  <meta property="og:type" content="website">
  <meta property="og:site_name" content="Endless Werewolf">
  <meta property="og:locale" content="${t('zh_HK', 'en_US')}">
  <meta property="og:url" content="${canonical}">
  <meta property="og:title" content="${escape(title)}">
  <meta property="og:description" content="${escape(description)}">
  <meta property="og:image" content="${image}">
  <meta property="og:image:width" content="1200">
  <meta property="og:image:height" content="630">
  <meta property="og:image:alt" content="${t('用桌遊測試 AI，用 AI 測試桌遊。', 'Test AI with board games. Test board games with AI.')}">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${escape(title)}">
  <meta name="twitter:description" content="${escape(description)}">
  <meta name="twitter:image" content="${image}">
  <meta name="theme-color" content="#0b1017">
  <script type="application/ld+json" id="page-data">${JSON.stringify(schema).replaceAll('<', '\\u003c')}</script>
  <script type="module" src="${root}engineering-notes.js?v=1"></script>${
    route
      ? ''
      : `
  <script src="${root}landing.js"></script>`
  }
  <link rel="icon" href="${root}favicon.ico">
  <link rel="apple-touch-icon" href="${root}apple-touch-icon.png">
  <link rel="preload" href="${root}art/moonrise.webp" as="image">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Cormorant+Garamond:wght@600;700&amp;family=Inter:wght@400;500;600;700&amp;family=Noto+Serif+TC:wght@600;700&amp;display=swap" media="print" onload="this.media='all'">
  <link rel="stylesheet" href="${root}observatory.css?v=3">
  <link rel="stylesheet" href="${root}landing.css?v=2">
</head>
<body>
  <a class="skip" href="#main">${t('跳至主要內容', 'Skip to content')}</a>
  <header id="bar"><div class="wrap mast">
    <a class="brand" href="${home}">${logo}<span>Endless Werewolf<small>MULTI-AGENT HARNESS</small></span></a>
    <nav aria-label="${t('主選單', 'Primary')}">
      ${guide('', t('框架', 'Harness'))}
      ${nav(observe, t('觀測站', 'Observatory'))}
      ${guide('llm-evaluation/', t('行為觀察', 'LLM studies'))}
      ${guide('playtesting/', t('桌遊試玩', 'Playtesting'))}
      <a class="notes-link" href="${archiveURL}" hreflang="en" aria-label="${t('Endless Werewolf 工程筆記（英文）', 'Endless Werewolf Engineering Notes')}">${t('工程筆記', '<span>Engineering</span> Notes')} ↗</a>
      ${nav(sdk, t('文件', 'Docs') + ' ↗')}
    </nav>
    <div class="utility"><a id="repo" href="${repo}">GitHub ↗</a><a id="lang" href="${root}${en ? '' : 'en/'}${route}" hreflang="${t('en', 'zh-Hant')}">${t('EN', '繁中')}</a></div>
  </div></header>
  <main class="wrap" id="main" tabindex="-1">${content}
  ${reading}
  ${start}</main>
  <footer class="wrap"><span>ENDLESS WEREWOLF</span><a href="${root}framework.html?lang=${lang}">${t('框架導覽', 'Harness walkthrough')}</a><a href="${repo}/blob/master/SECURITY.md">${t('安全與私隱', 'Security & privacy')} ↗</a></footer>
</body>
</html>
`;
}

function emit(name, content) {
  const file = fileURLToPath(new URL(`../docs/${name}`, import.meta.url));
  if (process.argv.includes('--check')) {
    if (readFileSync(file, 'utf8') !== content) throw new Error(`Stale ${name}. Run npm run build:landing.`);
  } else {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, content);
  }
}

if (refresh && !process.argv.includes('--check')) {
  writeFileSync(snapshot, JSON.stringify(notes, null, 2) + '\n');
}
const pages = [];
for (const route of routes) {
  for (const en of [false, true]) {
    const path = (en ? 'en/' : '') + route;
    emit(path + 'index.html', page(route, en));
    pages.push(path);
  }
}
pages.push('observatory.html', 'framework.html', '2d.html', '3d.html');
emit(
  'sitemap.xml',
  `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${pages.map((path) => `  <url><loc>${site}${path}</loc></url>`).join('\n')}
</urlset>
`,
);
