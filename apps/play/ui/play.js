const $ = (id) => document.getElementById(id);
const el = (tag, text, css) => {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (css) node.className = css;
  return node;
};
const roles = {
  Werewolf: [0, '找出同伴；只有你一隻狼時可看一張中央牌。保住所有狼人。'],
  Seer: [1, '查驗一位其他玩家的牌，或兩張中央牌。找出狼人。'],
  Robber: [2, '與另一位玩家交換牌，並查看你的新牌。依夜末身份決定勝負。'],
  Troublemaker: [3, '交換另外兩位玩家的牌，但不能看牌。找出狼人。'],
  Villager: [4, '夜裡沒有行動。從公開對話中找出狼人。'],
  Tanner: [5, '設法讓自己被投出局。皮匠被處決時，獨自獲勝。'],
  Minion: [6, '知道誰是狼人，但狼人不知道你是誰。掩護狼人。'],
  Insomniac: [7, '夜末查看自己的牌。依最後的身份決定勝負。'],
};
function paint(node, role) {
  const pos = roles[role][0];
  node.style.backgroundPosition = `${(pos % 3) * 50}% ${Math.floor(pos / 3) * 50}%`;
}
function card(role) {
  const node = el('div', '', 'card tiny');
  paint(node, role);
  return node;
}
function button(title, onClick, cls) {
  const node = el('button', title, cls);
  node.type = 'button';
  node.onclick = onClick;
  return node;
}
let socket,
  config,
  game,
  mode,
  offset = 0,
  stageReady = false,
  timer,
  lastTyping = 0;
function notice(text) {
  clearTimeout(timer);
  $('notice').textContent = text;
  $('notice').hidden = false;
  timer = setTimeout(() => ($('notice').hidden = true), 4800);
}
function send(msg) {
  if (socket.readyState !== WebSocket.OPEN) {
    notice('尚未連線。');
    return false;
  }
  socket.send(JSON.stringify({ ...msg, room: game?.room }));
  return true;
}
function connect() {
  socket = new WebSocket(`ws://${location.host}/live`);
  socket.onopen = () => send({ type: 'hello', ticket: sessionStorage.getItem('ticket') });
  socket.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.type === 'notice') {
      $('start').disabled = false;
      return notice(m.text);
    }
    if (m.type === 'ready') {
      sessionStorage.setItem('ticket', m.ticket);
      $('online').textContent = '本機已連線';
      $('online').classList.add('on');
      if (!config) setup(m);
      config = m;
      stage();
    }
    if (m.type === 'state') {
      const previous = game;
      game = m.state;
      mode = m.mode;
      offset = game ? game.now - Date.now() : 0;
      render(previous);
    }
  };
  socket.onclose = (e) => {
    $('start').disabled = true;
    $('online').classList.remove('on');
    $('online').textContent = '連線中斷';
    notice('連線中斷，正在重試…');
    setTimeout(connect, 1200);
  };
}
function setup(m) {
  for (const key of m.models)
    $('model').add(new Option(key === 'local-mlx' ? '本機 · Qwen3 1.7B (MLX)' : `LLM · ${key}`, key));
  if (m.localOnly) $('model').value = 'local-mlx';
  for (const role of new Set(m.deck)) {
    $('practiceRole').add(new Option(m.roleZh[role], role));
    const row = el('div', '', 'row');
    const description = el('div');
    description.append(
      el('b', `${m.roleZh[role]} × ${m.deck.filter((k) => k === role).length}`),
      el('p', roles[role][1]),
    );
    row.append(card(role), description);
    $('guide').append(row);
  }
  $('model').onchange = () => {
    const live = !!$('model').value;
    $('roleSelect').hidden = live;
    const local = $('model').value === 'local-mlx';
    $('modeHint').classList.toggle('caution', live && !local);
    $('modeHint').textContent = local
      ? '五位對手共用 Mac 上的量化模型，各自保留私人記憶。所有推論都在本機進行，不使用雲端額度。'
      : live
        ? '真實模型 · 會使用本機 API 額度並傳送你的公開發言。每席最多 14 次模型呼叫。'
        : '不呼叫模型。腳本玩家只會按線索和關鍵字回應。' +
          (m.models.length ? '想自由對話請選 LLM。' : '設定 .env 後重啟，即可選 LLM。');
  };
  $('model').onchange();
}
$('rules').onclick = () => $('help').showModal();
$('create').onsubmit = (e) => {
  e.preventDefault();
  if (
    $('model').value &&
    $('model').value !== 'local-mlx' &&
    !confirm('使用真實模型會消耗 API 額度。你的公開發言會送往模型供應商。確定開局？')
  )
    return;
  if (send({ type: 'start', model: $('model').value, pace: $('pace').value, role: $('practiceRole').value }))
    $('start').disabled = true;
};
$('leave').onclick = () => {
  if (game.phase === 'result' || game.phase === 'error' || confirm('確定離開並結束本局？'))
    send({ type: 'leave' });
};
$('talk').onsubmit = (e) => {
  e.preventDefault();
  const text = $('message').value.trim();
  if (!text) return;
  if (send({ type: 'speak', text })) {
    $('message').value = '';
    const submit = $('talk').querySelector('button');
    submit.disabled = true;
    setTimeout(() => {
      submit.disabled = false;
    }, 1100);
  }
  $('message').focus();
};
$('message').oninput = () => {
  if (Date.now() - lastTyping > 2500) {
    send({ type: 'typing' });
    lastTyping = Date.now();
  }
};
$('end').onclick = () => {
  if (confirm('結束全桌討論，立即進行秘密投票？')) send({ type: 'end' });
};

