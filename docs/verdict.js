import { revealCast, revealTimes } from './performance-cues.js';

// The public report and 3D spectator are separate surfaces. Only render this
// final-role deck in the 3D resolution phase, using the recorded adjudication.
export function createVerdict(panel, replay, sound) {
  const cards = panel.querySelector('.verdict-cards');
  let current = null;
  const fit = () => {
    if (!current) return;
    const story = document.getElementById('story-mode');
    const graph = document.getElementById('dynamics-panel');
    const side = document.getElementById('side-panel');
    const small = innerWidth <= 768;
    const open = story.classList.contains('visible');
    const top = small && open && innerHeight > 575 ? 96 : 58;
    const bottom =
      small && open
        ? innerHeight <= 450
          ? innerHeight - 12
          : story.offsetTop - 4
        : innerHeight - (open ? 12 : 66);
    const left =
      !small && open && !story.classList.contains('folded') ? story.offsetLeft + story.offsetWidth + 8 : 8;
    const right =
      !small && side.classList.contains('open')
        ? innerWidth - side.offsetWidth - 8
        : !small && open && !graph.classList.contains('collapsed') && graph.offsetLeft - left > 375
          ? graph.offsetLeft - 8
          : innerWidth - 8;
    const w = right - left,
      h = bottom - top;
    const columns = w / h > 1.56 && w > 505 ? 6 : 3;
    const tight = h < 302 && columns === 3;
    const size = Math.min(142, (w - 18) / columns - 7, ((h - 82) * (tight ? 1.1 : 0.75)) / (6 / columns) - 6);
    panel.classList.toggle('tight', tight);
    panel.style.setProperty('--card-size', `${Math.max(50, Math.floor(size))}px`);
    panel.style.setProperty('--columns', columns);
    panel.style.left = `${(left + right) * 0.5}px`;
    panel.style.top = `${(top + bottom) * 0.5}px`;
    panel.style.width = `${w}px`;
    panel.style.maxHeight = `${h}px`;
    panel.classList.toggle('small', size < 95);
  };
  const observer = new ResizeObserver(fit);
  for (const id of ['story-mode', 'dynamics-panel', 'side-panel']) observer.observe(document.getElementById(id));
  window.addEventListener('resize', fit);

  function hide() {
    current = null;
    document.body.classList.remove('revealing');
    panel.classList.remove('visible', 'settled');
    panel.setAttribute('aria-hidden', 'true');
    cards.replaceChildren();
  }
  function show({ result, players, title, name, role, zh, reduced, onVerdict }) {
    hide();
    const cast = revealCast(players, result);
    const winners = cast.filter((p) => p.winner).map((p) => name(p.name).replace(/^The /, ''));
    panel.querySelector('.title').textContent = title;
    panel.querySelector('.verdict-label').textContent = zh ? '最終身份' : 'FINAL ROLES';
    panel.querySelector('.winners').textContent = winners.length
      ? `${zh ? '勝方' : 'Winners'} · ${winners.join(zh ? '、' : ' · ')}`
      : '';
    for (const p of cast) {
      const card = document.createElement('div');
      card.className = 'verdict-card';
      card.dataset.team = p.team || 'unknown';
      card.classList.toggle('victor', p.winner);
      card.style.setProperty('--delay', `${p.delay}s`);
      card.style.setProperty('--turn', `${revealTimes.turn}s`);
      const back = document.createElement('div');
      back.className = 'verdict-back';
      const front = document.createElement('div');
      front.className = 'verdict-face';
      if (p.tile >= 0) front.style.backgroundPosition = `${(p.tile % 3) * 50}% ${Math.floor(p.tile / 3) * 50}%`;
      else front.classList.add('unknown');
      const label = document.createElement('span');
      label.textContent = name(p.name).replace(/^The /, '');
      const identity = document.createElement('strong');
      identity.textContent = role(p.role);
      front.append(label, identity);
      card.append(back, front);
      cards.append(card);
    }
    current = { started: performance.now(), cast, result, onVerdict, settled: false, reduced, next: 0 };
    replay.hidden = false;
    replay.textContent = zh ? '重看翻牌' : 'Reveal again';
    panel.setAttribute('aria-hidden', 'false');
    document.body.classList.add('revealing');
    panel.classList.add('visible');
    fit();
    update(current.started);
  }
  function update(now) {
    if (!current) return;
    const time = (now - current.started) / 1000;
    const s = current;
    // No queued timers: a seek or language change discards the whole sequence.
    const old = s.next;
    while (s.next < s.cast.length && time >= s.cast[s.next].delay + revealTimes.turn * 0.4) s.next++;
    if (!s.reduced && old !== s.next && time < revealTimes.verdict) sound.cue('flip');
    if (!s.settled && (s.reduced || time >= revealTimes.verdict)) {
      s.settled = true;
      panel.classList.add('settled');
      sound.cue(s.result.outcome);
      s.onVerdict();
    }
    if (time >= revealTimes.leave) hide();
  }
  return { show, update, hide, fit };
}
