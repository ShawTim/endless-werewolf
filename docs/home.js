// Endless Werewolf — Tabletop Collector's Homepage Controller
// Preserves legacy /?game=... links by redirecting directly to ./2d.html.

const initialUrl = new URL(location.href);
if (initialUrl.searchParams.has('game')) {
  location.replace(`./2d.html${initialUrl.search}${initialUrl.hash}`);
}

const $ = (id) => document.getElementById(id);
const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'];

const state = {
  zh: initialUrl.searchParams.get('lang') !== 'en',
  view: 'gm',
  castTab: 'classic',
  archiveFilter: 'all',
  archiveExpanded: false,
  cmdTab: 'mock',
  games: [],
  classicCast: [],
  oneNightCast: [],
  trpgCast: [],
  latestClassicReport: null,
  latestClassicId: null,
};

const I18N = {
  zh: {
    pageTitle: 'Endless Werewolf｜多代理桌遊框架導覽',
    brandSub: 'TABLETOP AGENT HARNESS',
    navIsolation: '發牌隔離',
    navArenas: '遊戲實例',
    navExcerpt: '牌桌紀要',
    navArch: '盒內機制',
    navCast: '角色牌組',
    navArchive: '對局名錄',
    notesLink: '工程筆記 ↗',
    nav2d: '2D 戰報',
    nav3d: '3D 圓桌',
    heroKicker: 'BOARD GAME AGENT HARNESS · @ENDLESS-WEREWOLF/CORE',
    heroTitle: '同一張桌，<br><em>每位 AI 看見甚麼？</em>',
    heroLead: '<code>@endless-werewolf/core</code> 是開源 TypeScript 多代理桌遊框架。設定每席的私人記憶與共享資訊，觀察 AI 如何在公開討論中決定發言或等待，或在真人試玩前比較不同規則。',
    heroCta2d: '觀察 AI 決策',
    heroCta3d: '比較桌遊規則',
    statGamesLabel: 'RECORDED MATCHES · 公開對局',
    statSplitLabel: 'CLASSIC / ONE NIGHT / TRPG · 局數',
    statDepsLabel: 'RUNTIME DEPS · 核心外部依賴',
    statAutoLabel: 'GAME PLUGINS · 遊戲插件',
    isoKicker: 'PRIVATE HANDS & VISIBILITY',
    isoTitle: '同一張牌桌，四種手牌視角。',
    isoDesc: '桌遊引擎最核心的規則，是讓每位玩家<strong>只看到自己的底牌與公開桌面</strong>。切換下方座位視角，感受 <code>@endless-werewolf/core</code> 如何將不屬於該座位的私密事件直接蓋牌隔離，並由 <code>findLeaks()</code> 金絲雀測試檢查跨席洩漏。',
    viewGm: '裁判上帝視角',
    viewSeer: '預言家手牌',
    viewPack: '狼人密談',
    viewPublic: '公開桌面',
    arenasKicker: 'ON THE TABLE',
    arenasTitle: '同一套框架，兩種狼人殺玩法',
    arenasDesc: '五款示範遊戲使用同一套框架。除了以下兩種狼人殺，還有圖文跑團、大話骰和秘密競價遊戲「餘燼市集」。',
    classicMeta: 'EDITION I · 8 PLAYERS · MULTI-NIGHT',
    classicTitle: '傳統狼人殺 · Classic Werewolf',
    classicBody: '八位 AI，兩名狼人、一位預言家和五位村民。夜間狼人密談，預言家私下查驗。白天各席自行決定發言或等待，最後同時投票。公開重播不揭露個人身份。',
    classicSpecs: [
      ['座位配置', '2 狼 · 1 預言家 · 5 村民'],
      ['討論機制', '事件驅動搶話與重審'],
      ['公開戰報', '隱藏個人身份'],
      ['檢視方式', '2D 戰報與 3D 圓桌'],
    ],
    ctaLatestClassic: '翻開最新經典戰報 (2D)',
    oneNightMeta: 'EDITION II · 6 PLAYERS · SINGLE NIGHT',
    oneNightTitle: '一夜狼人殺 · One Night Werewolf',
    oneNightBody: '六枚玩家徽章配三張中央暗牌，涵蓋預言家、強盜、搗蛋鬼、皮匠、爪牙與失眠者。單一夜晚內牌面悄然對調，白天在倒數沙漏下展開立場對質與懷疑度追蹤，最後一票定生死。支援 2D 紀要與 Three.js 3D 圓桌雙重播。',
    ctaLatest3d: '3D 全知重播',
    ctaLatestOn2d: '閱讀 2D 戰報',
    excerptKicker: 'TABLE CHRONICLE · UNEDITED',
    excerptTitle: '牌桌上的真實對白',
    excerptDesc: '以下為已收錄對局的開場發言。遊戲以英語傳遞公開對話，並提供繁體中文版本方便閱讀。',
    excerptCta: '從第 1 步重播此局',
    archKicker: 'INSIDE THE BOX · CORE HARNESS',
    archTitle: '六大桌遊裁判與代理機制',
    archDesc: '遊戲插件定義規則和可見資訊。<code>@endless-werewolf/core</code> 負責提供工具、分發事件、安排自由討論及記錄模型回應。',
    castKicker: 'CHARACTER DECK',
    castTitle: '三套雙語稱號角色牌組',
    castTabClassic: '傳統狼人殺 · VIII',
    castTabOneNight: '一夜狼人殺 · VI',
    castTabTrpg: '圖文跑團 TRPG · IV',
    castDesc: '每張角色牌透過框架層 <code>SeatSpec.persona</code> 決定說話節奏與盤邏輯的習慣——只塑造性格語氣，絕不暗示或洩漏底牌陣營。',
    archiveKicker: 'TOURNAMENT SCOREPAD',
    archiveTitle: '已收錄對局',
    filterAll: '全部',
    filterClassic: '傳統狼人殺',
    filterOneNight: '一夜狼人殺',
    filterTrpg: '圖文 TRPG',
    qsKicker: 'SET UP YOUR TABLE',
    qsTitle: '測試規則，<br>或接入你的模型',
    qsDesc: '在 GitHub 專案根目錄使用 Node 22.6+ 和 npm 執行以下指令。模擬對局使用測試玩家。真實 LLM 對局需要在 <code>.env</code> 設定相容的模型端點、模型名稱及 API key。',
    qsCoreDocs: '@endless-werewolf/core 文件',
    qsRepo: 'GitHub 原始碼',
    cmdMock: 'OFFLINE MOCK',
    cmdLive: 'LIVE MODELS',
    cmdTrpg: 'TRPG + IMAGE',
    copyBtn: '複製',
    copiedBtn: '已複製',
    footerTagline: '開源桌遊多代理框架 · 傳統版為公開戰報，一夜版存檔包含底牌與決策紀錄',
    gamesCountUnit: '局存檔',
    open2d: '2D 戰報 →',
    open3d: '3D 圓桌 ↗',
    showMore: (n) => `展開全部 ${n} 局`,
    showLess: '收合列表',
    noArchive: '暫無符合條件的對局。',
    classicLedgerDetail: '8 位 AI · 公開重播',
    logLines: (n) => `${n} 則紀錄`,
    dawnDied: (name) => `第 1 日天亮 · ${name} 倒牌`,
    dawnPeace: '第 1 日天亮 · 平安夜',
    sealedLabel: 'SEALED · 蓋牌隔離',
    visibleLabel: 'DEALT · 可見',
    outcomes: {
      village_win: '村民勝',
      werewolf_win: '狼人勝',
      tanner_win: '皮匠勝',
      village_win_no_wolf: '村民勝（無狼）',
      no_team_win: '無隊勝',
      victory: '冒險凱旋',
      defeat: '探險覆沒',
      cliffhanger: '未完待續',
    },
    invariants: [
      { code: 'CAPABILITY TOOLS', title: '按回合授予合法動作', body: '工具按每一步行動動態發放。村民永遠摸不到預言家查驗卡；預算最後一步強制只能出結束牌。' },
      { code: 'findLeaks()', title: '手牌隔離檢查', body: '每條事件皆帶 public / gm / [seat] 標籤。金絲雀測試檢查其他座位的紀錄是否出現不應收到的標記。' },
      { code: 'runLive()', title: '實時搶話與沙漏時鐘', body: '按模型真實延遲推進虛擬牌桌時鐘，取代呆板輪流發言；支援插話排隊、被點名喚醒與草稿撤回。' },
      { code: 'SCHEMA REPAIR', title: '裁判即時退回違規出牌', body: '所有工具參數經型別驗證；不合法目標、語種違規或重複發言即時退回模型重出，耗盡方顯式降級。' },
      { code: 'cassette.jsonl', title: '模型回應錄製及重播', body: '--record 儲存模型回應與延遲；嚴格重播會核對請求摘要，不符時中止。' },
      { code: 'WILSON + BRIER', title: '錦標賽評測與消融對照', body: '內建輪換座位錦標賽、勝率 95% Wilson 信賴區間、懷疑度 Brier 校準與同種子消融對照。' },
    ],
  },
  en: {
    pageTitle: 'Inside the Multi-Agent Board Game Harness | Endless Werewolf',
    brandSub: 'TABLETOP AGENT HARNESS',
    navIsolation: 'Private Hands',
    navArenas: 'Games',
    navExcerpt: 'Chronicle',
    navArch: 'Mechanics',
    navCast: 'Deck',
    navArchive: 'Scorepad',
    notesLink: 'Engineering Notes ↗',
    nav2d: '2D Log',
    nav3d: '3D Table',
    heroKicker: 'BOARD GAME AGENT HARNESS · @ENDLESS-WEREWOLF/CORE',
    heroTitle: 'One shared table.<br><em>What can each agent see?</em>',
    heroLead: 'Use <code>@endless-werewolf/core</code> to give each agent a private view of a shared game. Study when agents speak or stay silent, then playtest changes to the rules. The TypeScript core has no runtime dependencies.',
    heroCta2d: 'Study LLM behavior',
    heroCta3d: 'Playtest a game',
    statGamesLabel: 'RECORDED MATCHES',
    statSplitLabel: 'CLASSIC / ONE NIGHT / TRPG',
    statDepsLabel: 'RUNTIME DEPENDENCIES',
    statAutoLabel: 'GAME PLUGINS',
    isoKicker: 'PRIVATE HANDS & VISIBILITY',
    isoTitle: 'One board. Four private hands.',
    isoDesc: 'Each seat should receive only its authorized information. Here each player <strong>sees only their own hand and the public table</strong>. Switch seat perspectives below to watch <code>@endless-werewolf/core</code> flip unauthorized events face-down—checked with <code>findLeaks()</code> canaries.',
    viewGm: 'Referee / God View',
    viewSeer: 'Seer Hand',
    viewPack: 'Wolf Pack',
    viewPublic: 'Public Table',
    arenasKicker: 'ON THE TABLE',
    arenasTitle: 'One harness, two ways to play Werewolf',
    arenasDesc: 'The two Werewolf games below share a harness with three other plugins: an illustrated RPG, Liar’s Dice and Ember Market, a sealed-bid auction.',
    classicMeta: 'EDITION I · 8 PLAYERS · MULTI-NIGHT',
    classicTitle: 'Classic Werewolf',
    classicBody: 'Two wolves, one Seer and five villagers play across multiple nights. Agents confer privately at night and decide when to speak during the public debate. Ballots are revealed together. Classic replays never show individual roles.',
    classicSpecs: [
      ['Composition', '2 Wolves · 1 Seer · 5 Villagers'],
      ['Debate Clock', 'Event-driven open floor & review'],
      ['Public Log', 'Individual roles hidden'],
      ['Viewer', '2D reader & 3D table'],
    ],
    ctaLatestClassic: 'Open Latest Classic Match (2D)',
    oneNightMeta: 'EDITION II · 6 PLAYERS · SINGLE NIGHT',
    oneNightTitle: 'One Night Werewolf',
    oneNightBody: 'Six character medallions and three face-down center cards spanning Seer, Robber, Troublemaker, Tanner, Minion, and Insomniac. Cards shift silently in one night before high-pressure debate and a single decisive ballot—viewable in 2D and on a Three.js 3D round table.',
    ctaLatest3d: '3D full reveal',
    ctaLatestOn2d: 'Read 2D Log',
    excerptKicker: 'TABLE CHRONICLE · UNEDITED',
    excerptTitle: 'Unedited voices from the table',
    excerptDesc: 'Read opening remarks from a recorded game. The agents share their public speech in English; Traditional Chinese is available for readers.',
    excerptCta: 'Replay this match from step 1',
    archKicker: 'INSIDE THE BOX · CORE HARNESS',
    archTitle: 'Six tabletop referee & agent mechanics',
    archDesc: 'Plugins define the rules and what each seat can see. <code>@endless-werewolf/core</code> provides the tools, distributes events, schedules open discussion and records model responses.',
    castKicker: 'CHARACTER DECK',
    castTitle: 'Three bilingual titled character decks',
    castTabClassic: 'Classic · VIII',
    castTabOneNight: 'One Night · VI',
    castTabTrpg: 'Illustrated TRPG · IV',
    castDesc: 'Each character card injects speaking cadence and deduction habits through harness-level <code>SeatSpec.persona</code>—shaping voice without ever hinting at hidden alignments.',
    archiveKicker: 'TOURNAMENT SCOREPAD',
    archiveTitle: 'Recorded matches',
    filterAll: 'All',
    filterClassic: 'Classic',
    filterOneNight: 'One Night',
    filterTrpg: 'TRPG',
    qsKicker: 'SET UP YOUR TABLE',
    qsTitle: 'Test the rules<br>or connect your models',
    qsDesc: 'Run these commands from a checkout with Node 22.6+ and npm. Mock games use test players. For live LLM play, configure an OpenAI-compatible endpoint, model name and API key in <code>.env</code>.',
    qsCoreDocs: '@endless-werewolf/core Docs',
    qsRepo: 'GitHub Repository',
    cmdMock: 'OFFLINE MOCK',
    cmdLive: 'LIVE MODELS',
    cmdTrpg: 'TRPG + IMAGE',
    copyBtn: 'Copy',
    copiedBtn: 'Copied',
    footerTagline: 'Classic uses public reports. One Night archives reveal cards and recorded decisions.',
    gamesCountUnit: 'archived',
    open2d: '2D Log →',
    open3d: '3D Table ↗',
    showMore: (n) => `Show all ${n} matches`,
    showLess: 'Show fewer',
    noArchive: 'No matching games found.',
    classicLedgerDetail: '8 AI seats · Public replay',
    logLines: (n) => `${n} log lines`,
    dawnDied: (name) => `Day 1 Dawn · ${name} eliminated`,
    dawnPeace: 'Day 1 Dawn · Peaceful night',
    sealedLabel: 'SEALED · FACE DOWN',
    visibleLabel: 'DEALT · VISIBLE',
    outcomes: {
      village_win: 'Village Win',
      werewolf_win: 'Werewolf Win',
      tanner_win: 'Tanner Win',
      village_win_no_wolf: 'Village Win (No Wolf)',
      no_team_win: 'No Team Win',
      victory: 'Expedition Victory',
      defeat: 'Expedition Defeated',
      cliffhanger: 'Cliffhanger',
    },
    invariants: [
      { code: 'CAPABILITY TOOLS', title: 'Turn-Scoped Legal Moves', body: 'Tools are dealt per act. Villagers never see seer inspection cards; on the final budget step, only turn-ending actions are offered.' },
      { code: 'findLeaks()', title: 'Seat Visibility Checks', body: 'Every event carries visibility: public | gm | [seat]. Canary tests look for seat-specific markers in other players’ transcripts.' },
      { code: 'runLive()', title: 'Open-Floor Debate Clock', body: 'Replaces rigid turns with a virtual clock driven by measured model latency, supporting interruptions, FIFO queueing, and draft withdrawal.' },
      { code: 'SCHEMA REPAIR', title: 'Referee Self-Correction', body: 'Every tool move is schema-validated; illegal targets or rule violations bounce back to the model to self-repair before explicit fallback.' },
      { code: 'cassette.jsonl', title: 'Strict Provider Replay', body: '--record stores completions and timing. Strict --replay checks request digests and stops on drift.' },
      { code: 'WILSON + BRIER', title: 'Tournament Eval & Ablations', body: 'Built-in seat-rotated tournaments, 95% Wilson win-rate intervals, suspicion Brier calibration, and paired same-seed ablations.' },
    ],
  },
};

