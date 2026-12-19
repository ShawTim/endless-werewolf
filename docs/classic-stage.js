/** Public-only presenter for the shared 3D stage. No role or model state. */
import { classicSteps, publicRecord } from './classic-replay.js';

const $ = (id) => document.getElementById(id);
const make = (tag, css, text) => {
  const el = document.createElement(tag);
  el.className = css;
  if (text != null) el.textContent = text;
  return el;
};
const tr = (zh) => (cn, en) => (zh ? cn : en);
const gameNo = (id) => String(Number(id.split('_').pop())).padStart(3, '0');
const dayName = (day, zh) => (zh ? `第 ${day} 日` : `Day ${day}`);
const publicName = (p, zh) => (zh ? p.name_zh : p.name.replace(/^The /, ''));

// The roster index is the only routing authority. Never substitute a private
// One Night record for a missing, stale, or unrecognised public report.
export async function loadClassic(params, read) {
  const index = await read('./data/index.json');
  const games = index.games.filter(
    (g) => g.game === 'classic-werewolf' && /^[a-z][a-z0-9-]*_\d+$/.test(g.game_id),
  );
  const requested = params.get('game');
  const game = requested ? games.find((g) => g.game_id === requested) : games[0];
  if (!game) throw new Error('Classic replay unavailable');
  const [cast, report] = await Promise.all([
    read('./classic_cast.json'),
    read(`./data/games/${game.game_id}/public_report.json`),
  ]);
  if (report.players.length !== 8 || !report.days.length || !['village', 'wolves'].includes(report.winner))
    throw new Error('Invalid public report');
  const hasOneNight = index.games.some((g) => !g.game || g.game === 'werewolf');
  return { game, games, cast, report, hasOneNight };
}

export function classicArchive(archive, games, current, zh) {
  const t = tr(zh);
  const group = make('div', 'classic-list');
  group.append(make('h4', '', t('傳統狼人殺 · 公開視角', 'Classic · Public view')));
  for (const { game_id: id } of games) {
    const link = make(
      'a',
      'game-item' + (id === current ? ' active' : ''),
      `${t('第 ', 'Game ')}${gameNo(id)}${t(' 局', '')}`,
    );
    link.href = `./3d.html?mode=classic&game=${encodeURIComponent(id)}&lang=${zh ? 'zh' : 'en'}`;
    group.append(link);
  }
  archive.append(group);
}

