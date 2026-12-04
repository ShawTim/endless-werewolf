// Endless Werewolf · public, spoiler-free replay reader.
// Reads only public artefacts (public_report.json, day/vote/resolve results, manifest models).
// Nothing beyond the current step is ever rendered.
const $ = id => document.getElementById(id);
const url = new URL(location.href);

const state = {
  zh: url.searchParams.get('lang') !== 'en',
  games: [],
  game: null,
  oneNight: false,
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
  directories: {},     // players.json (One Night) / classic_cast.json (Classic): names, icons, personas
};

const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const tr = (cn, en) => (state.zh ? cn : en);
const isClassic = g => g?.game === 'classic-werewolf';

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

function avatar(name, size = 'md') {
  const p = person(name);
  const node = el('span', `avatar avatar-${size}`, p.icon);
  node.style.setProperty('--h', p.hue);
  node.setAttribute('aria-hidden', 'true');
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
  const out = [];
  let alive = report.players.slice();
  const speechCount = new Map();
  const dayLabel = d => tr(`第 ${d} 日`, `Day ${d}`);

  for (const d of report.days) {
    if (!oneNight) {
      alive = d.survivors.slice();
      out.push({ kind: 'dawn', day: d.day, chapter: `d${d.day}`, victim: d.dawnVictim, alive: alive.slice() });
    }
    for (const s of d.speeches) {
      const n = (speechCount.get(s.speaker) || 0) + 1;
      speechCount.set(s.speaker, n);
      out.push({
        kind: 'speech', day: d.day, chapter: `d${d.day}`, actor: s.speaker, turn: n,
        text: state.zh ? (s.zh ?? s.text) : s.text,
        target: s.target ?? null, stance: s.stance ?? null, claim: s.claim ?? null,
        stale: s.stale ?? null, alive: alive.slice(),
      });
    }
    if (d.votes && Object.keys(d.votes).length) {
      const expelled = Array.isArray(d.expelled) ? d.expelled : d.expelled ? [d.expelled] : [];
      alive = alive.filter(n => !expelled.includes(n));
      out.push({ kind: 'ballot', day: d.day, chapter: `v${d.day}`, votes: d.votes, expelled, alive: alive.slice() });
    }
  }
  out.push({
    kind: 'result', day: report.days.length, chapter: 'end', winner: report.winner, alive: alive.slice(),
    stats: {
      days: report.days.length,
      speeches: out.filter(s => s.kind === 'speech').length,
      survivors: alive.length,
      total: report.players.length,
    },
  });
  out.forEach((s, i) => { s.dayLabel = s.kind === 'result' ? tr('結局', 'Finale') : dayLabel(s.day); s.i = i; });
  return out;
}

function chapterTitle(step) {
  if (step.kind === 'result') return tr('結局', 'Finale');
  if (step.kind === 'ballot') return tr(`第 ${step.day} 日 · 投票`, `Day ${step.day} · Vote`);
  return state.oneNight ? tr('白天討論', 'Day discussion') : tr(`第 ${step.day} 日 · 討論`, `Day ${step.day} · Discussion`);
}