const DEAL_VIEWS = {
  gm: {
    pill: 'visibility: "gm"',
    caption: {
      zh: '裁判上帝視角（僅本地 CLI inspect 與審計）：桌上全部四張牌面朝上，清楚看見每一步私密行動與公開發言。',
      en: 'Referee God View (local CLI inspect & audit): all four table cards lie face-up, exposing private actions and public floor alike.',
    },
    visible: { seer: true, pack: true, public: true, gm: true },
  },
  seer: {
    pill: 'visibility: ["seat_1"]',
    caption: {
      zh: '預言家手牌視角：僅翻開自己的查驗結果與公開發言；狼人密談與系統底牌蓋牌隔離，從未寫入上下文。',
      en: 'Seer Hand: only your own inspection and public speech are face-up; wolf whispers and referee ledger remain face-down and isolated.',
    },
    visible: { seer: true, pack: false, public: true, gm: false },
  },
  pack: {
    pill: 'visibility: ["seat_3","seat_5"]',
    caption: {
      zh: '狼人陣營視角：僅看見彼此夜間密談與公開桌面；預言家查驗了誰、查出什麼完全蓋牌。',
      en: 'Wolf Pack: wolves share their private night note and the public floor, while Seer inspections stay sealed face-down.',
    },
    visible: { seer: false, pack: true, public: true, gm: false },
  },
  public: {
    pill: 'visibility: "public"',
    caption: {
      zh: '公開桌面視角（2D 戰報預設）：三張私密事件卡全部翻面蓋牌，只保留公開發言與揭曉票型。',
      en: 'Public Table (2D reader default): all three private event cards flip face-down, leaving only aired public speeches and ballots.',
    },
    visible: { seer: false, pack: false, public: true, gm: false },
  },
};