export function createClassicPanel(data, players, { jump, gallery, portrait, ballot }) {
  const { game, report, games } = data;
  const id = game.game_id;
  const label = (name) =>
    publicName(
      players.find((p) => p.name === name),
      zh,
    );
  let zh, t, steps, at;
  const nav = $('story-phase-nav');
  const seek = make('input', 'classic-seek');
  seek.type = 'range';
  seek.min = 1;
  seek.step = 1;
  seek.addEventListener('input', () => jump(Number(seek.value) - 1));
  const chapters = make('div', 'classic-chapters');
  nav.replaceChildren(seek, chapters);
  const roster = make('div', 'classic-roster');
  $('dynamics-body').replaceChildren(roster);
  const reader = make('a', 'btn');
  reader.id = 'classic-reader';
  $('story-log').after(reader);
  const rules = $('classic-rules');
  rules.querySelector('button').onclick = () => rules.close();
  const outcome = make('div', 'classic-outcome');
  $('story-content').append(outcome);
  const setLanguage = (lang) => {
    zh = lang === 'zh';
    t = tr(zh);
    steps = classicSteps(report, zh, label).map((s) => ({
      ...s,
      body: s.text,
      phase: { dawn: 'night', speech: 'day', ballot: 'vote', result: 'resolve' }[s.type],
    }));
    seek.max = steps.length;
    seek.setAttribute('aria-label', t('戰報時間軸', 'Public timeline'));
    document.title = t('傳統狼人殺 · 3D 公開重播', 'Classic Werewolf · 3D public replay');
    document.querySelector('.brand .sub').textContent = t('八人議會', 'Classic');
    $('story-log').textContent = t('公開戰報', 'Public log');
    $('story-game-id').textContent = `#${gameNo(id)}`;
    reader.textContent = t('2D 閱讀', '2D reader');
    $('dynamics-title').textContent = t('玩家名冊', 'COUNCIL ROLL');
    $('story-close').title = t('返回對局庫', 'Back to replays');
    $('story-close').setAttribute('aria-label', $('story-close').title);
    rules.querySelector('h2').textContent = t('傳統狼人殺 · 八人局', 'Classic Werewolf · Eight seats');
    rules.querySelector('p').textContent = t(
      '兩名狼人、一名預言家、五名村民。夜裡狼人選擇獵殺目標，預言家查驗一人。天亮後倖存者討論，再同步投票。最高票者被放逐，平票無人出局。',
      'Two wolves, one seer, five villagers. The pack chooses a victim at night and the seer checks one player. At dawn the survivors debate and vote simultaneously. The highest vote expels one player; a tie expels nobody.',
    );
    rules.querySelector('small').textContent = t(
      '狼人全數出局，村民勝出。狼人數目達到其餘生還者人數，狼人勝出。公開重播只展示天亮公告、發言、票型與勝方，不揭露個人身份。',
      'The village wins when all wolves are out. The wolves win at parity. This public replay contains only dawn announcements, speeches, ballots and the winning team. Individual roles stay hidden.',
    );
    const archive = $('archive-list');
    archive.replaceChildren();
    classicArchive(archive, games, id, zh);
    if (data.hasOneNight) {
      const other = make('a', 'btn classic-other', t('一夜狼人殺 · 全知視角 ↗', 'One Night · Full reveal ↗'));
      other.href = `./3d.html?lang=${lang}`;
      archive.append(other);
    }
    return steps;
  };

  function status(name) {
    const exit = steps[at].out.find((item) => item.name === name);
    if (!exit) return t('在場', 'In play');
    return (
      dayName(exit.day, zh) +
      ' · ' +
      (exit.cause === 'night' ? t('夜間出局', 'Lost at night') : t('被放逐', 'Expelled'))
    );
  }
  function historyHTML(player) {
    const list = make('div', 'classic-history');
    list.append(make('h3', '', status(player.name)));
    for (const s of publicRecord(steps, at, player.name)) {
      const entry = make('div', 'agent-trace-card');
      entry.append(
        make('div', 'meta', `${dayName(s.day, zh)} · #${s.index + 1}`),
        make('p', '', s.vote ? t('投票 → ', 'Vote → ') + label(s.vote) : s.text),
      );
      list.append(entry);
    }
    if (list.children.length === 1)
      list.append(make('p', '', t('尚無公開發言或投票。', 'No public speeches or votes yet.')));
    return list.outerHTML;
  }
  function render(index, collapsed) {
    at = index;
    const s = steps[index];
    const lang = zh ? 'zh' : 'en';
    const address = new URL(location.href);
    address.searchParams.set('game', id);
    address.searchParams.set('publicStep', String(index + 1));
    address.searchParams.set('lang', lang);
    address.searchParams.delete('play');
    history.replaceState(null, '', address);
    $('story-log').href = `./?lang=${lang}#watch/${id}/${index + 1}`;
    reader.href = `./2d.html?lang=${lang}&game=${id}&step=${index + 1}`;
    $('story-phase-badge').textContent = s.title;
    $('story-kicker').textContent = t('傳統狼人殺 · 公開視角', 'CLASSIC · PUBLIC VIEW');
    const actor = players.find((p) => p.name === s.actor);
    $('story-title').textContent = actor
      ? label(s.actor)
      : { dawn: t('天亮了', 'Daybreak'), ballot: t('同步開票', 'Ballots revealed'), result: s.text }[s.type];
    $('story-avatar-icon').textContent = { dawn: '☾', ballot: '✦', result: '♛' }[s.type] || '';
    $('story-agent-sub').textContent = actor
      ? zh
        ? actor.title_zh
        : actor.title
      : t(
          `${s.alive.length} 人在場 · ${8 - s.alive.length} 人出局`,
          `${s.alive.length} in play · ${8 - s.alive.length} out`,
        );
    $('story-body').textContent =
      s.type === 'result'
        ? t(`歷時 ${s.day} 日。戰報不公開個別玩家身份。`, `After ${s.day} days. Individual roles remain private.`)
        : s.text;
    $('story-content').scrollTop = 0;
    $('story-prev').disabled = index === 0;
    $('story-next').disabled = index === steps.length - 1;
    $('story-progress').textContent = t(
      `公開戰報 · ${index + 1} / ${steps.length}`,
      `Public log · ${index + 1} / ${steps.length}`,
    );
    $('story-progress-fill').style.width = `${(100 * (index + 1)) / steps.length}%`;
    seek.value = index + 1;
    seek.setAttribute('aria-valuetext', `${index + 1} / ${steps.length} · ${s.title}`);
    chapters.replaceChildren();
    for (let i = 0; i <= index; i++) {
      const past = steps[i];
      if (past.type === 'speech') continue;
      const button = make(
        'button',
        '',
        past.type === 'dawn'
          ? dayName(past.day, zh)
          : past.type === 'ballot'
            ? t('開票', 'Votes')
            : t('結局', 'End'),
      );
      button.onclick = () => jump(i);
      chapters.append(button);
    }
    chapters.lastElementChild?.classList.add('active');
    chapters.lastElementChild?.setAttribute('aria-current', 'step');
    chapters.scrollLeft = chapters.scrollWidth;
    outcome.replaceChildren();
    if (s.type === 'result') {
      // Only the faction is public. A survivor is not necessarily a winner.
      const final = make('div', 'classic-summary');
      const talks = steps.filter((f) => f.actor).length;
      const ballots = steps.filter((f) => f.votes).length;
      for (const [n, caption] of [
        [s.day, t('日夜', 'Days')],
        [talks, t('發言', 'Speeches')],
        [ballots, t('投票輪次', 'Ballots')],
      ]) {
        const stat = make('div', '');
        stat.append(make('strong', '', n), make('small', '', caption));
        final.append(stat);
      }
      outcome.append(final);
    }
    if (s.votes) {
      for (const [target, n] of s.tally) {
        const entry = make('div', 'classic-tally' + (s.eliminated === target ? ' expelled' : ''));
        entry.append(make('strong', '', `${label(target)} · ${n} ${t('票', n === 1 ? 'vote' : 'votes')}`));
        const voters = make('div', '');
        for (const [who, to] of Object.entries(s.votes)) {
          if (to !== target) continue;
          const b = make('button', '', label(who));
          b.dataset.ballotSeat = players.findIndex((p) => p.name === who);
          b.setAttribute('aria-pressed', 'false');
          b.onclick = () => ballot(Number(b.dataset.ballotSeat));
          voters.append(b);
        }
        entry.append(voters);
        outcome.append(entry);
      }
      outcome.append(
        make(
          'small',
          '',
          t('按投票人追蹤票線，再按一次還原。', 'Select a voter to isolate their arrow. Select again to reset.'),
        ),
      );
    }
    $('dynamics-panel').classList.toggle('collapsed', collapsed);
    $('dynamics-toggle').setAttribute('aria-expanded', String(!collapsed));
    $('dynamics-sub').textContent = `${dayName(s.day, zh)} · ${s.alive.length}/8 ${t('在場', 'in play')}`;
    roster.replaceChildren();
    players.forEach((p) => {
      const row = make('button', 'classic-seat');
      row.classList.toggle('lost', !s.alive.includes(p.name));
      row.classList.toggle('current', p.name === s.actor);
      const img = new Image();
      img.src = portrait(p, 64);
      img.alt = '';
      const note = s.actor === p.name ? t('發言中', 'Speaking') : status(p.name);
      row.append(img, make('strong', '', label(p.name)), make('small', '', note));
      row.onclick = () => gallery(p.id);
      roster.append(row);
    });
  }
  return { render, setLanguage, historyHTML };
}
