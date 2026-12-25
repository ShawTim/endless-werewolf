import { t, tool, ToolRejected, type Table } from '@endless-werewolf/core';

// A wall-clock host for the local table. Unlike virtual-time runLive(), never
// wait for a human turn or advance time past an outstanding browser action.
export const HUMAN = '1';
export type Line = { seat: string; text: string; at: number };
export type Pace = { duration: number; grace: number; think: number; gap: number; idle: number };
export const speeds: Record<string, Pace> = {
  normal: { duration: 180000, grace: 8500, think: 4200, gap: 4600, idle: 19000 },
  quick: { duration: 75000, grace: 3200, think: 2000, gap: 2200, idle: 10500 },
};

type Mind = {
  seat: string;
  wakeAt: number;
  busy: boolean;
  acts: number;
  spoken: number;
  draft?: { text: string; seen: number; reviewed: boolean; ready: number };
};

export class Floor {
  readonly lines: Line[] = [];
  readonly ends: number;
  private readonly minds: Mind[];
  private readonly table: Table;
  private readonly pace: Pace;
  private readonly notify: () => void;
  private readonly finish: () => void;
  private readonly fail: () => void;
  private timer?: ReturnType<typeof setTimeout>;
  private nextSpeech = 0;
  private typingUntil = 0;
  private typingAllowed = 0;
  private humanAt = 0;
  private stopped = false;

  constructor(table: Table, pace: Pace, notify: () => void, finish: () => void, fail: () => void) {
    this.table = table;
    this.pace = pace;
    this.notify = notify;
    this.finish = finish;
    this.fail = fail;
    const now = Date.now();
    this.ends = now + pace.duration;
    this.nextSpeech = now + pace.grace;
    this.minds = table.others(HUMAN).map((seat) => ({
      seat,
      wakeAt: now + Math.random() * pace.think,
      busy: false,
      acts: 0,
      spoken: 0,
    }));
    this.timer = setInterval(() => this.tick(), Math.min(250, pace.think));
  }

  stop() {
    clearInterval(this.timer);
    this.stopped = true;
  }

  typing() {
    const now = Date.now();
    if (now < this.typingAllowed) return;
    this.typingUntil = now + 5000;
    this.typingAllowed = now + 16000;
  }

  speak(text: string) {
    const now = Date.now();
    if (this.stopped || now >= this.ends || !text || text.length > 300 || now - this.humanAt < 1000) return false;
    this.humanAt = now;
    this.typingUntil = 0;
    this.publish(HUMAN, text);
    return true;
  }

  private publish(seat: string, text: string) {
    const now = Date.now();
    this.lines.push({ seat, text, at: now });
    this.table.say(seat, text);
    this.nextSpeech = Math.max(
      this.nextSpeech,
      now + this.pace.gap + (Math.min(text.length, 100) * this.pace.gap) / 100,
    );
    for (const m of this.minds) {
      if (m.seat !== seat && !m.busy && !m.draft)
        m.wakeAt = Math.min(m.wakeAt, now + Math.random() * this.pace.think);
    }
    this.notify();
  }

  private tick() {
    const now = Date.now();
    if (now >= this.ends) return this.finish();
    for (const m of this.minds) {
      if (!m.busy && !m.draft && m.acts < 6 && m.spoken < 3 && now >= m.wakeAt) this.decide(m);
    }
    if (now < Math.max(this.nextSpeech, this.typingUntil)) return;
    const m = this.minds
      .filter((m) => m.draft && m.draft.ready <= now)
      .sort((a, b) => a.draft!.ready - b.draft!.ready)[0];
    if (!m?.draft) return;
    const draft = m.draft;
    m.draft = undefined;
    // One review at most; don't reserve the floor while the agent rethinks.
    if (
      !draft.reviewed &&
      m.acts < 6 &&
      this.lines
        .slice(draft.seen)
        .some((line) => line.seat === HUMAN || line.text.includes(this.table.name(m.seat)))
    ) {
      this.decide(m, draft.text);
      return;
    }
    m.spoken++;
    m.wakeAt = now + this.pace.idle;
    this.publish(m.seat, draft.text);
  }

  private decide(m: Mind, draft?: string) {
    m.busy = true;
    m.acts++;
    const seen = this.lines.length;
    const earliest = Date.now() + this.pace.think * (1 + Math.random());
    const review = draft ? `未發表草稿：${JSON.stringify(draft)}。按新消息重寫、照原稿說，或用 listen 撤回。` : '';
    this.table
      .ask(m.seat, {
        name: draft ? 'review' : 'discuss',
        prompt: `自由討論，剩餘 ${Math.ceil((this.ends - Date.now()) / 1000)} 秒。你可以主動發言或聆聽，不必等待點名。全桌已公開 ${seen} 段發言。用繁體中文簡短交談。${review}`,
        maxSteps: 2,
        tools: [
          tool({
            name: 'speak',
            description: '向全桌發言。用一句具體線索、質疑或回應，不多於 120 字。',
            terminal: true,
            params: t.object({ text: t.str({ max: 120 }) }),
            handler: ({ text }) => {
              const speech = text.trim().replace(/\s+/g, ' ');
              if (!speech || this.lines.some((line) => line.text === speech))
                throw new ToolRejected('請勿重複或傳送空白訊息');
              return speech;
            },
          }),
          tool({
            name: 'listen',
            description: '保持沉默，等待新消息或稍後再判斷。',
            terminal: true,
            params: t.empty(),
            handler: () => null,
          }),
          ...this.table.workspace(m.seat).tools({ notebook: true }),
        ],
        fallback: () => null,
      })
      .then((res) => {
        if (this.stopped) return;
        m.busy = false;
        if (res.tool === 'speak' && typeof res.value === 'string') {
          m.draft = { text: res.value, seen, reviewed: !!draft, ready: Math.max(Date.now(), earliest) };
        } else {
          m.wakeAt = Math.max(earliest, Date.now() + (this.lines.length > seen ? 0 : this.pace.idle));
        }
      })
      .catch(() => {
        if (!this.stopped) this.fail();
      });
  }
}
