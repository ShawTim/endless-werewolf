import { classicSteps } from './classic-replay.js';

/** Public replay projections. Never forward raw event payloads, night records or tool traces. */
export const kind = (game) =>
  ({
    'classic-werewolf': 'classic',
    trpg: 'trpg',
    'liars-dice': 'liars-dice',
    'ember-market': 'ember-market',
    local: 'local',
  })[game.game] ?? 'onenight';
export const number = (game) => String(Number(game.game_id.split('_').at(-1))).padStart(3, '0');
export const base = (game) => `./data/games/${encodeURIComponent(game.game_id)}/`;
export const modelName = (s) => s.display_name || s.provider_model || s.meta?.model || '';
export const tokens = (s) => (s.usage?.promptTokens ?? 0) + (s.usage?.completionTokens ?? 0);
export async function json(path) {
  const res = await fetch(path);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

// A seat is a sample, not a game. Multiple seats can share one model and a win.
export function benchmark(games) {
  const totals = new Map();
  for (const g of games) {
    if (kind(g) !== 'onenight' || g.demo || !Array.isArray(g.winners) || !g.seats?.length) continue;
    if (g.seats.some((s) => s.kind !== 'llm' || !modelName(s) || /mock/i.test(s.provider_model || modelName(s))))
      continue;
    for (const s of g.seats) {
      const name = modelName(s);
      const row = totals.get(name) ?? { name, n: 0, wins: 0, calls: 0, tokens: 0, measured: 0, games: new Set() };
      row.games.add(g.game_id);
      row.n++;
      if (g.winners.includes(s.name)) row.wins++;
      if (Number.isFinite(s.usage?.promptTokens) && Number.isFinite(s.usage?.completionTokens)) {
        row.measured++;
        row.tokens += tokens(s);
        row.calls += s.usage.calls ?? 0;
      }
      totals.set(name, row);
    }
  }
  return [...totals.values()]
    .map((row) => ({ ...row, rate: row.wins / row.n }))
    .sort((a, b) => b.rate - a.rate || b.n - a.n);
}

export function readSpectator(text) {
  const frames = text
    .split(/\r?\n/)
    .filter((s) => s.trim())
    .map((line) => {
      const frame = JSON.parse(line);
      if (
        !['phase', 'speech', 'announcement', 'outcome'].includes(frame?.type) ||
        typeof frame.text !== 'string' ||
        (frame.type === 'speech' && typeof frame.actor !== 'string') ||
        Object.keys(frame).some((k) => !['type', 'text', 'actor'].includes(k))
      )
        throw new Error('Expected public spectator JSONL');
      return { type: frame.type, text: frame.text, actor: frame.type === 'speech' ? frame.actor : null };
    });
  if (!frames.length || frames.length > 5000) throw new Error('Invalid frame count');
  return {
    game: 'local',
    game_id: 'local',
    frames,
    names: [...new Set(frames.map((f) => f.actor).filter(Boolean))],
  };
}

export async function project(game, zh) {
  const t = (cn, en) => (zh ? cn : en);
  const k = kind(game),
    dir = base(game),
    steps = [];
  const add = (title, text, extra) => steps.push({ title, text, ...extra });
  if (k === 'local') {
    for (const f of game.frames)
      add(
        {
          phase: t('階段', 'Phase'),
          speech: t('發言', 'Speech'),
          announcement: t('公告', 'Announcement'),
          outcome: t('結局', 'Outcome'),
        }[f.type],
        f.text,
        { actor: f.actor },
      );
    return { players: game.names.map((name) => ({ name, label: name })), steps };
  }
  if (game.demo) {
    const players = game.names.map((name, i) => ({
      name: `p${i + 1}`,
      label: t(['北席', '東席', '南席', '西席'][i], name),
      model: 'Mock',
    }));
    const label = (id) => players.find((p) => p.name === id)?.label;
    const money = Object.fromEntries(players.map((p) => [p.name, 12]));
    let round = 1;
    for (const f of game.frames) {
      const stage = t(`第 ${round} 輪`, `Round ${round}`);
      if (f.type === 'outcome')
        add(
          t('對局結束', 'Game over'),
          t(`勝出：${f.winners.map(label).join('、')}`, `Winner: ${f.winners.map(label).join(', ')}`),
        );
      if (f.type === 'sale') {
        const relic = t({ jade: '翡翠', glass: '琉璃', amber: '琥珀' }[f.relic], f.relic);
        if (f.actor) money[f.actor] -= f.price;
        add(
          `${stage} · ${relic}`,
          f.actor
            ? t(
                `${label(f.actor)} 以 ${f.price} 枚金幣投得${relic}，基本分為 ${f.value} 分。`,
                `${label(f.actor)} paid ${f.price} coins for ${relic} worth ${f.value} base points.`,
              )
            : t('全員放棄出價，流拍。', 'Everyone passed. Unsold.'),
          { actor: f.actor, money: { ...money } },
        );
        round++;
      }
      if (f.type === 'bid')
        add(
          `${stage} · ${t('叫價', 'Bid')}`,
          t(`全桌最少有 ${f.quantity} 顆 ${f.face} 點。`, `At least ${f.quantity} dice show ${f.face}.`),
          { actor: f.actor, bid: f },
        );
      if (f.type === 'reveal') {
        add(
          `${stage} · ${t('揭盅', 'Reveal')}`,
          t(
            `符合叫價的骰子有 ${f.count} 顆。${label(f.loser)} 失去一顆骰子。`,
            `${f.count} matching dice. ${label(f.loser)} loses a die.`,
          ),
          { dice: f.dice },
        );
        round++;
      }
    }
    return { players, steps };
  }
  const cast = await json(
    `./${{ classic: 'classic_cast', onenight: 'players', trpg: 'trpg_cast' }[k]}.json`,
  ).catch(() => []);
  const label = (name) => (zh && cast.find((p) => p.name === name)?.name_zh) || name;
  const roster = (names, models = {}) =>
    names.map((name) => {
      const seat = game.seats?.find((s) => s.name === name);
      const person = cast.find((p) => p.name === name);
      return {
        name,
        label: label(name),
        model: seat ? modelName(seat) : models[name],
        usage: seat?.usage,
        bio: (zh && person?.persona_zh) || person?.persona,
      };
    });
  const ballot = (title, votes, expelled) =>
    add(
      title,
      expelled.length
        ? t(`出局：${expelled.map(label).join('、')}`, `Eliminated: ${expelled.map(label).join(', ')}`)
        : t('無人出局。', 'No elimination.'),
      { votes },
    );
  if (k === 'classic') {
    const report = await json(dir + 'public_report.json');
    return { players: roster(report.players), steps: classicSteps(report, zh, label) };
  }
  if (k === 'trpg') {
    const report = await json(dir + 'trpg_report.json');
    for (const sc of report.scenes) {
      const scene = t(`場景 ${sc.scene}`, `Scene ${sc.scene}`);
      const image = /^scenes\/scene_\d+\.(webp|png|jpe?g)$/.test(sc.image_path) ? dir + sc.image_path : null;
      add((zh && sc.title_zh) || sc.title, (zh && sc.narration_zh) || sc.narration, { actor: report.gm, image });
      for (const a of sc.actions)
        add(scene + ' · ' + t('行動', 'Action'), (zh && a.zh) || a.speech, { actor: a.speaker, image });
      for (const r of sc.rolls)
        add(
          `${scene} · ${r.total} / DC ${r.dc} · ${r.success ? t('成功', 'Pass') : t('失敗', 'Fail')}`,
          (zh && r.reason_zh) || r.reason,
          { actor: r.player, image },
        );
      for (const c of sc.state_changes)
        add(`${scene} · HP ${c.hp_after}`, (zh && c.note_zh) || c.note, { actor: c.player, image });
      add(scene + ' · ' + t('結算', 'Resolution'), (zh && sc.outcome_zh) || sc.outcome, {
        actor: report.gm,
        image,
      });
    }
    add(
      t('結局', 'Outcome'),
      {
        victory: t('冒險成功', 'Victory'),
        defeat: t('冒險失敗', 'Defeat'),
        cliffhanger: t('未完待續', 'Cliffhanger'),
      }[report.ending] || report.ending,
    );
    return { players: roster(report.players, report.models), steps };
  }
  const [day, vote] = await Promise.all([
    zh
      ? json(dir + 'day_result_zh.json').catch(() => json(dir + 'day_result.json'))
      : json(dir + 'day_result.json'),
    json(dir + 'vote_result.json'),
  ]);
  for (const s of day.day_trace)
    if (s.type === 'speech') add(t('白天討論', 'Day debate'), s.speech, { actor: s.player_name });
  ballot(t('同步投票', 'Simultaneous vote'), vote.votes, vote.executed ?? []);
  add(
    t('結局', 'Outcome'),
    t(`勝出：${game.winners?.map(label).join('、') || '無人'}`, `Winners: ${game.winners?.join(', ') || 'None'}`),
  );
  return { players: roster(Object.keys(vote.votes)), steps };
}
