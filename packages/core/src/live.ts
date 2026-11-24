/**
 * Live discussion: real-time, event-driven, many agents at once.
 *
 * Nobody is polled in turn. Every agent runs its own loop: it wakes up, looks
 * at what happened since it last looked, and decides for itself — say
 * something now, or `listen` until a condition (anyone speaks / I am
 * addressed / N seconds pass). Speaking takes airtime proportional to length,
 * thinking takes as long as the model actually took, so agents talk over each
 * other's assumptions exactly like people do: a speech can land after others
 * already moved on (we record how many speeches it missed — `stale`).
 *
 * Time is a VIRTUAL clock driven by measured model latency, scheduled as a
 * discrete-event simulation. Real runs feel live; recorded runs replay
 * byte-for-byte because the cassette carries the same latencies.
 * Calls run concurrently whenever their outcomes cannot affect each other
 * (every reply needs at least `minThinkMs`).
 */
import { tool, type ActResult, type Tool } from "./agent.ts";
import type { SeatId } from "./events.ts";
import type { Rng } from "./rng.ts";
import { t } from "./schema.ts";
import { clockLabel, type Table } from "./table.ts";

export interface Utterance {
  text: string;
  to?: string | null;
  tag?: string | null;
  data?: Record<string, unknown>;
  /** Called when the speech actually goes on air (after thinking, and after anyone already talking). */
  onAir?: (info: { atMs: number; stale: number; thinkMs: number }) => void;
}

export type ListenUntil = "any_speech" | "addressed" | "seconds";

export interface LiveOptions {
  seats?: SeatId[];
  /** Length of the discussion in virtual ms. */
  durationMs: number;
  /** Optional per-seat speech cap (omit for unlimited speeches within durationMs). */
  maxSpeechesPerSeat?: number | null;
  /** Cap on wake-ups (model acts) per seat: the cost ceiling. */
  maxActsPerSeat?: number;
  wordsPerMinute?: number;
  minThinkMs?: number;
  /** Wake a silent seat after this long even if its condition never fires. */
  idleWakeMs?: number;
  maxSteps?: number;
  /** Short situational prompt for each wake-up (news is prepended automatically). */
  prompt: (seat: SeatId, ctx: LiveContext) => string;
  /** The game's speaking tool(s); call `utter` from the handler instead of announcing directly. */
  speakTools: (seat: SeatId, utter: (u: Utterance) => void) => Tool[];
  infoTools?: (seat: SeatId) => Tool[];
}

export interface LiveContext {
  nowMs: number;
  durationMs: number;
  speeches: number;
  spokenBy: (seat: SeatId) => number;
}

export interface LiveStats { speeches: number; acts: number; endedAtMs: number; reason: string }

type Item =
  | { t: number; kind: "wake"; seat: SeatId }
  | { t: number; kind: "land"; seat: SeatId; startedAt: number; thinkMs: number; utter: Utterance | null; listen: ListenSpec }
  | { t: number; kind: "air"; seat: SeatId; startedAt: number; readyAt: number; thinkMs: number; utter: Utterance };

interface ListenSpec { until: ListenUntil; seconds: number }
const KIND_ORDER = { air: 0, land: 1, wake: 2 } as const;

