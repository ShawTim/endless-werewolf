// Endless Werewolf · public, spoiler-free replay reader.
// Reads only public artefacts (public_report.json, day/vote/resolve results, manifest models).
// Nothing beyond the current step is ever rendered.
import { classicSteps } from './classic-replay.js';
const $ = id => document.getElementById(id);
const url = new URL(location.href);

const state = {
  zh: url.searchParams.get('lang') !== 'en',
  games: [],
  game: null,
  oneNight: false,
  trpg: false,
  steps: [],
  roster: [],          // canonical names in seat order
  people: new Map(),   // canonical name -> { label, icon, hue, model }
  index: 0,
  filter: null,
  playing: false,
  speed: 1,
  timer: 0,
  generation: 0,
  rendered: 0,         // number of feed items currently in the DOM
  errorMode: null,
  directories: {},     // players.json (One Night) / classic_cast.json (Classic) / trpg_cast.json (TRPG)
};

const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const tr = (cn, en) => (state.zh ? cn : en);
const isClassic = g => g?.game === 'classic-werewolf';
const isTrpg = g => g?.game === 'trpg';
const STAT_LABEL = {
  might: ['武勇 MIGHT', 'MIGHT'],
  mind: ['智識 MIND', 'MIND'],
  shadow: ['匿蹤 SHADOW', 'SHADOW'],
};
const ITEM_ZH = {
  'Brass Lantern': '黃銅提燈',
  'Iron Crowbar': '鐵撬棍',
  'Star Chart': '古星圖',
  'Silver Chalk': '銀粉筆',
  'Brass Lockpicks': '黃銅開鎖工具',
  'Smoke Vial': '煙霧瓶',
  'Brass Astrolabe Key': '黃銅星盤鑰匙',
  'Sealed Logbook': '封印日誌',
};
const itemLabel = item => (state.zh ? (ITEM_ZH[item] ?? item) : item);

// Bespoke 24x24 collector-tabletop monochrome SVG paths (no OS emoji dependencies)
const SVG_NS = 'http://www.w3.org/2000/svg';
const ICON_PATHS = {
  // TRPG cast
  'The Chronicler': '<path d="M12 3c1.6 2 2 3.4 0 5-2-1.6-1.6-3 0-5Z"/><rect x="9" y="10" width="6" height="9" rx="1"/><path d="M7 19h10M9 13h6"/>',
  'The Warden': '<path d="M12 3 5 6v6c0 4.5 3 7.5 7 9 4-1.5 7-4.5 7-9V6l-7-3Z"/><path d="M12 7v10M8.5 11h7"/>',
  'The Archivist': '<path d="M7 4h11a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7a3 3 0 0 1 3-3Z"/><path d="M8 4v16M11 9h5M11 13h5M11 16h3"/>',
  'The Lockpick': '<circle cx="8" cy="12" r="3.5"/><path d="M11.5 12H20M17 12v3M19.5 12v2.2"/>',
  // Classic Werewolf cast
  'The Inspector': '<circle cx="10.5" cy="10.5" r="5.5"/><path d="m14.8 14.8 4.7 4.7M8.5 10.5h4"/>',
  'The Innkeeper': '<path d="M6 7h9v10a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V7Z"/><path d="M15 9h2.5a2 2 0 0 1 0 4H15M5 7h11"/>',
  'The Gambler': '<rect x="4" y="4" width="16" height="16" rx="2.5"/><circle cx="8.5" cy="8.5" r="1" fill="currentColor" stroke="none"/><circle cx="15.5" cy="8.5" r="1" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1" fill="currentColor" stroke="none"/><circle cx="8.5" cy="15.5" r="1" fill="currentColor" stroke="none"/><circle cx="15.5" cy="15.5" r="1" fill="currentColor" stroke="none"/>',
  'The Teacher': '<path d="M3.5 6.5c3 0 5.5.8 8.5 2.5 3-1.7 5.5-2.5 8.5-2.5v11.5c-3 0-5.5.7-8.5 2-3-1.3-5.5-2-8.5-2V6.5Z"/><path d="M12 9v11"/>',
  'The Reporter': '<path d="M18.5 4.5 9 14l-1.5 4.5L12 17l9.5-9.5-3-3Z"/><path d="M4 20h16"/>',
  'The Musician': '<path d="M9 17.5a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0Zm10-2a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0Z"/><path d="M9 17.5V7l10-2.5v11"/>',
  'The Apothecary': '<path d="M19 5c-7 0-12 4.5-12 12 0 1.2.2 2 .2 2s.8.2 2 .2c7.5 0 12-5 12-12V5h-2.2Z"/><path d="M7.5 16.5 15 9"/>',
  'The Engineer': '<circle cx="12" cy="12" r="3.2"/><path d="M12 3.5v2.3M12 18.2v2.3M3.5 12h2.3M18.2 12h2.3M6 6l1.7 1.7M16.3 16.3 18 18M18 6l-1.7 1.7M7.7 16.3 6 18"/>',
  // One Night Werewolf cast
  'The Prosecutor': '<path d="M12 4v15M7 19h10M5 8h14"/><path d="M5 8 3 13h4L5 8Zm14 0-2 5h4l-2-5Z"/>',
  'The Therapist': '<path d="M3 12s3.5-5.5 9-5.5S21 12 21 12s-3.5 5.5-9 5.5S3 12 3 12Z"/><circle cx="12" cy="12" r="2.5"/>',
  'The Chaos Agent': '<path d="M5 5h14v7a7 7 0 0 1-14 0V5Z"/><path d="M9 10h.01M15 10h.01M9 14.5c1.5 1.3 4.5 1.3 6 0"/>',
  'The Gut Player': '<path d="M13 3 5.5 13.5H12L11 21l7.5-10.5H12L13 3Z"/>',
  'The Statistician': '<path d="M4 19.5h16M7 16v-5M12 16V7M17 16v-8"/>',
  'The Underdog': '<path d="M12 12c-3-4-7-1-4 2.5C5 14 5 18 9 17c1 3 5 3 6 0 4 1 4-3 1-2.5 3-3.5-1-6.5-4-2.5Z"/><path d="M12 15v5.5"/>',
  // UI chrome symbols
  'ui-dawn': '<path d="M12 4v2.5M5.5 7.5l1.8 1.8M18.5 7.5l-1.8 1.8M3 15h18M7 15a5 5 0 0 1 10 0M6 18.5h12"/>',
  'ui-speech': '<path d="M5 6.5h14v9H9.5L6 19v-3.5H5v-9Z"/><path d="M8.5 10.5h7M8.5 13h4.5"/>',
  'ui-ballot': '<path d="M5 11.5h14v7H5v-7Z"/><path d="M9 11.5V6h6v5.5M10 15h4"/>',
  'ui-result': '<path d="M12 3.5 14.5 8.8 20.3 9.6 16.1 13.6 17.1 19.3 12 16.6 6.9 19.3 7.9 13.6 3.7 9.6 9.5 8.8 12 3.5Z"/>',
  'ui-scene': '<path d="M12 3c1.6 2 2 3.4 0 5-2-1.6-1.6-3 0-5Z"/><rect x="9" y="10" width="6" height="9" rx="1"/><path d="M7 19h10"/>',
  'ui-change': '<path d="M12 20s-7-4.4-7-9.6A4.2 4.2 0 0 1 12 7.5a4.2 4.2 0 0 1 7 2.9C19 15.6 12 20 12 20Z"/>',
  'ui-resolution': '<path d="M12 3 20 12l-8 9-8-9 8-9Z"/><circle cx="12" cy="12" r="2.2"/>',
  'ui-item': '<path d="M6 8h12l1 11H5L6 8Z"/><path d="M9 8V6a3 3 0 0 1 6 0v2"/>',
};

