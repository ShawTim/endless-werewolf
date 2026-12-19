/** Classic's public timeline, shared by the observatory and Three.js stage.
 * Each step stands alone: a seek does not need to play preceding eliminations.
 * Never infer targets, player roles or win membership from table talk. */
export function classicSteps(report, zh, label = (name) => name) {
  const t = (cn, en) => (zh ? cn : en);
  const steps = [];
  let alive = report.players.slice();
  const out = [];
  const add = (day, type, title, text, data = {}) =>
    steps.push({
      day,
      type,
      title,
      text,
      alive: alive.slice(),
      out: out.slice(),
      ...data,
    });
  for (const d of report.days) {
    const day = t(`第 ${d.day} 日`, `Day ${d.day}`);
    alive = d.survivors.slice();
    out.push({ name: d.dawnVictim, day: d.day, cause: 'night' });
    add(
      d.day,
      'dawn',
      day + ' · ' + t('黎明', 'Dawn'),
      t(
        `${label(d.dawnVictim)} 昨夜出局，尚餘 ${alive.length} 人。`,
        `${d.dawnVictim} was eliminated overnight. ${alive.length} remain.`,
      ),
      { eliminated: d.dawnVictim },
    );
    for (const s of d.speeches) {
      add(d.day, 'speech', day + ' · ' + t('討論', 'Debate'), (zh && s.zh) || s.text, { actor: s.speaker });
    }
    if (!Object.keys(d.votes).length) continue;
    if (d.expelled) {
      alive = alive.filter((n) => n !== d.expelled);
      out.push({ name: d.expelled, day: d.day, cause: 'vote' });
    }
    const votes = Object.fromEntries(Object.entries(d.votes));
    const counts = new Map();
    for (const target of Object.values(votes)) counts.set(target, (counts.get(target) || 0) + 1);
    const tally = [...counts].sort((a, b) => b[1] - a[1]);
    add(
      d.day,
      'ballot',
      day + ' · ' + t('投票', 'Ballot'),
      d.expelled
        ? t(
            `${label(d.expelled)} 獲 ${tally[0][1]} 票，被放逐。`,
            `${d.expelled} was expelled with ${tally[0][1]} votes.`,
          )
        : t('最高票數相同，無人被放逐。', 'Tied ballot. Nobody was expelled.'),
      { votes, tally, eliminated: d.expelled },
    );
  }
  add(
    report.days.length,
    'result',
    t('結局', 'Outcome'),
    report.winner === 'wolves' ? t('狼人陣營勝出', 'Wolves win') : t('村民陣營勝出', 'Village wins'),
    { winner: report.winner },
  );
  return steps;
}

export function publicRecord(steps, index, name) {
  return steps.slice(0, index + 1).flatMap((s, i) => {
    if (s.actor === name) return [{ index: i, day: s.day, text: s.text }];
    if (s.votes && Object.hasOwn(s.votes, name)) return [{ index: i, day: s.day, vote: s.votes[name] }];
    return [];
  });
}