const DEAL_CARDS = [
  {
    key: 'seer',
    numeral: 'I',
    suitZh: '預言家密查',
    suitEn: 'SEER INSPECT',
    dot: 'dot-seer',
    scope: '["seat_1"]',
    titleZh: '夜間查驗：賭徒',
    titleEn: 'Night Peek: Gambler',
    bodyZh: '督察於夜幕下翻開三號座位的身分牌——牌面顯示「狼人」。此結果只交付給 seat_1。',
    bodyEn: 'Under nightfall, The Inspector peeks at Seat III — the card reveals Werewolf. Delivered to seat_1 only.',
    sealedZh: '非預言家座位無法查看',
    sealedEn: 'Isolated from non-Seer seats',
  },
  {
    key: 'pack',
    numeral: 'II',
    suitZh: '狼人密談',
    suitEn: 'PACK WHISPER',
    dot: 'dot-pack',
    scope: '["seat_3","seat_5"]',
    titleZh: '夜半協議獵殺',
    titleEn: 'Pack Hunt Note',
    bodyZh: '賭徒低聲傳遞紙條給工程師：「今晚先帶走最愛追問細節的記者，天亮再把節奏推給掌櫃。」',
    bodyEn: 'The Gambler passes a note to The Engineer: "Hunt The Reporter tonight; steer daylight toward The Innkeeper."',
    sealedZh: '非狼人陣營無法查看',
    sealedEn: 'Isolated from village seats',
  },
  {
    key: 'public',
    numeral: 'III',
    suitZh: '公開桌面',
    suitEn: 'PUBLIC FLOOR',
    dot: 'dot-public',
    scope: 'public',
    titleZh: '天亮公開發言',
    titleEn: 'Daylight Speech',
    bodyZh: '掌櫃敲了敲桌面：「記者昨晚倒牌了。在互相指認之前，先聽聽各位的第一印象。」',
    bodyEn: 'The Innkeeper taps the table: "The Reporter fell last night. Before fingers point, let us hear first impressions."',
    sealedZh: '',
    sealedEn: '',
  },
  {
    key: 'gm',
    numeral: 'IV',
    suitZh: '裁判底帳',
    suitEn: 'REFEREE LEDGER',
    dot: 'dot-gm',
    scope: 'gm',
    titleZh: '金絲雀防洩漏審計',
    titleEn: 'Canary Leak Audit',
    bodyZh: '系統向八個座位注入獨立金絲雀密鑰並掃描全部輸入記錄：跨席資訊洩漏數 = 0。',
    bodyEn: 'Unique canary tokens injected per seat across all eight transcripts: cross-seat information leaks = 0.',
    sealedZh: '僅裁判與本地審計可見',
    sealedEn: 'Referee & local audit only',
  },
];