function svgIcon(key, className = 'ui-svg') {
  const markup = ICON_PATHS[key];
  if (!markup) return null;
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', className);
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = markup;
  return svg;
}

const ROLE_ZH = {
  Werewolf: '狼人', Seer: '預言家', Robber: '強盜', Troublemaker: '搗蛋鬼',
  Villager: '村民', Tanner: '皮匠', Minion: '爪牙', Insomniac: '失眠者',
};
const STANCE = {
  accuse: ['指控', 'accuses'], defend: ['辯護', 'defends'],
  question: ['質問', 'questions'], support: ['支持', 'backs'],
};
const PALETTE = [12, 205, 145, 280, 38, 330, 175, 250, 95, 0];

// ---------------------------------------------------------------- helpers

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = text;
  return node;
}

async function fetchJson(path, { optional = false } = {}) {
  const res = await fetch(path);
  if (optional && res.status === 404) return null;
  if (!res.ok) throw new Error(`${res.status}: ${path}`);
  return res.json();
}

function initials(name) {
  const clean = String(name || '').trim();
  if (!clean) return '?';
  if (/[\u3400-\u9fff]/.test(clean)) return clean.slice(0, 1);
  const words = clean.split(/\s+/).filter(w => !/^(the|a|an)$/i.test(w));
  const src = words.length ? words : clean.split(/\s+/);
  return (src.length >= 2 ? src[0][0] + src[1][0] : src[0].slice(0, 2)).toUpperCase();
}

function hueFromInt(color) {
  const r = (color >> 16) & 255, g = (color >> 8) & 255, b = color & 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  if (max === min) return 0;
  const d = max - min;
  let h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return Math.round(((h * 60) + 360) % 360);
}

function person(name) {
  return state.people.get(name) ?? { label: name, alt: '', icon: initials(name), hue: 210, model: '', title: '', persona: '', fullName: name };
}
const label = name => person(name).label;
const shortLabel = name => (state.zh ? label(name) : label(name).replace(/^The\s+/i, ''));

function avatar(name, size = 'md') {
  const p = person(name);
  const node = el('span', `avatar avatar-${size}`);
  node.style.setProperty('--h', p.hue);
  node.setAttribute('aria-hidden', 'true');
  const glyph = svgIcon(name, 'avatar-svg');
  if (glyph) node.append(glyph);
  else node.textContent = initials(p.label);
  return node;
}

function resultInfo(outcome) {
  const map = {
    wolves: ['wolf', '狼人陣營勝利', 'The wolves win'],
    werewolf_win: ['wolf', '狼人陣營勝利', 'The wolves win'],
    village: ['village', '村民陣營勝利', 'The village wins'],
    village_win: ['village', '村民陣營勝利', 'The village wins'],
    village_win_no_wolf: ['village', '村民陣營勝利', 'The village wins'],
    tanner_win: ['tanner', '皮匠獨贏', 'The Tanner wins'],
    no_team_win: ['none', '無隊伍勝出', 'Nobody wins'],
    victory: ['village', '冒險凱旋', 'Expedition Victory'],
    defeat: ['wolf', '探險覆沒', 'Expedition Defeated'],
    cliffhanger: ['tanner', '未完待續', 'Cliffhanger'],
  };
  const [tone, cn, en] = map[outcome] ?? ['none', outcome, outcome];
  return { tone, text: tr(cn, en) };
}

function roleName(role) {
  return state.zh ? (ROLE_ZH[role] ?? role) : role;
}

