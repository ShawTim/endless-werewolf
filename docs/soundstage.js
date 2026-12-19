/** Local score and foley. Nothing is fetched or played before a user gesture. */
export function createSoundstage(button, volume) {
  let ctx, master, effects, wind, track;
  let enabled = false,
    night = true,
    zh = false,
    error = '';
  const buffers = new Map();
  const language = (cn, en) => (zh ? cn : en);
  const active = () => enabled && !document.hidden;

  function labels() {
    const label = enabled ? language('靜音', 'Mute') : language('開啟聲音', 'Enable sound');
    button.setAttribute('aria-pressed', String(enabled));
    button.setAttribute('aria-label', label);
    button.title = `${label} (M)`;
    volume.setAttribute('aria-label', language('音量', 'Volume'));
    document.getElementById('score-title').textContent =
      error || (night ? 'Beneath the Star Chart' : 'Dialogue at the Steeple');
  }
  function gain(parent, level) {
    const node = ctx.createGain();
    node.gain.value = level;
    node.connect(parent);
    return node;
  }
  function cancelCues() {
    if (!ctx) return;
    // Discard pending notes when jumping to another phase of the recording.
    effects?.disconnect();
    effects = gain(master, 0.82);
  }
  function noise(seconds) {
    const buffer = ctx.createBuffer(1, Math.floor(ctx.sampleRate * seconds), ctx.sampleRate);
    const samples = buffer.getChannelData(0);
    for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
    return buffer;
  }
  function startWind() {
    const source = ctx.createBufferSource();
    source.buffer = noise(4);
    source.loop = true;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 420;
    filter.Q.value = 0.8;
    wind = gain(master, 0.015);
    source.connect(filter);
    filter.connect(wind);
    const breeze = ctx.createOscillator();
    breeze.frequency.value = 0.12;
    const depth = gain(filter.frequency, 135);
    breeze.connect(depth);
    breeze.start();
    source.start();
  }
  async function score() {
    if (!active() || !ctx) return;
    const key = night ? 'night' : 'day';
    wind.gain.setTargetAtTime(night ? 0.048 : 0.017, ctx.currentTime, 0.5);
    if (track?.key === key) return;
    if (!buffers.has(key)) {
      const request = fetch(`./audio/${key}.mp3`)
        .then((response) => {
          if (!response.ok) throw new Error(`Score: HTTP ${response.status}`);
          return response.arrayBuffer();
        })
        .then((data) => ctx.decodeAudioData(data));
      buffers.set(key, request);
    }
    let buffer;
    try {
      buffer = await buffers.get(key);
    } catch {
      buffers.delete(key);
      if (active() && night === (key === 'night')) {
        error = language('配樂未能載入 · 音效已開', 'Score unavailable · FX on');
        labels();
        if (track) {
          track.source.stop();
          track = null;
        }
      }
      return;
    }
    // An old download may complete after seeking or muting.
    if (!active() || night !== (key === 'night') || track?.key === key) return;
    const now = ctx.currentTime;
    if (track) {
      track.gain.gain.cancelScheduledValues(now);
      track.gain.gain.setTargetAtTime(0, now, 0.32);
      track.source.stop(now + 1.55);
    }
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    const level = gain(master, 0);
    source.connect(level);
    source.start();
    level.gain.setTargetAtTime(0.85, now, 0.4);
    track = { key, source, gain: level };
    error = '';
    labels();
  }
  function note(hz, delay, duration, level, endHz = hz, type = 'sine') {
    const now = ctx.currentTime + delay;
    const osc = ctx.createOscillator(),
      envelope = gain(effects, 0);
    osc.type = type;
    osc.frequency.setValueAtTime(hz, now);
    osc.frequency.exponentialRampToValueAtTime(endHz, now + duration);
    envelope.gain.linearRampToValueAtTime(0, now);
    envelope.gain.linearRampToValueAtTime(level, now + 0.009);
    envelope.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(envelope);
    osc.start(now);
    osc.stop(now + duration + 0.01);
  }
  function rustle(hz, delay, duration, level) {
    const start = ctx.currentTime + delay;
    const source = ctx.createBufferSource(),
      filter = ctx.createBiquadFilter(),
      env = gain(effects, 0);
    source.buffer = noise(duration);
    filter.type = 'bandpass';
    filter.frequency.value = hz;
    env.gain.setValueAtTime(0, start);
    env.gain.linearRampToValueAtTime(level, start + duration * 0.35);
    env.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    source.connect(filter);
    filter.connect(env);
    source.start(start);
  }
  function cue(name) {
    if (!active() || ctx?.state !== 'running') return;
    switch (name) {
      case 'gavel':
        rustle(920, 0, 0.08, 0.35);
        note(244, 0, 0.24, 0.28, 118, 'triangle');
        note(496, 0, 0.1, 0.11, 410);
        break;
      case 'flip':
        rustle(2300, 0, 0.145, 0.21);
        note(390, 0.06, 0.1, 0.1, 185, 'triangle');
        break;
      case 'vote':
        for (let i = 0; i < 3; i++) {
          rustle(1450, i * 0.14, 0.06, 0.15);
          note(320, i * 0.14, 0.12, 0.15, 190, 'triangle');
        }
        break;
      case 'dawn':
        note(587, 0, 1.8, 0.11);
        note(880, 0.32, 1.5, 0.06);
        break;
      case 'night':
        note(294, 0, 1.7, 0.12);
        note(220, 0.32, 1.5, 0.09);
        break;
      case 'village_win':
      case 'village_win_no_wolf':
      case 'tanner_win':
      case 'werewolf_win':
      case 'no_team_win': {
        const chord =
          name === 'werewolf_win'
            ? [294, 220, 175, 147]
            : name === 'tanner_win'
              ? [370, 440, 554, 740]
              : name === 'no_team_win'
                ? [220, 196]
                : [294, 370, 440, 587];
        chord.forEach((hz, i) => {
          note(hz, i * 0.12, 1.6, 0.12);
          note(hz * 2, i * 0.12, 1.1, 0.035);
        });
        break;
      }
    }
  }
  async function sync() {
    if (!active()) {
      if (ctx) {
        cancelCues();
        master.gain.value = 0;
        await ctx.suspend();
      }
      return;
    }
    try {
      if (!ctx) {
        ctx = new AudioContext();
        master = gain(ctx.destination, 0);
        startWind();
        cancelCues();
      }
      await ctx.resume();
      if (!active()) return;
      master.gain.setTargetAtTime(Number(volume.value) / 100, ctx.currentTime, 0.04);
      score();
    } catch {
      enabled = false;
      error = language('瀏覽器未能播放聲音', 'Audio unavailable');
      labels();
    }
  }
  const toggle = () => {
    enabled = !enabled;
    error = '';
    labels();
    sync();
  };
  button.addEventListener('click', toggle);
  volume.addEventListener('input', () => {
    if (master && active()) master.gain.setTargetAtTime(Number(volume.value) / 100, ctx.currentTime, 0.03);
  });
  document.addEventListener('visibilitychange', sync);
  document.addEventListener('keydown', (e) => {
    if (
      !e.repeat &&
      !e.ctrlKey &&
      !e.altKey &&
      !e.metaKey &&
      e.key.toLowerCase() === 'm' &&
      !e.target.closest('input,textarea,[contenteditable]')
    )
      toggle();
  });
  return {
    cue,
    cancelCues,
    language(value) {
      zh = value === 'zh';
      labels();
    },
    switchScore(value) {
      if (night === value) return;
      night = value;
      error = '';
      labels();
      score();
      cue(night ? 'night' : 'dawn');
    },
  };
}