function kindLabel(kind) {
  return ({
    dawn: tr('天亮', 'Dawn'), speech: tr('發言', 'Speech'),
    ballot: tr('票型', 'Ballot'), result: tr('結局', 'Finale'),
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
    state.people.set(name, {
      label: primary,
      alt,
      icon: entry?.icon || initials(primary),
      hue: entry?.color !== undefined ? hueFromInt(entry.color) : PALETTE[i % PALETTE.length],
      model: models?.[name] || '',
      title: entry ? (state.zh ? entry.title_zh || '' : entry.title || '') : '',
      altTitle: entry ? (state.zh ? entry.title || '' : entry.title_zh || '') : '',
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
    const icon = el('span', 'dawn-icon', '☀');
    icon.setAttribute('aria-hidden', 'true');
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

  // result
  const info = resultInfo(step.winner);
  const card = el('div', `result-card tone-${info.tone}`);
  card.append(
    el('p', 'card-kicker', tr('對局結束', 'Game over')),
    el('p', 'result-title', info.text),
  );
  const stats = el('dl', 'result-stats');
  const rows = [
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
  card.append(el('p', 'result-note', tr(
    '戰報只收錄公開過程；私密身分與思考紀錄不會出現。',
    'Only the public record is shown — private roles and reasoning stay hidden.'
  )));
  const actions = el('div', 'result-actions');
  const again = el('button', 'btn btn-subtle', tr('從頭重看', 'Replay from start'));
  again.type = 'button';
  again.onclick = () => go(0);
  actions.append(again);
  if (state.oneNight) {
    const link = el('a', 'btn btn-subtle', tr('3D 圓桌重播 ↗', '3D table replay ↗'));
    link.href = `./3d.html?game=${encodeURIComponent(state.game.game_id)}&lang=${state.zh ? 'zh' : 'en'}`;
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
  if (getComputedStyle(strip).display !== 'none') topLimit = Math.max(topLimit, strip.getBoundingClientRect().bottom);
  if (!$('filter-bar').hidden) topLimit = Math.max(topLimit, $('filter-bar').getBoundingClientRect().bottom);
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
  if (step.kind === 'speech' && step.actor === name) cls.push('is-speaking');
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
  const nameNode = el('span', 'seat-name', label(name));
  btn.append(nameNode);
  if (!compact && person(name).model) btn.append(el('span', 'seat-model', person(name).model));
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
  if (step.kind === 'speech') {
    big.textContent = '🎙';
    small.textContent = label(step.actor);
  } else if (step.kind === 'dawn') {
    big.textContent = '☀';
    small.textContent = tr(`第 ${step.day} 日`, `Day ${step.day}`);
  } else if (step.kind === 'ballot') {
    big.textContent = '🗳';
    small.textContent = tr('投票', 'Vote');
  } else {
    big.textContent = '★';
    small.textContent = resultInfo(step.winner).text;
  }
  center.append(big, small);

  $('alive-count').textContent = tr(`在場 ${step.alive.length}/${state.roster.length}`, `${step.alive.length}/${state.roster.length} seated`);
  $('table-hint').textContent = step.kind === 'ballot'
    ? tr('箭嘴＝誰投誰。點選玩家可只看其紀錄。', 'Arrows show who voted for whom. Tap a player to focus.')
    : tr('點選玩家可只看其發言與投票。', 'Tap a player to focus on their speeches and votes.');
}

function renderStrip(step) {
  const strip = $('strip');
  strip.replaceChildren(...state.roster.map(name => seatButton(name, step, true)));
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
}

// ---------------------------------------------------------------- render loop

function renderDock(step) {
  const total = state.steps.length;
  $('progress').textContent = `${state.index + 1} / ${total}`;
  $('step-meta').textContent = `${step.dayLabel} · ${kindLabel(step.kind)}`;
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
  url.searchParams.set('lang', state.zh ? 'zh' : 'en');
  if (state.game) url.searchParams.set('game', state.game.game_id);
  if (state.steps.length) url.searchParams.set('step', String(state.index + 1));
  history.replaceState(null, '', url);
}

function go(i, { fromPlayback = false } = {}) {
  if (!state.steps.length) return;
  const clamped = Math.max(0, Math.min(i, state.steps.length - 1));
  if (!fromPlayback) schedulePlayback();
  if (clamped === state.index) return;
  state.index = clamped;
  render();
  persistUrl();
}

function toggleFilter(name) {
  state.filter = state.filter === name ? null : name;
  render({ scroll: false });
}

// ---------------------------------------------------------------- playback

function stepDuration(step) {
  if (step.kind !== 'speech') return 3200;
  const text = step.text || '';
  const ms = /[\u3400-\u9fff]/.test(text) ? text.length * 45 : text.split(/\s+/).length * 220;
  return Math.max(2400, Math.min(9000, ms + 800));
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
    const kind = isClassic(g) ? tr('傳統狼人殺', 'Werewolf') : tr('一夜狼人殺', 'One Night');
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
  const keepIndex = keep ? state.index : Math.max(0, Number(url.searchParams.get('step') || 1) - 1);
  const keepFilter = keep ? state.filter : null;
  state.playing = false;
  clearTimeout(state.timer);
  layoutCopy();
  setStatus(tr('讀取對局中…', 'Loading replay…'), 'loading');

  const base = `./data/games/${encodeURIComponent(game.game_id)}/`;
  try {
    const oneNight = !isClassic(game);
    let report, notice = '', models = {};
    const dirFile = oneNight ? './players.json' : './classic_cast.json';
    if (!(dirFile in state.directories)) {
      state.directories[dirFile] = await fetchJson(dirFile, { optional: true }).catch(() => null);
    }
    if (oneNight) {
      ({ report, notice, models } = await loadOneNight(base));
    } else {
      report = await fetchJson(`${base}public_report.json`);
      if (state.zh && report.days.some(d => d.speeches.some(s => !s.zh))) notice = '本局部分發言只提供英文原文。';
    }
    if (gen !== state.generation) return;

    state.game = game;
    state.oneNight = oneNight;
    state.roster = report.players.slice();
    buildPeople(state.roster, { directory: state.directories[dirFile], models });
    state.steps = buildSteps(report, oneNight);
    state.index = Math.max(0, Math.min(keepIndex, state.steps.length - 1));
    state.filter = keepFilter && state.roster.includes(keepFilter) ? keepFilter : null;
    state.rendered = 0;
    $('feed').replaceChildren();

    const num = Number(String(game.game_id).replace(/\D/g, '')) || '';
    $('mode-badge').textContent = oneNight ? tr('一夜狼人殺', 'One Night Werewolf') : tr('傳統狼人殺', 'Classic Werewolf');
    $('mode-badge').dataset.mode = oneNight ? 'one-night' : 'classic';
    $('size-badge').textContent = tr(`${state.roster.length} 位 AI 玩家`, `${state.roster.length} AI players`);
    $('game-title').textContent = tr(`第 ${num} 局`, `Game ${num}`);
    $('hero-note').textContent = tr(
      '公開視角重播：逐則揭曉，不會預先透露結局。',
      'Public-view replay, revealed one event at a time — no spoilers ahead.'
    );

    setStatus(notice || '', 'info');
    $('app').hidden = false;
    $('dock').hidden = false;
    render({ scroll: false });
    persistUrl();
    if (state.index > 0) setTimeout(() => scrollToCurrent(true), 60);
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