/** Render speech text safely: highlight player names (plain or [tagged]) in the reader's language and <Role> tags. */
function richText(text) {
  const frag = document.createDocumentFragment();
  const known = new Map();
  for (const name of state.roster) {
    known.set(name, name);
    known.set(label(name), name);
  }
  const names = [...known.keys()].filter(Boolean).sort((a, b) => b.length - a.length)
    .map(n => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const plain = names.length ? `|(?<![A-Za-z])(${names.join('|')})(?![A-Za-z])` : '';
  const re = new RegExp(`\\[([^\\]\\n]{1,40})\\]|<([A-Za-z]{3,15})>${plain}`, 'g');
  let last = 0;
  let m;
  while ((m = re.exec(text))) {
    const tagged = m[1], role = m[2], bare = m[3];
    let node = null;
    if (tagged !== undefined && known.has(tagged)) node = el('span', 'mention', label(known.get(tagged)));
    else if (role !== undefined && ROLE_ZH[role]) node = el('span', 'role-mention', roleName(role));
    else if (bare !== undefined) node = el('span', 'mention', label(known.get(bare)));
    if (!node) continue;
    frag.append(document.createTextNode(text.slice(last, m.index)), node);
    last = m.index + m[0].length;
  }
  frag.append(document.createTextNode(text.slice(last)));
  return frag;
}

function setStatus(message, tone = 'info', retryMode = null) {
  state.errorMode = retryMode;
  const box = $('status-box');
  $('status').textContent = message || '';
  $('retry').hidden = !retryMode;
  box.dataset.tone = tone;
  box.hidden = !message;
}

// ---------------------------------------------------------------- static copy

function layoutCopy() {
  document.documentElement.lang = state.zh ? 'zh-Hant' : 'en';
  document.querySelector('.brand').href = './?lang=' + tr('zh', 'en');
  $('skip-link').textContent = tr('跳至對局內容', 'Skip to replay');
  $('brand-sub').textContent = tr('多代理遊戲框架 · 公開戰報', 'Agent harness · public replays');
  $('lang').textContent = state.zh ? 'EN' : '中';
  $('lang').setAttribute('aria-label', tr('切換為英文', 'Switch to Traditional Chinese'));
  $('archive-label').textContent = tr('選擇對局', 'Select game');
  $('retry').textContent = tr('重試', 'Retry');
  $('table-heading').textContent = tr('圓桌', 'The table');
  $('chapters-heading').textContent = tr('進度', 'Chapters');
  $('dock').setAttribute('aria-label', tr('對局步驟導覽', 'Replay navigation'));
  $('first').setAttribute('aria-label', tr('回到開頭', 'Back to start'));
  $('prev').setAttribute('aria-label', tr('上一則（←）', 'Previous (←)'));
  $('next').setAttribute('aria-label', tr('下一則（→）', 'Next (→)'));
  $('scrub').setAttribute('aria-label', tr('跳至步驟', 'Jump to step'));
  $('speed').setAttribute('aria-label', tr('播放速度', 'Playback speed'));
  $('filter-clear').textContent = tr('顯示全部', 'Show all');
  $('strip').setAttribute('aria-label', tr('玩家', 'Players'));
  $('footer-note').textContent = tr(
    'Endless Werewolf · 開源多代理框架範例戰報 · 只呈現公開發言、票型與結局，不含私密身分或思考紀錄。',
    'Endless Werewolf · open-source multi-agent harness · public speeches, ballots and outcomes only; no private roles or reasoning.'
  );
  updatePlayButton();
  document.title = `Endless Werewolf · ${tr('對局戰報', 'Public replay')}`;
}

// ---------------------------------------------------------------- model

function buildSteps(report, oneNight) {
  // All Classic surfaces share the same list of public events and cursor.
  // The One Night archive has one discussion, optional ballot and a result.
  const frames = oneNight ? oneNightFrames(report) : classicSteps(report, state.zh, label);
  const turns = new Map();
  let speeches = 0;
  return frames.map((frame,i) => {
    const {type:kind,day,alive,eliminated,actor}=frame;
    const step={...frame,kind,i,chapter:kind==='result'?'end':(kind==='ballot'?'v':'d')+day,
      dayLabel:kind==='result'?tr('結局','Finale'):tr(`第 ${day} 日`,`Day ${day}`)};
    if(kind==='speech') {
      speeches++;
      step.turn=(turns.get(actor)||0)+1;
      turns.set(actor,step.turn);
    } else if(kind==='dawn') step.victim=eliminated;
    else if(kind==='ballot') step.expelled=frame.expelled ?? (eliminated?[eliminated]:[]);
    else if(kind==='result') step.stats={days:day,speeches,survivors:alive.length,total:report.players.length};
    return step;
  });
}

function oneNightFrames(report) {
  const {day, speeches, votes, expelled:removed} = report.days[0];
  const expelled = Array.isArray(removed) ? removed : removed ? [removed] : [];
  const alive=report.players;
  const frames=speeches.map(s=>({ type:'speech', day, alive, actor:s.speaker, text:s.text,
    target:s.target, stance:s.stance, claim:s.claim, stale:s.stale }));
  const survivors=alive.filter(name=>!expelled.includes(name));
  if (Object.keys(votes).length) frames.push({ type:'ballot',day,alive:survivors,votes,expelled });
  frames.push({type:'result',day,alive:survivors,winner:report.winner});
  return frames;
}

function buildTrpgSteps(report, base) {
  const out = [];
  const hpMap = new Map(report.party_start.map(m => [m.name, { hp: m.hp, maxHp: m.maxHp, items: [...m.items] }]));
  const snapParty = () => Object.fromEntries([...hpMap].map(([k, v]) => [k, { hp: v.hp, maxHp: v.maxHp, items: [...v.items] }]));
  const aliveNames = () => [report.gm, ...[...hpMap].filter(([, v]) => v.hp > 0).map(([k]) => k)];
  let totalRolls = 0;

  for (const sc of report.scenes) {
    const ch = `s${sc.scene}`;
    out.push({
      kind: 'trpg-scene', scene: sc.scene, chapter: ch, actor: report.gm,
      title: state.zh ? (sc.title_zh || sc.title) : sc.title,
      location: state.zh ? (sc.location_zh || sc.location) : sc.location,
      narration: state.zh ? (sc.narration_zh || sc.narration) : sc.narration,
      imagePath: sc.image_path ? `${base}${sc.image_path}` : null,
      imagePrompt: sc.image_prompt || '',
      alive: aliveNames(), party: snapParty(),
    });
    for (const act of sc.actions || []) {
      out.push({
        kind: 'trpg-action', scene: sc.scene, chapter: ch, actor: act.speaker,
        text: state.zh ? (act.zh || act.speech) : act.speech,
        intent: act.intent, stat: act.stat, usedItem: act.used_item || null,
        alive: aliveNames(), party: snapParty(),
      });
    }
    for (const rl of sc.rolls || []) {
      totalRolls += 1;
      out.push({
        kind: 'trpg-roll', scene: sc.scene, chapter: ch, actor: rl.player,
        stat: rl.stat, d20: rl.d20, modifier: rl.modifier, total: rl.total,
        dc: rl.dc, success: rl.success, crit: rl.crit ?? null,
        reason: state.zh ? (rl.reason_zh || rl.reason) : rl.reason,
        alive: aliveNames(), party: snapParty(),
      });
    }
    for (const chg of sc.state_changes || []) {
      const m = hpMap.get(chg.player);
      if (m) {
        m.hp = chg.hp_after;
        if (chg.add_item && !m.items.includes(chg.add_item)) m.items.push(chg.add_item);
        if (chg.remove_item) m.items = m.items.filter(x => x !== chg.remove_item);
      }
      out.push({
        kind: 'trpg-change', scene: sc.scene, chapter: ch, actor: chg.player,
        hpDelta: chg.hp_delta, hpAfter: chg.hp_after, maxHp: m?.maxHp ?? chg.hp_after,
        addItem: chg.add_item || null, removeItem: chg.remove_item || null,
        note: state.zh ? (chg.note_zh || chg.note) : chg.note,
        alive: aliveNames(), party: snapParty(),
      });
    }
    out.push({
      kind: 'trpg-resolution', scene: sc.scene, chapter: ch, actor: report.gm,
      outcome: state.zh ? (sc.outcome_zh || sc.outcome) : sc.outcome,
      alive: aliveNames(), party: snapParty(),
    });
  }
  const livingAdv = [...hpMap.values()].filter(v => v.hp > 0).length;
  out.push({
    kind: 'result', trpg: true, scene: report.scenes.length, chapter: 'end',
    winner: report.ending, alive: aliveNames(), party: snapParty(),
    stats: { scenes: report.scenes.length, rolls: totalRolls, survivors: livingAdv, total: report.party_start.length },
  });
  out.forEach((s, i) => {
    s.dayLabel = s.kind === 'result' ? tr('結局', 'Finale') : tr(`場景 ${s.scene}`, `Scene ${s.scene}`);
    s.i = i;
  });
  return out;
}

function chapterTitle(step) {
  if (step.kind === 'result') return tr('結局', 'Finale');
  if (step.kind.startsWith('trpg-')) {
    const clean = (step.title || '').replace(/^(?:Scene\s+\d+|第[一二三四五六七八\d]+幕)\s*[:：·—-]\s*/i, '');
    const t = clean ? ` · ${clean}` : '';
    return tr(`場景 ${step.scene}${t}`, `Scene ${step.scene}${t}`);
  }
  if (step.kind === 'ballot') return tr(`第 ${step.day} 日 · 投票`, `Day ${step.day} · Vote`);
  return state.oneNight ? tr('白天討論', 'Day discussion') : tr(`第 ${step.day} 日 · 討論`, `Day ${step.day} · Discussion`);
}

function kindLabel(kind) {
  return ({
    dawn: tr('天亮', 'Dawn'), speech: tr('發言', 'Speech'),
    ballot: tr('票型', 'Ballot'), result: tr('結局', 'Finale'),
    'trpg-scene': tr('場景插畫', 'Scene'),
    'trpg-action': tr('冒險行動', 'Action'),
    'trpg-roll': tr('d20 檢定', 'd20 Check'),
    'trpg-change': tr('隊伍變動', 'Status'),
    'trpg-resolution': tr('場景結算', 'Resolution'),
  })[kind] ?? '';
}

function buildPeople(roster, { directory, models }) {
  state.people = new Map();
  roster.forEach((name, i) => {
    const entry = directory?.find(p => p.name === name || p.name_en === name);
    const en = entry?.name_en || entry?.name || name;
    const zhName = entry?.name_zh || '';
    const primary = state.zh ? (zhName || en) : en;
    const alt = state.zh ? (zhName ? en : '') : zhName;
    const hue = entry?.hue !== undefined
      ? entry.hue
      : entry?.color !== undefined ? hueFromInt(entry.color) : PALETTE[i % PALETTE.length];
    state.people.set(name, {
      label: primary,
      alt,
      icon: entry?.icon || initials(primary),
      hue,
      role: entry?.role || '',
      model: models?.[name] || '',
      title: entry ? (state.zh ? (entry.title_zh || entry.subtitle_zh || '') : (entry.title || entry.subtitle_en || '')) : '',
      altTitle: entry ? (state.zh ? (entry.title || entry.subtitle_en || '') : (entry.title_zh || entry.subtitle_zh || '')) : '',
      fullName: entry ? (state.zh ? entry.full_name_zh || primary : entry.full_name || primary) : primary,
      persona: entry ? (state.zh ? entry.persona_zh || entry.persona || '' : entry.persona || '') : '',
    });
  });
}

function renderCast() {
  const box = $('cast');
  const grid = $('cast-grid');
  grid.replaceChildren();
  const withPersona = state.roster.filter(n => person(n).persona);
  box.hidden = !withPersona.length;
  if (!withPersona.length) return;
  $('cast-label').textContent = tr('認識玩家', 'Meet the players');
  $('cast-sub').textContent = tr('人設只影響說話風格，不透露身分', 'Personas shape voice, never the hidden role');
  for (const name of state.roster) {
    const p = person(name);
    const card = el('li', 'cast-card');
    card.style.setProperty('--h', p.hue);
    const head = el('div', 'cast-head');
    const names = el('div', 'cast-names');
    const top = el('p', 'cast-name');
    top.append(el('strong', '', p.label));
    if (p.alt) top.append(el('span', 'cast-alt', p.alt));
    names.append(top);
    if (p.title) names.append(el('p', 'cast-title', p.title));
    if (p.altTitle) names.append(el('p', 'cast-title cast-title-alt', p.altTitle));
    head.append(avatar(name), names);
    card.append(head);
    if (p.persona) card.append(el('p', 'cast-persona', p.persona));
    if (p.model) card.append(el('span', 'model-tag', p.model));
    const focus = el('button', 'cast-focus', state.filter === name ? tr('取消只看', 'Show all') : tr('只看此人', 'Focus'));
    focus.type = 'button';
    focus.onclick = () => toggleFilter(name);
    card.append(focus);
    grid.append(card);
  }
}

// ---------------------------------------------------------------- feed

function feedItem(step) {
  const li = el('li', `feed-item feed-${step.kind}`);
  li.dataset.step = String(step.i);
  if (step.actor) li.dataset.actor = step.actor;

  if (step.kind === 'dawn') {
    const card = el('div', 'dawn-card');
    const icon = el('span', 'dawn-icon');
    icon.setAttribute('aria-hidden', 'true');
    icon.append(svgIcon('ui-dawn', 'dawn-svg'));
    const body = el('div', 'dawn-body');
    body.append(
      el('p', 'dawn-kicker', tr(`第 ${step.day} 日 · 天亮了`, `Day ${step.day} · Dawn`)),
      el('p', 'dawn-text', tr(`${label(step.victim)} 昨夜出局`, `${label(step.victim)} did not survive the night`)),
      el('p', 'dawn-sub', tr(`尚有 ${step.alive.length} 人在場`, `${step.alive.length} players remain`)),
    );
    card.append(icon, body);
    li.append(card);
    li.dataset.actor = step.victim;
    return li;
  }

  if (step.kind === 'speech') {
    const p = person(step.actor);
    li.style.setProperty('--h', p.hue);
    const head = el('div', 'msg-head');
    const name = el('span', 'msg-name', p.label);
    head.append(name);
    if (p.alt) head.append(el('span', 'msg-alt', p.alt));
    if (p.model) head.append(el('span', 'model-tag', p.model));
    head.append(el('span', 'msg-meta', tr(`第 ${step.turn} 次發言`, `#${step.turn}`)));

    const bubble = el('div', 'msg-bubble');
    bubble.append(el('p', 'msg-text'));
    bubble.firstChild.append(richText(step.text));

    const chips = el('div', 'msg-chips');
    if (step.claim) chips.append(el('span', 'chip chip-claim', tr(`自稱 ${roleName(step.claim)}`, `claims ${step.claim}`)));
    if (step.target) {
      const [cn, en] = STANCE[step.stance] ?? ['回應', 'to'];
      const chip = el('span', `chip chip-stance chip-${step.stance || 'to'}`, `${tr(cn, en)} → ${label(step.target)}`);
      chips.append(chip);
    }
    if (typeof step.stale === 'number' && step.stale > 0) {
      chips.append(el('span', 'chip chip-stale', tr(`開口前錯過 ${step.stale} 句`, `missed ${step.stale} while thinking`)));
    }

    const body = el('div', 'msg-body');
    body.append(head, bubble);
    if (chips.childElementCount) body.append(chips);
    li.append(avatar(step.actor), body);
    return li;
  }

  if (step.kind === 'ballot') {
    const card = el('div', 'ballot-card');
    const expelled = new Set(step.expelled);
    card.append(el('p', 'card-kicker', tr(`第 ${step.day} 日 · 公開票型`, `Day ${step.day} · Ballot`)));
    card.append(el('p', `ballot-outcome ${expelled.size ? 'is-out' : 'is-tie'}`, expelled.size
      ? tr(`${[...expelled].map(label).join('、')} 被票選出局`, `${[...expelled].map(label).join(', ')} voted out`)
      : tr('平票，無人出局', 'Tie — nobody is voted out')));

    const counts = new Map();
    const voters = new Map();
    for (const [voter, target] of Object.entries(step.votes)) {
      counts.set(target, (counts.get(target) || 0) + 1);
      if (!voters.has(target)) voters.set(target, []);
      voters.get(target).push(voter);
    }
    const max = Math.max(...counts.values());
    const list = el('ul', 'tally');
    for (const [target, n] of [...counts].sort((a, b) => b[1] - a[1])) {
      const row = el('li', expelled.has(target) ? 'tally-row is-out' : 'tally-row');
      row.style.setProperty('--h', person(target).hue);
      const top = el('div', 'tally-top');
      const who = el('span', 'tally-who');
      who.append(avatar(target, 'sm'), el('span', '', label(target)));
      top.append(who, el('span', 'tally-n', tr(`${n} 票`, `${n} vote${n === 1 ? '' : 's'}`)));
      const bar = el('div', 'tally-bar');
      const fill = el('span');
      fill.style.width = `${(n / max) * 100}%`;
      bar.append(fill);
      const from = el('div', 'tally-from');
      for (const v of voters.get(target)) {
        const chip = el('span', 'voter');
        chip.append(avatar(v, 'xs'), document.createTextNode(label(v)));
        from.append(chip);
      }
      row.append(top, bar, from);
      list.append(row);
    }
    card.append(list);
    li.append(card);
    return li;
  }

  if (step.kind === 'trpg-scene') {
    const card = el('article', 'scene-plate');
    if (step.imagePath) {
      const frame = el('div', 'scene-art-frame');
      const img = el('img', 'scene-art');
      img.src = step.imagePath;
      img.alt = `${step.title} — ${step.location}`;
      img.loading = 'lazy';
      frame.append(img);
      card.append(frame);
    }
    const body = el('div', 'scene-body');
    const meta = el('div', 'scene-meta');
    meta.append(
      el('span', 'card-kicker', tr(`場景 ${step.scene}`, `SCENE ${step.scene}`)),
      el('span', 'scene-loc', step.location),
    );
    const gmModel = person(step.actor).model;
    if (gmModel) meta.append(el('span', 'model-tag', `GM · ${gmModel}`));
    body.append(meta, el('h3', 'scene-title', step.title));
    const narr = el('p', 'scene-narration');
    narr.append(richText(step.narration));
    body.append(narr);
    if (step.imagePrompt) {
      const drawer = el('details', 'scene-prompt-drawer');
      drawer.append(
        el('summary', '', tr('生圖提示詞（--image-cmd）', 'Scene illustration prompt (--image-cmd)')),
        el('p', 'scene-prompt-text', step.imagePrompt),
      );
      body.append(drawer);
    }
    card.append(body);
    li.append(card);
    return li;
  }

  if (step.kind === 'trpg-action') {
    const p = person(step.actor);
    li.classList.add('feed-speech');
    li.style.setProperty('--h', p.hue);
    const head = el('div', 'msg-head');
    head.append(el('span', 'msg-name', p.label));
    if (p.alt) head.append(el('span', 'msg-alt', p.alt));
    if (p.model) head.append(el('span', 'model-tag', p.model));
    head.append(el('span', 'msg-meta', tr(`場景 ${step.scene} · 行動`, `Scene ${step.scene} · Action`)));

    const bubble = el('div', 'msg-bubble');
    const textP = el('p', 'msg-text');
    textP.append(richText(step.text));
    bubble.append(textP);
    if (!state.zh && step.intent) {
      bubble.append(el('p', 'trpg-intent', `Action: ${step.intent}`));
    }

    const chips = el('div', 'msg-chips');
    const [statZh, statEn] = STAT_LABEL[step.stat] ?? [step.stat, step.stat];
    chips.append(el('span', 'chip chip-stat', tr(statZh, statEn)));
    if (step.usedItem) {
      const itemChip = el('span', 'chip chip-item');
      itemChip.append(svgIcon('ui-item', 'chip-svg'), document.createTextNode(itemLabel(step.usedItem)));
      chips.append(itemChip);
    }

    const body = el('div', 'msg-body');
    body.append(head, bubble, chips);
    li.append(avatar(step.actor), body);
    return li;
  }

  if (step.kind === 'trpg-roll') {
    const tone = step.crit === 'success' ? 'is-crit-ok' : step.crit === 'fail' ? 'is-crit-fail' : step.success ? 'is-ok' : 'is-fail';
    const card = el('div', `roll-card ${tone}`);
    const die = el('div', 'roll-die');
    die.append(el('span', 'roll-die-label', 'd20'), el('strong', 'roll-die-num', String(step.d20)));
    const info = el('div', 'roll-info');
    const [statZh, statEn] = STAT_LABEL[step.stat] ?? [step.stat, step.stat];
    const modStr = step.modifier >= 0 ? `+ ${step.modifier}` : `- ${Math.abs(step.modifier)}`;
    const verdict = step.crit === 'success' ? tr('大成功 NAT 20', 'CRIT SUCCESS')
      : step.crit === 'fail' ? tr('大失敗 NAT 1', 'CRIT FAIL')
      : step.success ? tr('檢定成功', 'SUCCESS') : tr('檢定失敗', 'FAIL');
    const top = el('div', 'roll-top');
    top.append(
      el('span', 'roll-who', `${label(step.actor)} · ${tr(statZh, statEn)}`),
      el('span', `roll-badge ${tone}`, verdict),
    );
    const eq = el('p', 'roll-math', `d20(${step.d20}) ${modStr} = ${step.total}  vs  DC ${step.dc}`);
    const reason = el('p', 'roll-reason', step.reason);
    info.append(top, eq, reason);
    card.append(die, info);
    li.append(card);
    return li;
  }

  if (step.kind === 'trpg-change') {
    const card = el('div', 'change-card');
    const head = el('div', 'change-head');
    head.append(avatar(step.actor, 'sm'), el('strong', 'change-who', label(step.actor)));
    if (step.hpDelta !== 0) {
      const sign = step.hpDelta > 0 ? `+${step.hpDelta}` : String(step.hpDelta);
      head.append(el('span', `chip ${step.hpDelta < 0 ? 'chip-dmg' : 'chip-heal'}`, `${sign} HP → ${step.hpAfter}/${step.maxHp}`));
    }
    if (step.addItem) {
      const addChip = el('span', 'chip chip-item');
      addChip.append(svgIcon('ui-item', 'chip-svg'), document.createTextNode(`+ ${itemLabel(step.addItem)}`));
      head.append(addChip);
    }
    if (step.removeItem) head.append(el('span', 'chip chip-stale', `- ${itemLabel(step.removeItem)}`));
    card.append(head, el('p', 'change-note', step.note));
    li.append(card);
    return li;
  }

  if (step.kind === 'trpg-resolution') {
    const card = el('div', 'resolution-card');
    card.append(
      el('p', 'card-kicker', tr(`場景 ${step.scene} · 結算`, `Scene ${step.scene} · Resolution`)),
      el('p', 'resolution-text', step.outcome),
    );
    li.append(card);
    return li;
  }

  // result
  const info = resultInfo(step.winner);
  const card = el('div', `result-card tone-${info.tone}`);
  card.append(
    el('p', 'card-kicker', step.trpg ? tr('冒險落幕', 'Chronicle complete') : tr('對局結束', 'Game over')),
    el('p', 'result-title', info.text),
  );
  const stats = el('dl', 'result-stats');
  const rows = step.trpg
    ? [
        [tr('場景數', 'Scenes'), String(step.stats.scenes)],
        [tr('d20 檢定', 'd20 Rolls'), String(step.stats.rolls)],
        [tr('生還冒險者', 'Surviving party'), `${step.stats.survivors}/${step.stats.total}`],
      ]
    : [
        [state.oneNight ? tr('輪次', 'Rounds') : tr('天數', 'Days'), String(step.stats.days)],
        [tr('公開發言', 'Speeches'), String(step.stats.speeches)],
        [tr('終局在場', 'Still seated'), `${step.stats.survivors}/${step.stats.total}`],
      ];
  for (const [k, v] of rows) {
    const box = el('div', 'stat');
    box.append(el('dt', '', k), el('dd', '', v));
    stats.append(box);
  }
  card.append(stats);
  card.append(el('p', 'result-note', step.trpg
    ? tr(
        '戰報只收錄公開場景、擲骰與行動；GM 密檔與私密耳語不會公開。',
        'Only public scenes, rolls and actions are shown — GM dossiers and private whispers stay hidden.'
      )
    : tr(
        '戰報只收錄公開過程；私密身分與思考紀錄不會出現。',
        'Only the public record is shown — private roles and reasoning stay hidden.'
      )));
  const actions = el('div', 'result-actions');
  const again = el('button', 'btn btn-subtle', tr('從頭重看', 'Replay from start'));
  again.type = 'button';
  again.onclick = () => go(0);
  actions.append(again);
  if (state.oneNight || isClassic(state.game)) {
    const link = el('a', 'btn btn-subtle', tr('3D 圓桌重播 ↗', '3D table replay ↗'));
    link.href = `./3d.html?game=${encodeURIComponent(state.game.game_id)}&lang=${state.zh ? 'zh' : 'en'}${isClassic(state.game) ? '&mode=classic' : ''}`;
    actions.append(link);
  }
  card.append(actions);
  li.append(card);
  return li;
}

function renderFeed() {
  const feed = $('feed');
  const target = state.index + 1;
  if (target < state.rendered) {
    while (feed.childElementCount > target) feed.lastElementChild.remove();
  } else {
    for (let i = state.rendered; i < target; i++) {
      const item = feedItem(state.steps[i]);
      if (i === target - 1 && state.rendered > 0) item.classList.add('is-new');
      feed.append(item);
    }
  }
  state.rendered = target;
  for (const item of feed.children) {
    const i = Number(item.dataset.step);
    item.classList.toggle('is-current', i === state.index);
    const step = state.steps[i];
    const relevant = !state.filter || item.dataset.actor === state.filter
      || (step.kind === 'ballot' && (step.votes[state.filter] || Object.values(step.votes).includes(state.filter)))
      || step.kind === 'result';
    item.classList.toggle('is-dimmed', !relevant);
  }
  const atEnd = state.index >= state.steps.length - 1;
  $('feed-next').hidden = atEnd;
  $('feed-next-text').textContent = state.playing ? tr('播放中…', 'Playing…') : tr('按 → 或「下一則」繼續', 'Press → or Next to continue');
}

function scrollToCurrent(force = false) {
  const item = $('feed').lastElementChild;
  if (!item) return;
  const hint = $('feed-next');
  const rect = item.getBoundingClientRect();
  const anchorBottom = (!hint.hidden ? hint : item).getBoundingClientRect().bottom;
  let topLimit = document.querySelector('.topbar').getBoundingClientRect().bottom;
  const strip = $('strip');
  // Reserve the pinned height, not the strip's current position below the hero.
  // Otherwise the first advance stops short by the remaining hero height.
  topLimit += strip.offsetHeight + $('filter-bar').offsetHeight;
  topLimit += 12;
  const bottomLimit = $('dock').querySelector('.dock-inner').getBoundingClientRect().top - 20;
  let delta = 0;
  if (anchorBottom > bottomLimit) delta = anchorBottom - bottomLimit;      // bring the newest item above the dock
  if (rect.top - delta < topLimit || rect.top < topLimit) delta = rect.top - topLimit; // tall or scrolled-past: align its top
  if (Math.abs(delta) > 2) {
    window.scrollBy({ top: delta, behavior: force || reducedMotion() ? 'auto' : 'smooth' });
  }
}

// ---------------------------------------------------------------- table ring & strip

function seatPositions(n) {
  return Array.from({ length: n }, (_, i) => {
    const a = (-90 + (360 / n) * i) * (Math.PI / 180);
    return { x: 50 + 38 * Math.cos(a), y: 50 + 38 * Math.sin(a) };
  });
}

function seatClasses(name, step) {
  const alive = new Set(step.alive);
  const cls = [];
  if (!alive.has(name)) cls.push('is-out');
  if ((step.kind === 'speech' || step.kind === 'trpg-action' || step.kind === 'trpg-roll') && step.actor === name) cls.push('is-speaking');
  if (step.kind === 'speech' && step.target === name) cls.push('is-target');
  if (step.kind === 'dawn' && step.victim === name) cls.push('is-victim');
  if (step.kind === 'ballot' && step.expelled.includes(name)) cls.push('is-expelled');
  if (state.filter === name) cls.push('is-filter');
  return cls;
}

function seatButton(name, step, compact) {
  const btn = el('button', ['seat', ...seatClasses(name, step)].join(' '));
  btn.type = 'button';
  btn.style.setProperty('--h', person(name).hue);
  btn.setAttribute('aria-pressed', String(state.filter === name));
  btn.append(avatar(name, compact ? 'sm' : 'md'));
  const nameNode = el('span', 'seat-name', shortLabel(name));
  btn.append(nameNode);
  if (step.party && step.party[name]) {
    const m = step.party[name];
    btn.append(el('span', `seat-hp ${m.hp <= 0 ? 'is-zero' : m.hp <= Math.ceil(m.maxHp / 2) ? 'is-low' : ''}`, `HP ${m.hp}/${m.maxHp}`));
  } else if (state.trpg && person(name).role === 'gm') {
    btn.append(el('span', 'seat-hp seat-gm', 'GM'));
  } else if (!compact && person(name).model) {
    btn.append(el('span', 'seat-model', person(name).model));
  }
  if (step.kind === 'ballot') {
    const n = Object.values(step.votes).filter(t => t === name).length;
    if (n) btn.append(el('span', 'seat-votes', String(n)));
  }
  const sr = [];
  sr.push(new Set(step.alive).has(name) ? tr('在場', 'in play') : tr('已出局', 'out'));
  if (step.actor === name && step.kind === 'speech') sr.push(tr('發言中', 'speaking'));
  btn.append(el('span', 'sr-only', `, ${sr.join(', ')}`));
  const who = person(name);
  btn.title = [who.fullName, who.title].filter(Boolean).join(' · ') || tr('只看此玩家', 'Focus on this player');
  btn.onclick = () => toggleFilter(name);
  return btn;
}

function arrowPath(from, to) {
  const dx = to.x - from.x, dy = to.y - from.y;
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len, uy = dy / len;
  const pad = 7.5;
  const s = { x: from.x + ux * pad, y: from.y + uy * pad };
  const e = { x: to.x - ux * (pad + 1.5), y: to.y - uy * (pad + 1.5) };
  const bend = 6;
  const c = { x: (s.x + e.x) / 2 - uy * bend, y: (s.y + e.y) / 2 + ux * bend };
  return `M${s.x.toFixed(2)} ${s.y.toFixed(2)} Q${c.x.toFixed(2)} ${c.y.toFixed(2)} ${e.x.toFixed(2)} ${e.y.toFixed(2)}`;
}

function renderRing(step) {
  const ring = $('ring');
  ring.querySelectorAll('.seat').forEach(n => n.remove());
  const pos = seatPositions(state.roster.length);
  const where = new Map();
  state.roster.forEach((name, i) => {
    where.set(name, pos[i]);
    const btn = seatButton(name, step, false);
    btn.style.left = `${pos[i].x}%`;
    btn.style.top = `${pos[i].y}%`;
    ring.append(btn);
  });

  const svg = $('ring-arrows');
  svg.replaceChildren();
  const ns = 'http://www.w3.org/2000/svg';
  const defs = document.createElementNS(ns, 'defs');
  const marker = document.createElementNS(ns, 'marker');
  marker.setAttribute('id', 'arrowhead');
  marker.setAttribute('viewBox', '0 0 10 10');
  marker.setAttribute('refX', '7');
  marker.setAttribute('refY', '5');
  marker.setAttribute('markerWidth', '4.5');
  marker.setAttribute('markerHeight', '4.5');
  marker.setAttribute('orient', 'auto-start-reverse');
  const head = document.createElementNS(ns, 'path');
  head.setAttribute('d', 'M0 0L10 5L0 10z');
  head.setAttribute('class', 'arrowhead');
  marker.append(head);
  defs.append(marker);
  svg.append(defs);

  const draw = (from, to, cls) => {
    const a = where.get(from), b = where.get(to);
    if (!a || !b || from === to) return;
    const path = document.createElementNS(ns, 'path');
    path.setAttribute('d', arrowPath(a, b));
    path.setAttribute('class', `arrow ${cls}`);
    path.setAttribute('marker-end', 'url(#arrowhead)');
    svg.append(path);
  };
  if (step.kind === 'ballot') {
    for (const [voter, target] of Object.entries(step.votes)) draw(voter, target, step.expelled.includes(target) ? 'arrow-out' : 'arrow-vote');
  } else if (step.kind === 'speech' && step.target) {
    draw(step.actor, step.target, `arrow-${step.stance || 'to'}`);
  }

  const center = $('ring-center');
  center.replaceChildren();
  const big = el('span', 'center-big');
  const small = el('span', 'center-small');
  if (step.kind === 'speech' || step.kind === 'trpg-action') {
    big.append(svgIcon('ui-speech', 'center-svg'));
    small.textContent = shortLabel(step.actor);
  } else if (step.kind === 'trpg-scene') {
    big.append(svgIcon('ui-scene', 'center-svg'));
    small.textContent = tr(`場景 ${step.scene}`, `Scene ${step.scene}`);
  } else if (step.kind === 'trpg-roll') {
    big.classList.add('center-die');
    big.textContent = String(step.d20);
    small.textContent = step.success ? tr('檢定成功', 'PASS') : tr('檢定失敗', 'FAIL');
  } else if (step.kind === 'trpg-change') {
    if (step.hpDelta < 0) {
      big.classList.add('center-die');
      big.textContent = String(step.hpDelta);
    } else {
      big.append(svgIcon('ui-change', 'center-svg'));
    }
    small.textContent = shortLabel(step.actor);
  } else if (step.kind === 'trpg-resolution') {
    big.append(svgIcon('ui-resolution', 'center-svg'));
    small.textContent = tr('結算', 'Resolved');
  } else if (step.kind === 'dawn') {
    big.append(svgIcon('ui-dawn', 'center-svg'));
    small.textContent = tr(`第 ${step.day} 日`, `Day ${step.day}`);
  } else if (step.kind === 'ballot') {
    big.append(svgIcon('ui-ballot', 'center-svg'));
    small.textContent = tr('投票', 'Vote');
  } else {
    big.append(svgIcon('ui-result', 'center-svg'));
    small.textContent = resultInfo(step.winner).text;
  }
  center.append(big, small);

  $('alive-count').textContent = tr(`在場 ${step.alive.length}/${state.roster.length}`, `${step.alive.length}/${state.roster.length} seated`);
  $('table-hint').textContent = state.trpg
    ? tr('點選角色可只看其行動與檢定。', 'Tap a character to focus on their actions and checks.')
    : step.kind === 'ballot'
      ? tr('箭嘴＝誰投誰。點選玩家可只看其紀錄。', 'Arrows show who voted for whom. Tap a player to focus.')
      : tr('點選玩家可只看其發言與投票。', 'Tap a player to focus on their speeches and votes.');
}

function renderStrip(step) {
  const strip = $('strip');
  const previous = strip.scrollLeft;
  strip.replaceChildren(...state.roster.map(name => seatButton(name, step, true)));
  // Follow an off-screen speaker without moving the page or overriding a manual pan.
  strip.scrollLeft = previous;
  const active = strip.querySelector('.is-speaking, .is-victim, .is-expelled');
  if (active && strip.scrollWidth > strip.clientWidth && !state.filter) {
    const left = active.offsetLeft;
    if (left < previous || left + active.offsetWidth > previous + strip.clientWidth) {
      strip.scrollTo({ left: left + (active.offsetWidth - strip.clientWidth) / 2, behavior: reducedMotion() ? 'auto' : 'smooth' });
    }
  }
}

function renderChapters() {
  const list = $('chapters');
  list.replaceChildren();
  const seen = [];
  for (const step of state.steps.slice(0, state.index + 1)) {
    const last = seen[seen.length - 1];
    if (last && last.chapter === step.chapter) last.count++;
    else seen.push({ chapter: step.chapter, start: step.i, count: 1, step });
  }
  for (const ch of seen) {
    const current = ch === seen[seen.length - 1];
    const li = el('li', current ? 'chapter is-current' : 'chapter');
    const btn = el('button', 'chapter-btn');
    btn.type = 'button';
    btn.append(el('span', 'chapter-dot'), el('span', 'chapter-title', chapterTitle(ch.step)));
    if (ch.step.kind === 'speech' || ch.step.kind === 'dawn') {
      const speeches = state.steps.slice(ch.start, state.index + 1).filter(s => s.chapter === ch.chapter && s.kind === 'speech').length;
      if (speeches) btn.append(el('span', 'chapter-count', tr(`${speeches} 則`, `${speeches}`)));
    }
    if (current) btn.setAttribute('aria-current', 'step');
    btn.onclick = () => go(ch.start);
    li.append(btn);
    list.append(li);
  }
  if (state.index < state.steps.length - 1) {
    const li = el('li', 'chapter is-locked');
    li.append(el('span', 'chapter-dot'), el('span', 'chapter-title', tr('未揭曉…', 'Still to come…')));
    list.append(li);
  }
  // Scroll just the chapter list; scrollIntoView would also move the transcript.
  const panel = list.parentElement;
  panel.scrollTop = panel.scrollHeight - panel.clientHeight;
}

// ---------------------------------------------------------------- render loop

function renderDock(step) {
  const total = state.steps.length;
  $('progress').textContent = `${state.index + 1} / ${total}`;
  $('step-meta').textContent = step.kind === 'result' ? kindLabel(step.kind) : `${step.dayLabel} · ${kindLabel(step.kind)}`;
  const scrub = $('scrub');
  scrub.max = String(total);
  scrub.value = String(state.index + 1);
  scrub.style.setProperty('--pct', `${total > 1 ? (state.index / (total - 1)) * 100 : 100}%`);
  scrub.setAttribute('aria-valuetext', tr(`第 ${state.index + 1} 則，共 ${total} 則`, `Step ${state.index + 1} of ${total}`));
  $('first').disabled = state.index === 0;
  $('prev').disabled = state.index === 0;
  $('next').disabled = state.index >= total - 1;
}

function renderFilterBar() {
  const bar = $('filter-bar');
  bar.hidden = !state.filter;
  if (state.filter) $('filter-text').textContent = tr(`只看：${label(state.filter)}`, `Focusing on ${label(state.filter)}`);
}

function render({ scroll = true } = {}) {
  const step = state.steps[state.index];
  if (!step) return;
  renderFeed();
  renderRing(step);
  renderStrip(step);
  renderChapters();
  renderDock(step);
  renderFilterBar();
  renderCast();
  if (scroll) requestAnimationFrame(() => scrollToCurrent());
}

function persistUrl() {
  const stage = $('stage-link');
  stage.hidden = !isClassic(state.game);
  if (!stage.hidden) {
    stage.title = tr('在 3D 公開圓桌繼續', 'Continue at the public 3D table');
    stage.href = `./3d.html?mode=classic&game=${encodeURIComponent(state.game.game_id)}&lang=${state.zh?'zh':'en'}&publicStep=${state.index+1}`;
  }
  url.searchParams.set('lang', state.zh ? 'zh' : 'en');
  if (state.game) url.searchParams.set('game', state.game.game_id);
  if (state.steps.length) url.searchParams.set('step', String(state.index + 1));
  history.replaceState(null, '', url);
}

function go(i, { fromPlayback = false } = {}) {
  if (!state.steps.length) return;
  const clamped = Math.max(0, Math.min(i, state.steps.length - 1));
  if (clamped === state.index) return;
  state.index = clamped;
  if (!fromPlayback) schedulePlayback();
  render();
  persistUrl();
}

function toggleFilter(name) {
  state.filter = state.filter === name ? null : name;
  render({ scroll: false });
}

// ---------------------------------------------------------------- playback

function stepDuration(step) {
  const text = step.text || step.narration || step.reason || step.note || (step.kind === 'trpg-resolution' && step.outcome);
  if (!text) return 3200;
  const ms = /[\u3400-\u9fff]/.test(text) ? text.length * 45 : text.split(/\s+/).length * 220;
  return state.trpg ? Math.max(3200, Math.min(16000, ms + 1800)) : Math.max(2400, Math.min(9000, ms + 800));
}

function updatePlayButton() {
  const btn = $('play');
  btn.classList.toggle('is-playing', state.playing);
  btn.setAttribute('aria-pressed', String(state.playing));
  btn.setAttribute('aria-label', state.playing ? tr('暫停自動播放（空白鍵）', 'Pause (Space)') : tr('自動播放（空白鍵）', 'Autoplay (Space)'));
  $('speed').textContent = `${state.speed}×`;
}

function schedulePlayback() {
  clearTimeout(state.timer);
  if (!state.playing) return;
  if (state.index >= state.steps.length - 1) {
    state.playing = false;
    updatePlayButton();
    renderFeed();
    return;
  }
  state.timer = setTimeout(() => {
    go(state.index + 1, { fromPlayback: true });
    schedulePlayback();
  }, stepDuration(state.steps[state.index]) / state.speed);
}

function togglePlay() {
  state.playing = !state.playing;
  if (state.playing && state.index >= state.steps.length - 1) {
    state.index = -1;
    state.rendered = 0;
    $('feed').replaceChildren();
    go(0, { fromPlayback: true });
  }
  updatePlayButton();
  renderFeed();
  schedulePlayback();
}

// ---------------------------------------------------------------- loading

function populateArchive(selectedId) {
  const select = $('archive');
  select.replaceChildren(...state.games.map((g, i) => {
    const kind = isTrpg(g)
      ? tr('圖文跑團 TRPG', 'Illustrated TRPG')
      : isClassic(g) ? tr('傳統狼人殺', 'Werewolf') : tr('一夜狼人殺', 'One Night');
    const num = Number(String(g.game_id).replace(/\D/g, '')) || i + 1;
    return new Option(`${kind} · #${num}`, g.game_id);
  }));
  if (state.games.some(g => g.game_id === selectedId)) select.value = selectedId;
}

async function loadOneNight(base) {
  let notice = '';
  let day = null;
  if (state.zh) {
    day = await fetchJson(`${base}day_result_zh.json`, { optional: true });
    if (!day) notice = tr('此存檔只提供英文發言，以下顯示原文。', '');
  }
  day ??= await fetchJson(`${base}day_result.json`);
  const [votes, result, manifest] = await Promise.all([
    fetchJson(`${base}vote_result.json`),
    fetchJson(`${base}resolve_result.json`),
    fetchJson(`${base}manifest.json`, { optional: true }).catch(() => null),
  ]);
  const speeches = (day.day_trace || []).filter(x => x.type === 'speech').map(x => ({
    speaker: x.player_name, text: x.speech, target: x.target, stance: x.stance,
    claim: x.claimed_role, stale: x.live?.stale,
  }));
  const voteMap = votes.votes || {};
  const seatOrder = (manifest?.harness?.seats || []).map(s => s.name).filter(Boolean);
  const players = seatOrder.length ? seatOrder : Object.keys(voteMap).length ? Object.keys(voteMap) : [...new Set(speeches.map(s => s.speaker))];
  const models = Object.fromEntries((manifest?.harness?.seats || []).map(s => [s.name, s.meta?.model || s.provider_model || '']));
  return {
    notice, models,
    report: { players, winner: result.outcome, days: [{ day: 1, speeches, votes: voteMap, expelled: votes.executed }] },
  };
}

async function loadGame({ keep = false } = {}) {
  const gen = ++state.generation;
  const game = state.games.find(g => g.game_id === $('archive').value);
  if (!game) return;
  const requestedStep = Number(url.searchParams.get('step'));
  const keepIndex = keep ? state.index : Number.isSafeInteger(requestedStep) ? requestedStep - 1 : 0;
  const keepFilter = keep ? state.filter : null;
  state.playing = false;
  clearTimeout(state.timer);
  layoutCopy();
  setStatus(tr('讀取對局中…', 'Loading replay…'), 'loading');

  const base = `./data/games/${encodeURIComponent(game.game_id)}/`;
  try {
    const trpg = isTrpg(game);
    const oneNight = !trpg && !isClassic(game);
    let report, notice = '', models = {};
    const dirFile = trpg ? './trpg_cast.json' : oneNight ? './players.json' : './classic_cast.json';
    if (!(dirFile in state.directories)) {
      state.directories[dirFile] = await fetchJson(dirFile, { optional: true }).catch(() => null);
    }
    if (trpg) {
      report = await fetchJson(`${base}trpg_report.json`);
      models = report.models || {};
      if (state.zh && report.scenes.some(s => !s.narration_zh)) notice = '本場部分場景只提供英文原文。';
    } else if (oneNight) {
      ({ report, notice, models } = await loadOneNight(base));
    } else {
      report = await fetchJson(`${base}public_report.json`);
      if (state.zh && report.days.some(d => d.speeches.some(s => !s.zh))) notice = '本局部分發言只提供英文原文。';
    }
    if (gen !== state.generation) return;

    state.game = game;
    state.oneNight = oneNight;
    state.trpg = trpg;
    state.roster = report.players.slice();
    buildPeople(state.roster, { directory: state.directories[dirFile], models });
    state.steps = trpg ? buildTrpgSteps(report, base) : buildSteps(report, oneNight);
    state.index = Math.max(0, Math.min(keepIndex, state.steps.length - 1));
    state.filter = keepFilter && state.roster.includes(keepFilter) ? keepFilter : null;
    state.rendered = 0;
    $('feed').replaceChildren();

    const num = Number(String(game.game_id).replace(/\D/g, '')) || '';
    $('mode-badge').textContent = trpg
      ? tr('圖文跑團 TRPG', 'Illustrated TRPG')
      : oneNight ? tr('一夜狼人殺', 'One Night Werewolf') : tr('傳統狼人殺', 'Classic Werewolf');
    $('mode-badge').dataset.mode = trpg ? 'trpg' : oneNight ? 'one-night' : 'classic';
    const hero = document.querySelector('.game-hero');
    if (trpg) hero.removeAttribute('data-plate');
    else hero.dataset.plate = $('mode-badge').dataset.mode;
    $('size-badge').textContent = trpg
      ? tr(`1 位 GM + ${state.roster.length - 1} 位冒險者`, `1 GM + ${state.roster.length - 1} Adventurers`)
      : tr(`${state.roster.length} 位 AI 玩家`, `${state.roster.length} AI players`);
    $('game-title').textContent = trpg
      ? `${state.zh ? report.adventure.title_zh : report.adventure.title} · #${num}`
      : tr(`第 ${num} 局`, `Game ${num}`);
    $('hero-note').textContent = trpg
      ? (state.zh ? report.adventure.premise_zh : report.adventure.premise)
      : tr(
          '公開視角重播：逐則揭曉，不會預先透露結局。',
          'Public-view replay, revealed one event at a time — no spoilers ahead.'
        );

    setStatus(notice || '', 'info');
    $('app').hidden = false;
    $('dock').hidden = false;
    render({ scroll: false });
    persistUrl();
    if (state.index > 0) requestAnimationFrame(() => scrollToCurrent(true));
    else if (!keep) window.scrollTo(0, 0);
  } catch (err) {
    if (gen !== state.generation) return;
    $('app').hidden = true;
    $('dock').hidden = true;
    setStatus(`${tr('無法讀取戰報', 'Unable to load replay')}: ${err.message}`, 'error', 'game');
  }
}

async function init() {
  layoutCopy();
  setStatus(tr('讀取對局目錄中…', 'Loading archive…'), 'loading');
  try {
    const data = await fetchJson('./data/index.json');
    state.games = Array.isArray(data?.games) ? data.games : [];
    populateArchive(url.searchParams.get('game'));
    if (state.games.length) await loadGame();
    else setStatus(tr('暫無已完成對局。', 'No completed games yet.'), 'empty');
  } catch (err) {
    setStatus(`${tr('無法讀取目錄', 'Cannot load archive')}: ${err.message}`, 'error', 'index');
  }
}

// ---------------------------------------------------------------- events

$('first').onclick = () => go(0);
$('prev').onclick = () => go(state.index - 1);
$('next').onclick = () => go(state.index + 1);
$('play').onclick = togglePlay;
$('speed').onclick = () => {
  state.speed = state.speed === 1 ? 2 : state.speed === 2 ? 3 : 1;
  updatePlayButton();
  schedulePlayback();
};
$('scrub').oninput = e => go(Number(e.target.value) - 1);
$('filter-clear').onclick = () => { state.filter = null; render({ scroll: false }); };
$('archive').onchange = () => { url.searchParams.delete('step'); state.filter = null; loadGame(); };
$('lang').onclick = () => {
  state.zh = !state.zh;
  layoutCopy();
  populateArchive($('archive').value);
  if (state.games.length) loadGame({ keep: true });
  persistUrl();
};
$('retry').onclick = () => (state.errorMode === 'index' ? init() : loadGame({ keep: true }));

document.addEventListener('keydown', e => {
  if (e.altKey || e.ctrlKey || e.metaKey) return;
  if ($('app').hidden || !state.steps.length) return;
  const t = e.target;
  if (t instanceof Element && (t.matches('select, input, textarea') || t.isContentEditable)) return;
  if (e.key === 'ArrowRight' || e.key === 'j') { e.preventDefault(); go(state.index + 1); }
  else if (e.key === 'ArrowLeft' || e.key === 'k') { e.preventDefault(); go(state.index - 1); }
  else if (e.key === ' ' && !(t instanceof HTMLButtonElement)) { e.preventDefault(); togglePlay(); }
  else if (e.key === 'Home') { e.preventDefault(); go(0); }
  else if (e.key === 'Escape' && state.filter) { state.filter = null; render({ scroll: false }); }
});

init();