const CODE_SNIPPETS = {
  mock: `# Build @endless-werewolf/core and run the offline tests
npm ci && npm run check

# Compare tie-breaks, then simulate a game with test players
node --experimental-strip-types docs/examples/tie-test.mjs
npm run endless-werewolf -- run classic-werewolf --mock --seed 7
npm run endless-werewolf -- run one-night-werewolf --mock --seed 7`,
  live: `# Verify connectivity & tool calling for any OpenAI-compatible .env provider
npm run endless-werewolf -- probe

# Deal real-LLM bilingual games, inspect a seat's private hand, and replay offline
npm run endless-werewolf -- run classic-werewolf --inline-bilingual --seed 7 --record --out /tmp/archive
npm run endless-werewolf -- inspect /tmp/archive/classic_000001/events.jsonl --seat 2
npm run endless-werewolf -- run classic-werewolf --inline-bilingual --seed 7 --replay /tmp/archive/classic_000001/cassette.jsonl`,
  trpg: `# 4-seat TRPG + bundled offline SVG collector-plate script
npm run endless-werewolf -- run trpg --mock --inline-bilingual \\
  --seed 7 --image-cmd "node scripts/trpg-image-script.mjs --plate" \\
  --out /tmp/archive

# Or plug in any external image script (stdin JSON -> scenes/*.webp)
# IMAGE_API_URL=... IMAGE_API_KEY=... \\
#   npm run endless-werewolf -- run trpg --inline-bilingual \\
#   --image-cmd "node scripts/trpg-image-script.mjs"`,
};