export async function runLive(table: Table, o: LiveOptions): Promise<LiveStats> {
  const seats = o.seats ?? table.ids;
  const order = new Map(seats.map((s, i) => [s, i]));
  const wpm = o.wordsPerMinute ?? 220;
  const minThink = o.minThinkMs ?? 1500;
  const idle = o.idleWakeMs ?? 20_000;
  const maxSpeeches = o.maxSpeechesPerSeat ?? Infinity;
  const maxActs = o.maxActsPerSeat ?? 12;
  const thinkRng = new Map<SeatId, Rng>(seats.map((s) => [s, table.rng.fork(`think:${s}`)]));

  // Virtual clock for the event log while live; restored (monotonic) afterwards.
  const base = table.log.now();
  let now = 0;
  table.log.setClock(() => base + now);

  const queue: Item[] = [];
  const push = (it: Item) => {
    queue.push(it);
    queue.sort((a, b) =>
      a.t - b.t
      || KIND_ORDER[a.kind] - KIND_ORDER[b.kind]
      // FIFO for speeches waiting on the floor so lower seat numbers cannot starve higher seats.
      || (a.kind === "air" && b.kind === "air" ? a.readyAt - b.readyAt : 0)
      || order.get(a.seat)! - order.get(b.seat)!);
  };
  const pendingWake = new Map<SeatId, number>();
  const wake = (seat: SeatId, at: number) => {
    if (inflight.has(seat) || waitingForFloor.has(seat) || acts.get(seat)! >= maxActs || at >= o.durationMs) return;
    const cur = pendingWake.get(seat);
    if (cur !== undefined && cur <= at) return;
    if (cur !== undefined) queue.splice(queue.findIndex((q) => q.kind === "wake" && q.seat === seat), 1);
    pendingWake.set(seat, at);
    push({ t: at, kind: "wake", seat });
  };

  const inflight = new Map<SeatId, { startedAt: number; done: Promise<void> }>();
  const waitingForFloor = new Set<SeatId>();   // has a finished speech queued behind someone else's
  const acts = new Map(seats.map((s) => [s, 0]));
  const spoken = new Map(seats.map((s) => [s, 0]));      // aired
  const committed = new Map(seats.map((s) => [s, 0]));   // landed (aired or waiting for the floor)
  const listening = new Map<SeatId, ListenSpec>();
  const aired: { seat: SeatId; at: number; to: string | null }[] = [];
  let airUntil = 0;
  let reason = "time";

  const ctx = (): LiveContext => ({ nowMs: now, durationMs: o.durationMs, speeches: aired.length, spokenBy: (s) => spoken.get(s)! });

  const startAct = (seat: SeatId) => {
    const startedAt = now;
    acts.set(seat, acts.get(seat)! + 1);
    let utter: Utterance | null = null;
    let listen: ListenSpec = { until: "any_speech", seconds: 0 };
    const canSpeak = committed.get(seat)! < maxSpeeches;
    const tools: Tool[] = [
      ...(canSpeak ? o.speakTools(seat, (u) => { utter = u; }) : []),
      tool({
        name: "listen", terminal: true,
        description: "Stay quiet and keep watching. Wake again when anyone speaks, only when you are addressed, or after N seconds.",
        params: t.object({ until: t.oneOf(["any_speech", "addressed", "seconds"] as const), seconds: t.int(2, 90), thought: t.str({ max: 200 }) },
          { optional: ["seconds", "thought"] }),
        handler: (a) => { listen = { until: a.until, seconds: a.seconds ?? 15 }; return { ack: "listening" }; },
      }),
      ...(o.infoTools?.(seat) ?? []),
    ];
    const done = table.ask(seat, {
      name: `live@${clockLabel(startedAt)}`,
      prompt: o.prompt(seat, ctx()) + (canSpeak ? "" : "\n(You have used all your speeches; you can only listen now.)"),
      tools, maxSteps: o.maxSteps ?? 4,
      fallback: () => ({ listen: "any_speech" }),
    }).then((res: ActResult) => {
      const thinkMs = Math.max(minThink, res.latencyMs || thinkRng.get(seat)!.int(1500, 5000));
      inflight.delete(seat);
      push({ t: startedAt + thinkMs, kind: "land", seat, startedAt, thinkMs, utter, listen });
    });
    inflight.set(seat, { startedAt, done });
  };

  const goOnAir = (it: Extract<Item, { kind: "air" }>) => {
    const stale = aired.filter((a) => a.at > it.startedAt && a.seat !== it.seat).length;
    spoken.set(it.seat, spoken.get(it.seat)! + 1);
    const airMs = Math.round((it.utter.text.split(/\s+/).length / wpm) * 60_000);
    airUntil = now + airMs;
    table.say(it.seat, it.utter.text, { to: it.utter.to, tag: it.utter.tag,
      data: { ...it.utter.data, atMs: now, airMs, thinkMs: it.thinkMs, stale } });
    it.utter.onAir?.({ atMs: now, stale, thinkMs: it.thinkMs });
    aired.push({ seat: it.seat, at: now, to: it.utter.to ?? null });
    for (const s of seats) {
      if (s === it.seat) continue;
      const l = listening.get(s);
      if (!l) continue;
      const addressed = it.utter.to === table.name(s) || it.utter.text.includes(table.name(s));
      if (l.until === "any_speech" || (l.until === "addressed" && addressed)) wake(s, airUntil);
    }
  };

  // Everyone opens their eyes at slightly different moments.
  for (const s of seats) wake(s, thinkRng.get(s)!.int(0, 3000));

  while (queue.length || inflight.size) {
    const next = queue[0];
    // Safe to process `next` only if no in-flight call could still land before it.
    const blocked = !next || [...inflight.values()].some((f) => f.startedAt + minThink <= next.t);
    if (blocked) {
      await Promise.race([...inflight.values()].map((f) => f.done));
      continue;
    }
    queue.shift();
    now = next.t;
    if (next.kind === "wake") {
      pendingWake.delete(next.seat);
      if (now >= o.durationMs) continue;
      listening.delete(next.seat);
      startAct(next.seat);
    } else if (next.kind === "land") {
      if (next.utter && now < o.durationMs) {
        committed.set(next.seat, committed.get(next.seat)! + 1);
        waitingForFloor.add(next.seat);
        push({ t: Math.max(now, airUntil), kind: "air", seat: next.seat, startedAt: next.startedAt, readyAt: now, thinkMs: next.thinkMs, utter: next.utter });
      } else if (next.utter) {
        table.record({ type: "cut_off", seat: next.seat, atMs: now });
        table.tell(next.seat, "Time ran out before you got the floor — nobody heard what you were about to say.");
      }
      const l = next.listen;
      listening.set(next.seat, l);
      const heard = aired.some((a) => a.at > next.startedAt && a.seat !== next.seat &&
        (l.until === "any_speech" || (l.until === "addressed" && a.to === table.name(next.seat))));
      if (l.until === "seconds") wake(next.seat, now + l.seconds * 1000);
      else if (heard && !next.utter) wake(next.seat, now);
      else wake(next.seat, now + idle);
    } else {
      if (now >= o.durationMs) {
        table.record({ type: "cut_off", seat: next.seat, atMs: now });
        table.tell(next.seat, "Time ran out before you got the floor — nobody heard what you were about to say.");
        continue;
      }
      if (now < airUntil) { push({ ...next, t: airUntil }); continue; }   // someone is still talking: wait for the floor
      waitingForFloor.delete(next.seat);
      goOnAir(next);
      const l = listening.get(next.seat) ?? { until: "any_speech", seconds: 0 };
      if (l.until === "seconds") wake(next.seat, airUntil + l.seconds * 1000);
      else wake(next.seat, airUntil + idle);
    }
    if (!queue.length && !inflight.size) reason = "everyone done";
  }
  if ([...acts.values()].every((n) => n >= maxActs)) reason = "act budget";

  const endedAt = Math.max(now, airUntil);
  const wallAtEnd = Date.now();
  table.log.setClock(() => base + endedAt + (Date.now() - wallAtEnd));
  const stats = { speeches: aired.length, acts: [...acts.values()].reduce((a, b) => a + b, 0), endedAtMs: endedAt, reason };
  table.record({ type: "live_end", ...stats });
  return stats;
}