// Only public cues go to the scenery. The rest of the UI works without WebGL.
function stage(reset = false) {
  if (!stageReady || !config || $('village').hidden) return;
  const lines = game?.lines || [];
  $('village').contentWindow.postMessage(
    {
      type: 'table',
      names: ['旅人 · 你', ...config.names.slice(1)],
      phase: game?.phase === 'dawn' ? 'day' : game?.phase || 'night',
      line: lines.length,
      speaker: Number(lines.at(-1)?.seat) - 1,
      votes: game?.result && config.names.map((n) => config.names.indexOf(game.result.votes[n])),
      reset,
    },
    location.origin,
  );
}
window.addEventListener('message', (e) => {
  if (e.origin === location.origin && e.source === $('village').contentWindow && e.data?.type === 'table-ready') {
    stageReady = true;
    $('village').classList.add('loaded');
    $('scenery').hidden = true;
    stage();
  }
});
$('reset').onclick = () => stage(true);
$('toggle').onclick = () => {
  const hide = !$('village').hidden;
  $('village').hidden = $('reset').hidden = hide;
  $('toggle').textContent = hide ? '開啟 3D' : '關閉 3D';
  $('scenery').hidden = hide;
  stageReady = false;
  $('village').classList.remove('loaded');
  $('village').src = hide ? 'about:blank' : '/stage?lang=zh';
};
setTimeout(() => {
  if (!stageReady) $('scenery').textContent = '3D 尚未就緒 · 仍可正常遊玩';
}, 6500);