function t(key) {
  return (state.zh ? I18N.zh : I18N.en)[key];
}

function langParam() {
  return state.zh ? 'zh' : 'en';
}

function gameNumber(id) {
  return Number(String(id || '').replace(/\D+/g, '')) || 0;
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

function isClassic(game) {
  return game.game === 'classic-werewolf';
}

function isTrpg(game) {
  return game.game === 'trpg';
}

function isOneNight(game) {
  return !isClassic(game) && !isTrpg(game);
}

function castLookup(name) {
  return state.classicCast.find((c) => c.name === name || c.name_en === name)
    || state.oneNightCast.find((c) => c.name === name || c.name_en === name)
    || null;
}

function renderI18n() {
  document.documentElement.lang = state.zh ? 'zh-Hant' : 'en';
  document.title = t('pageTitle');
  $('lang-toggle').textContent = state.zh ? 'EN' : '中文';

  for (const el of document.querySelectorAll('[data-i18n]')) {
    const val = t(el.dataset.i18n);
    if (typeof val !== 'string') continue;
    if (val.includes('<')) el.innerHTML = val;
    else el.textContent = val;
  }

  const lp = `?lang=${langParam()}`;
  const home = state.zh ? './' : './en/';
  document.querySelector('.wordmark').href = home;
  $('top-2d').href = `./2d.html${lp}`;
  $('top-3d').href = `./3d.html${lp}`;
  $('study-link').href = home + 'llm-evaluation/';
  $('test-link').href = home + 'playtesting/';
  $('foot-2d').href = `./2d.html${lp}`;
  $('foot-3d').href = `./3d.html${lp}`;

  const specsEl = $('classic-specs');
  specsEl.innerHTML = '';
  for (const [label, value] of t('classicSpecs')) {
    const wrap = document.createElement('div');
    wrap.innerHTML = `<dt>${label}</dt><dd>${value}</dd>`;
    specsEl.appendChild(wrap);
  }

  const invGrid = $('invariants-grid');
  invGrid.innerHTML = '';
  t('invariants').forEach((inv, idx) => {
    const cell = document.createElement('article');
    cell.className = 'component-cell';
    cell.innerHTML = `
      <div class="component-top">
        <span class="component-idx">${pad2(idx + 1)}</span>
        <span class="component-code">${inv.code}</span>
      </div>
      <h3>${inv.title}</h3>
      <p>${inv.body}</p>
    `;
    invGrid.appendChild(cell);
  });

  buildDealCards();
  updateDealState();
  renderStatsAndModes();
  renderExcerpt();
  renderCast();
  renderArchive();
  renderCode();
}

function buildDealCards() {
  const grid = $('card-deal-grid');
  grid.innerHTML = '';
  for (const c of DEAL_CARDS) {
    const slot = document.createElement('div');
    slot.className = 'tarot-slot';
    slot.innerHTML = `
      <div class="tarot-card" data-card-key="${c.key}">
        <div class="tarot-face tarot-front">
          <div class="tarot-front-inner">
            <div class="tarot-suit-row">
              <span class="tarot-suit"><span class="dot ${c.dot}" aria-hidden="true"></span>${state.zh ? c.suitZh : c.suitEn}</span>
              <span class="tarot-numeral">${c.numeral}</span>
            </div>
            <h3 class="tarot-heading">${state.zh ? c.titleZh : c.titleEn}</h3>
            <p class="tarot-body">${state.zh ? c.bodyZh : c.bodyEn}</p>
            <div class="tarot-foot">
              <span>${c.scope}</span>
              <span>${t('visibleLabel')}</span>
            </div>
          </div>
        </div>
        <div class="tarot-face tarot-back" aria-label="${t('sealedLabel')}">
          <div class="tarot-sealed-stamp">
            <strong>${t('sealedLabel')}</strong>
            <span>${state.zh ? c.sealedZh : c.sealedEn}</span>
          </div>
        </div>
      </div>
    `;
    grid.appendChild(slot);
  }
}

function updateDealState() {
  const cfg = DEAL_VIEWS[state.view];
  $('sandbox-vis-pill').textContent = cfg.pill;
  $('sandbox-caption').textContent = state.zh ? cfg.caption.zh : cfg.caption.en;

  document.querySelectorAll('.tarot-card').forEach((card) => {
    const key = card.dataset.cardKey;
    const isVisible = Boolean(cfg.visible[key]);
    card.classList.toggle('is-sealed', !isVisible);
  });
}

function renderStatsAndModes() {
  const total = state.games.length;
  const classicGames = state.games.filter(isClassic);
  const oneNightGames = state.games.filter(isOneNight);
  const trpgGames = state.games.filter(isTrpg);

  $('stat-total').textContent = total ? pad2(total) : '—';
  $('stat-split').textContent = total
    ? (trpgGames.length
        ? `${pad2(classicGames.length)} / ${pad2(oneNightGames.length)} / ${pad2(trpgGames.length)}`
        : `${pad2(classicGames.length)} / ${pad2(oneNightGames.length)}`)
    : '—';

  $('classic-count').textContent = `${pad2(classicGames.length)} ${t('gamesCountUnit')}`;
  $('onenight-count').textContent = `${pad2(oneNightGames.length)} ${t('gamesCountUnit')}`;

  const lp = `lang=${langParam()}`;
  if (classicGames[0]) {
    $('cta-latest-classic').href = `./2d.html?game=${encodeURIComponent(classicGames[0].game_id)}&${lp}`;
    $('cta-classic-3d').href = `./3d.html?game=${encodeURIComponent(classicGames[0].game_id)}&mode=classic&${lp}`;
    $('cta-classic-3d').textContent = state.zh ? '3D 公開重播 ↗' : '3D public replay ↗';
  }
  if (oneNightGames[0]) {
    $('cta-latest-3d').href = `./3d.html?game=${encodeURIComponent(oneNightGames[0].game_id)}&${lp}`;
    $('cta-latest-on-2d').href = `./2d.html?game=${encodeURIComponent(oneNightGames[0].game_id)}&${lp}`;
  }

  const tallyEl = $('onenight-tally');
  if (oneNightGames.length) {
    const counts = { village_win: 0, werewolf_win: 0, tanner_win: 0 };
    for (const g of oneNightGames) {
      if (g.outcome === 'village_win' || g.outcome === 'village_win_no_wolf') counts.village_win += 1;
      else if (g.outcome === 'werewolf_win') counts.werewolf_win += 1;
      else if (g.outcome === 'tanner_win') counts.tanner_win += 1;
    }
    const labels = t('outcomes');
    tallyEl.innerHTML = `
      <span class="outcome-item"><span class="dot dot-public"></span>${labels.village_win} <strong>${pad2(counts.village_win)}</strong></span>
      <span class="outcome-item"><span class="dot dot-pack"></span>${labels.werewolf_win} <strong>${pad2(counts.werewolf_win)}</strong></span>
      <span class="outcome-item"><span class="dot dot-tanner"></span>${labels.tanner_win} <strong>${pad2(counts.tanner_win)}</strong></span>
    `;
    tallyEl.hidden = false;
  } else {
    tallyEl.hidden = true;
  }
}

function renderExcerpt() {
  const container = $('excerpt-lines');
  const report = state.latestClassicReport;
  const gameId = state.latestClassicId;

  if (!report || !report.days?.length) {
    $('excerpt').hidden = true;
    container.innerHTML = '';
    return;
  }
  $('excerpt').hidden = false;

  const day1 = report.days[0];
  const num = gameNumber(gameId);
  $('excerpt-seal-num').textContent = pad2(num);
  $('excerpt-game-tag').textContent = `GAME NO. ${pad2(num)} · DAY 1 · CLASSIC WEREWOLF`;

  const died = day1.dawnVictim || day1.dawn_deaths?.[0];
  if (died) {
    const c = castLookup(died);
    const display = state.zh ? (c?.name_zh || died) : (c?.name_en || died);
    $('excerpt-dawn').textContent = t('dawnDied')(display);
  } else {
    $('excerpt-dawn').textContent = t('dawnPeace');
  }

  $('excerpt-cta').href = `./2d.html?game=${encodeURIComponent(gameId)}&lang=${langParam()}`;

  container.innerHTML = '';
  const speeches = (day1.speeches || []).slice(0, 3);
  for (const s of speeches) {
    const c = castLookup(s.speaker);
    const primary = state.zh ? (c?.name_zh || s.speaker) : (c?.name_en || s.speaker);
    const secondary = state.zh ? (c?.name_en || s.speaker) : (c?.name_zh || '');
    const raw = (state.zh ? (s.zh || s.text) : s.text) || '';
    const trimmed = raw.length > 210 ? `${raw.slice(0, 208).trim()}…` : raw;

    const row = document.createElement('article');
    row.className = 'script-entry';
    row.innerHTML = `
      <div class="script-speaker">
        <span class="script-speaker-zh">${primary}</span>
        ${secondary ? `<span class="script-speaker-en">${secondary}</span>` : ''}
      </div>
      <blockquote class="script-quote"></blockquote>
    `;
    row.querySelector('.script-quote').textContent = state.zh ? `「${trimmed}」` : `“${trimmed}”`;
    container.appendChild(row);
  }
}

function renderCast() {
  const grid = $('cast-grid');
  grid.innerHTML = '';
  const list = state.castTab === 'classic'
    ? state.classicCast
    : state.castTab === 'trpg'
      ? state.trpgCast
      : state.oneNightCast;
  grid.classList.toggle('is-six', state.castTab === 'onenight');

  list.forEach((item, idx) => {
    const primary = state.zh ? (item.name_zh || item.name) : (item.name_en || item.name);
    const secondary = state.zh ? (item.name_en || item.name) : (item.name_zh || '');
    const sub = state.zh ? (item.subtitle_zh || '') : (item.subtitle_en || '');
    const persona = state.zh ? (item.persona_zh || item.persona || '') : (item.persona || '');

    const li = document.createElement('li');
    li.className = 'char-card';
    li.innerHTML = `
      <div class="char-card-inner">
        <div class="char-card-top">
          <span class="char-roman">${ROMAN[idx] || idx + 1}</span>
          ${secondary ? `<span class="char-en-mini">${secondary}</span>` : ''}
        </div>
        <strong class="char-name">${primary}</strong>
        ${sub ? `<p class="char-sub">${sub}</p>` : ''}
        <p class="char-persona">${persona}</p>
      </div>
    `;
    grid.appendChild(li);
  });
}

function outcomeDotClass(outcome) {
  if (!outcome) return 'dot-gm';
  if (outcome.startsWith('village') || outcome === 'victory') return 'dot-public';
  if (outcome === 'werewolf_win' || outcome === 'defeat') return 'dot-pack';
  if (outcome === 'tanner_win' || outcome === 'cliffhanger') return 'dot-tanner';
  return 'dot-gm';
}

function renderArchive() {
  const ledger = $('archive-ledger');
  const statusEl = $('archive-status');
  const moreBtn = $('archive-more');

  const filtered = state.games.filter((g) => {
    if (state.archiveFilter === 'classic') return isClassic(g);
    if (state.archiveFilter === 'onenight') return isOneNight(g);
    if (state.archiveFilter === 'trpg') return isTrpg(g);
    return true;
  });

  ledger.innerHTML = '';
  if (!filtered.length) {
    statusEl.textContent = t('noArchive');
    statusEl.hidden = false;
    moreBtn.hidden = true;
    return;
  }
  statusEl.hidden = true;

  const initialLimit = 10;
  const shown = state.archiveExpanded ? filtered : filtered.slice(0, initialLimit);
  const lp = `lang=${langParam()}`;
  const outcomeLabels = t('outcomes');

  for (const g of shown) {
    const classic = isClassic(g);
    const trpg = isTrpg(g);
    const num = pad2(gameNumber(g.game_id));
    const row = document.createElement('div');
    row.className = 'ledger-row';
    row.setAttribute('role', 'listitem');

    const modeHtml = trpg
      ? `<span class="ledger-mode"><span class="dot dot-public"></span>${state.zh ? '圖文 TRPG' : 'TRPG'}</span>`
      : classic
        ? `<span class="ledger-mode"><span class="dot dot-seer"></span>${state.zh ? '傳統狼人殺' : 'Classic'}</span>`
        : `<span class="ledger-mode"><span class="dot dot-gm"></span>${state.zh ? '一夜狼人殺' : 'One Night'}</span>`;

    let detailHtml = '';
    if (trpg) {
      const adv = state.zh ? (g.adventure_zh || g.adventure || '') : (g.adventure || '');
      const outcomeLabel = outcomeLabels[g.ending] || g.ending || '';
      const parts = [];
      if (adv) parts.push(`<span>${adv}</span>`);
      if (outcomeLabel) parts.push(`<span class="ledger-outcome"><span class="dot ${outcomeDotClass(g.ending)}"></span>${outcomeLabel}</span>`);
      if (g.scenes) parts.push(`<span>${state.zh ? `${g.scenes} 場景` : `${g.scenes} scenes`}</span>`);
      detailHtml = parts.join('<span>·</span>');
    } else if (classic) {
      detailHtml = `<span>${t('classicLedgerDetail')}</span>`;
    } else {
      const outcomeLabel = outcomeLabels[g.outcome] || g.outcome || '';
      const parts = [];
      if (outcomeLabel) {
        parts.push(`<span class="ledger-outcome"><span class="dot ${outcomeDotClass(g.outcome)}"></span>${outcomeLabel}</span>`);
      }
      if (g.chat_lines) parts.push(`<span>${t('logLines')(g.chat_lines)}</span>`);
      detailHtml = parts.join('<span>·</span>');
    }

    const url2d = `./2d.html?game=${encodeURIComponent(g.game_id)}&${lp}`;
    const url3d = `./3d.html?game=${encodeURIComponent(g.game_id)}&${lp}${classic ? '&mode=classic' : ''}`;

    row.innerHTML = `
      <span class="ledger-id">NO. ${num}</span>
      ${modeHtml}
      <div class="ledger-detail">${detailHtml}</div>
      <div class="ledger-links">
        <a class="ledger-link" href="${url2d}">${t('open2d')}</a>
        ${trpg ? '' : `<a class="ledger-link ledger-link-3d" href="${url3d}">${t('open3d')}</a>`}
      </div>
    `;
    ledger.appendChild(row);
  }

  if (filtered.length > initialLimit) {
    moreBtn.hidden = false;
    moreBtn.textContent = state.archiveExpanded ? t('showLess') : t('showMore')(filtered.length);
  } else {
    moreBtn.hidden = true;
  }
}

function renderCode() {
  $('code-block').textContent = CODE_SNIPPETS[state.cmdTab];
  $('copy-code').textContent = t('copyBtn');
}

function bindEvents() {
  $('lang-toggle').addEventListener('click', () => {
    state.zh = !state.zh;
    const u = new URL(location.href);
    u.searchParams.set('lang', langParam());
    history.replaceState(null, '', u);
    renderI18n();
  });

  document.querySelectorAll('.seat-token').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.view = btn.dataset.view;
      document.querySelectorAll('.seat-token').forEach((b) => {
        const active = b === btn;
        b.classList.toggle('is-active', active);
        b.setAttribute('aria-selected', String(active));
      });
      updateDealState();
    });
  });

  document.querySelectorAll('[data-cast]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.castTab = btn.dataset.cast;
      document.querySelectorAll('[data-cast]').forEach((b) => {
        const active = b === btn;
        b.classList.toggle('is-active', active);
        b.setAttribute('aria-selected', String(active));
      });
      renderCast();
    });
  });

  document.querySelectorAll('[data-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.archiveFilter = btn.dataset.filter;
      state.archiveExpanded = false;
      document.querySelectorAll('[data-filter]').forEach((b) => {
        const active = b === btn;
        b.classList.toggle('is-active', active);
        b.setAttribute('aria-selected', String(active));
      });
      renderArchive();
    });
  });

  $('archive-more').addEventListener('click', () => {
    state.archiveExpanded = !state.archiveExpanded;
    renderArchive();
  });

  document.querySelectorAll('[data-cmd]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.cmdTab = btn.dataset.cmd;
      document.querySelectorAll('[data-cmd]').forEach((b) => {
        const active = b === btn;
        b.classList.toggle('is-active', active);
        b.setAttribute('aria-selected', String(active));
      });
      renderCode();
    });
  });

  $('copy-code').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(CODE_SNIPPETS[state.cmdTab]);
      $('copy-code').textContent = t('copiedBtn');
      setTimeout(() => { $('copy-code').textContent = t('copyBtn'); }, 1500);
    } catch {
      // Clipboard unavailable in non-secure context.
    }
  });
}

async function fetchJson(path, fallback) {
  try {
    const res = await fetch(path, { cache: 'no-cache' });
    if (!res.ok) return fallback;
    return await res.json();
  } catch {
    return fallback;
  }
}

async function init() {
  bindEvents();
  renderI18n();

  const [indexData, classicData, oneNightData, trpgData] = await Promise.all([
    fetchJson('./data/index.json', { games: [] }),
    fetchJson('./classic_cast.json', []),
    fetchJson('./players.json', []),
    fetchJson('./trpg_cast.json', []),
  ]);

  state.games = Array.isArray(indexData?.games) ? indexData.games : [];
  state.classicCast = Array.isArray(classicData) ? classicData : [];
  state.oneNightCast = Array.isArray(oneNightData) ? oneNightData : [];
  state.trpgCast = Array.isArray(trpgData) ? trpgData : [];

  renderStatsAndModes();
  renderCast();
  renderArchive();

  const latestClassic = state.games.find(isClassic);
  if (latestClassic) {
    state.latestClassicId = latestClassic.game_id;
    state.latestClassicReport = await fetchJson(`./data/games/${latestClassic.game_id}/public_report.json`, null);
    renderExcerpt();
  }
}

init();