const prompts = {
  peek_center_card: '查看中央牌',
  seer_inspect_center: '查驗兩張中央牌',
  seer_inspect_player: '查驗一位玩家',
  robber_rob: '與一位玩家交換',
  troublemaker_swap: '交換另外兩人的牌',
  cast_vote: '選擇一位玩家投票',
};
function choose(request) {
  const area = $('actions');
  const box = el('div');
  function pick(action) {
    const center = action.includes('center');
    const two = ['seer_inspect_center', 'troublemaker_swap'].includes(action);
    const selected = [];
    const grid = el('div', '', `picks${center ? ' center' : ''}`);
    const submit = button(
      action === 'cast_vote' ? '鎖定選票' : '確認行動',
      () => {
        const args = center
          ? two
            ? { cards: selected }
            : { card_index: selected[0] }
          : two
            ? { targets: selected }
            : { target: selected[0] };
        if (send({ type: 'action', action, request: request.id, args })) submit.disabled = true;
      },
      'primary',
    );
    submit.disabled = true;
    for (const value of center ? [0, 1, 2] : config.names.slice(1)) {
      const b = button(center ? `中央 ${value} 號` : value, () => {
        const i = selected.indexOf(value);
        if (i >= 0) selected.splice(i, 1);
        else {
          if (selected.length === (two ? 2 : 1)) selected.shift();
          selected.push(value);
        }
        for (const opt of grid.children) {
          const yes = selected.some((v) => String(v) === opt.value);
          opt.setAttribute('aria-pressed', String(yes));
          opt.classList.toggle('chosen', yes);
        }
        submit.disabled = selected.length !== (two ? 2 : 1);
      });
      b.value = value;
      grid.append(b);
    }
    box.replaceChildren(el('h3', prompts[action]), grid, submit);
    box.className = 'choices';
    if (request.actions.length > 1) {
      const alt = request.actions.find((k) => k !== action);
      box.append(button(`改為${prompts[alt]}`, () => pick(alt), 'secondary'));
    }
  }
  area.append(box);
  pick(request.actions[0]);
}
function clock() {
  if (game?.phase !== 'day') {
    $('clock').textContent = '';
    return;
  }
  const secs = Math.max(0, Math.ceil((game.ends - Date.now() - offset) / 1000));
  $('clock').textContent = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;
  $('clock').classList.toggle('low', secs < 20);
}
setInterval(clock, 250);
function discussion(previous) {
  const feed = $('feed');
  const pinned = feed.scrollHeight - feed.scrollTop - feed.clientHeight < 60;
  if (!game.lines.length) feed.replaceChildren(el('p', '全桌正在聆聽。你可以主動打破沉默。', 'dim'));
  if (!previous?.lines.length && game.lines.length) feed.replaceChildren();
  for (const line of game.lines.slice(previous?.lines.length || 0)) {
    const mine = line.seat === '1';
    const bubble = el('div', '', mine ? 'bubble mine' : 'bubble');
    bubble.append(el('b', mine ? '旅人 · 你' : config.names[Number(line.seat) - 1]), el('p', line.text));
    feed.append(bubble);
  }
  if (pinned || game.lines.at(-1)?.seat === '1' || previous?.phase !== game.phase)
    feed.scrollTop = feed.scrollHeight;
}
function showResults(r) {
  const teams = {
    village_team: '村民陣營勝出',
    werewolf_team: '狼人陣營勝出',
    tanner: '皮匠獨贏',
    none: '無人勝出',
  };
  $('info').append(el('h3', teams[r.team], 'gold'), el('p', r.reason + '　起始牌 → 夜末身份', 'hint'));
  for (const name of config.names) {
    const c = r.cards[name];
    const row = el('div', '', 'spread resultRow');
    const who = el('div', '', 'row');
    const detail = el('div');
    detail.append(
      el('b', name + (name === '旅人' ? ' · 你' : '') + (r.executed.includes(name) ? ' ✕ 出局' : '')),
      el('p', `${config.roleZh[c.initial_role]} → ${config.roleZh[c.current_role]}`, 'dim'),
    );
    who.append(card(c.current_role), detail);
    row.append(who, el('small', '投給 ' + r.votes[name]));
    $('actions').append(row);
  }
  $('actions').append(el('p', '中央牌：' + r.center.map((role) => config.roleZh[role]).join('、'), 'hint'));
  if (game.fallback) $('actions').append(el('p', '本局有玩家未提交有效行動，曾使用規則預設處理。', 'caution'));
  $('actions').append(button('再玩一局', () => send({ type: 'leave' }), 'primary'));
}
function render(prev) {
  const active = !!game;
  $('setup').hidden = $('intro').hidden = active;
  $('game').hidden = $('private').hidden = $('leave').hidden = !active;
  document.body.classList.toggle('playing', active);
  $('start').disabled = active;
  stage(prev?.room !== game?.room);
  if (prev?.room !== game?.room) {
    $('feed').replaceChildren();
    $('message').value = '';
    $('notes').value = '';
    prev = null;
  }
  if (!game) return;
  const { phase, role, request, memory, result } = game;
  $('mode').textContent =
    mode === 'local-mlx' ? '本機 · Qwen3 1.7B · MLX' : mode ? `LLM · ${mode}` : '離線練習 · 腳本玩家';
  $('title').textContent = {
    night: '夜間行動',
    dawn: '天亮了',
    day: '公開討論',
    vote: '秘密投票',
    result: result?.won ? '你贏了！' : '你未能勝出',
    error: '本局已停止',
  }[phase];
  $('role').textContent = config.roleZh[role];
  paint($('roleArt'), role);
  $('purpose').textContent = roles[role][1];
  $('memory').replaceChildren(...memory.map((line) => el('div', line)));
  const history = phase === 'vote' || phase === 'result';
  $('archive').hidden = !history;
  if (prev?.phase !== phase) {
    $('archive').open = false;
    if (history) $('archive').append($('feed'));
    else $('talk').before($('feed'));
  }
  $('feed').hidden = !history && phase !== 'day';
  $('talk').hidden = phase !== 'day';
  $('game').classList.toggle('day', phase === 'day');
  $('actions').replaceChildren();
  const info = $('info');
  info.replaceChildren();
  clock();
  if (phase === 'night')
    info.append(el('p', request ? '夜間行動不會公開。選好後請確認。' : '夜間行動按角色順序進行，請稍候…'));
  if (phase === 'dawn') {
    info.append(
      el('p', '夜間行動已完成。請先查看你的私人資訊，身份牌可能已被交換。'),
      el('p', '討論開始後，其他玩家會自行決定發言或聆聽。你可以隨時發言，也可以提早進入投票。', 'hint'),
    );
    $('actions').append(button('開始自由討論 →', () => send({ type: 'begin' }), 'primary'));
  }
  if (phase === 'day') info.append(el('p', '沒有固定次序。所有玩家都會收到你的發言。', 'dim'));
  if (phase === 'vote')
    info.append(el('p', request ? '選票一經提交，不能更改。待全員投票後同時揭曉。' : '等待全桌投票完成…'));
  if (request) choose(request);
  if (result) showResults(result);
  if (phase === 'error') {
    info.append(el('p', '連線或遊戲發生錯誤。請檢查模型、額度和工具呼叫設定；未自動切換為腳本玩家。', 'danger'));
    $('actions').append(button('返回大廳', () => send({ type: 'leave' }), 'primary'));
  }
  if (!$('feed').hidden) discussion(prev);
  if (prev && prev.phase !== phase && matchMedia('(max-width: 740px)').matches) {
    $('game').scrollIntoView({ block: 'nearest' });
  }
}
connect();
