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
import { clockLabel, quoteUntrusted, type Table } from "./table.ts";

export interface Utterance {
  text: string;
  to?: string | null;
  tag?: string | null;
  /** Seat the draft answers, if different from the person it addresses. */
  replyToSeat?: SeatId;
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
  /** Equal virtual decision time for all seats. Does not change measured provider statistics. */
  fixedThinkMs?: number;
  /** Wake a silent seat after this long even if its condition never fires. */
  idleWakeMs?: number | null; // null: sleep until the requested event/timer
  /** Recheck a queued draft at most once, only on relevant new speech. */
  reviewDrafts?: boolean;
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

type WakeReason = "opening" | "any_speech" | "addressed" | "timer" | "idle" | "draft_review";
interface Speech { seat: SeatId; addressed: Set<SeatId>; seq: number }
interface Decision { seat: SeatId; seen: number; thinkMs: number; reviewed: boolean }
interface ReviewResult { decision: "keep" | "replace" | "withdraw"; fallback: boolean }
type Item =
  | { t: number; kind: "wake"; seat: SeatId; reason: WakeReason; eventSeq?: number }
  | (Decision & { t: number; kind: "land"; utter: Utterance | null; listen: ListenSpec; review?: ReviewResult })
  | (Decision & { t: number; kind: "air"; readyAt: number; utter: Utterance });
type Draft = Extract<Item, { kind: "air" }>;

interface ListenSpec { until: ListenUntil; seconds: number }
const KIND_ORDER = { air: 0, land: 1, wake: 2 } as const;

export async function runLive(table: Table, o: LiveOptions): Promise<LiveStats> {
  const seats = o.seats ?? table.ids;
  const order = new Map(seats.map((s, i) => [s, i]));
  const wpm = o.wordsPerMinute ?? 220;
  const fixed = o.fixedThinkMs;
  if (fixed !== undefined && (!Number.isSafeInteger(fixed) || fixed < 1)) throw new Error('invalid fixedThinkMs');
  const minThink = fixed ?? o.minThinkMs ?? 1500;
  const idle = o.idleWakeMs === undefined ? 20_000 : o.idleWakeMs;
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
  const wake = (seat: SeatId, at: number, reason: WakeReason, eventSeq?: number) => {
    if (inflight.has(seat) || waitingForFloor.has(seat) || acts.get(seat)! >= maxActs || at >= o.durationMs) return;
    const cur = pendingWake.get(seat);
    if (cur !== undefined && cur <= at) return;
    if (cur !== undefined) queue.splice(queue.findIndex((q) => q.kind === "wake" && q.seat === seat), 1);
    pendingWake.set(seat, at);
    push({ t: at, kind: "wake", seat, reason, eventSeq });
  };

  const inflight = new Map<SeatId, { startedAt: number; done: Promise<void> }>();
  const waitingForFloor = new Set<SeatId>();   // has a finished speech queued behind someone else's
  const acts = new Map(seats.map((s) => [s, 0]));
  const spoken = new Map(seats.map((s) => [s, 0]));      // aired
  const listening = new Map<SeatId, ListenSpec>();
  const aired: Speech[] = [];
  const matches = (a: Speech, s: SeatId, l: ListenSpec) => a.seat !== s &&
    (l.until === "any_speech" || (l.until === "addressed" && a.addressed.has(s)));
  const privateEvent = (seat: SeatId, data: Record<string, unknown>) =>
    table.record(data, { actor: seat, visibility: [seat] });
  const sleep = (s: SeatId, from: number, l: ListenSpec) => {
    if (l.until === "seconds") wake(s, from + l.seconds * 1000, "timer");
    else if (idle !== null) wake(s, from + idle, "idle");
  };
  let airUntil = 0;
  let reason = "time";

  const ctx = (): LiveContext => ({ nowMs: now, durationMs: o.durationMs, speeches: aired.length, spokenBy: (s) => spoken.get(s)! });

  const startAct = (seat: SeatId, reason: WakeReason, eventSeq?: number, draft?: Draft) => {
    const startedAt = now;
    const seen = aired.length;
    privateEvent(seat, { type: "live_wake", reason, eventSeq, atMs: now });
    acts.set(seat, acts.get(seat)! + 1);
    let utter: Utterance | null = null;
    let listen: ListenSpec = { until: "any_speech", seconds: 0 };
    const canSpeak = spoken.get(seat)! < maxSpeeches;
    const tools: Tool[] = [
      ...(draft ? [tool({ name: "keep_draft", description: "Air your existing draft unchanged.", params: t.empty(), terminal: true,
        handler: () => { utter = draft.utter; return { ack: "queued unchanged" }; } })] : []),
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
      name: `${draft ? "review" : "live"}@${clockLabel(startedAt)}`,
      prompt: o.prompt(seat, ctx()) + (draft ? `\nNobody heard your queued draft: «${quoteUntrusted(draft.utter.text)}». Read the updates. Use keep_draft, speak a replacement, or listen to withdraw. You don't hold the floor while deciding.` : "") + (canSpeak ? "" : "\n(You have used all your speeches; you can only listen now.)"),
      tools, maxSteps: o.maxSteps ?? 4,
      fallback: () => ({ listen: "any_speech" }),
    }).then((res: ActResult) => {
      const thinkMs = fixed ?? Math.max(minThink, res.latencyMs || thinkRng.get(seat)!.int(1500, 5000));
      inflight.delete(seat);
      const kept = draft && utter === draft.utter;
      const review: ReviewResult | undefined = draft ? { decision: kept ? "keep" : utter ? "replace" : "withdraw", fallback: res.fallback } : undefined;
      push({ t: startedAt + thinkMs, kind: "land", seat, seen: kept ? draft.seen : seen, thinkMs, reviewed: !!draft, utter, listen, review });
    });
    inflight.set(seat, { startedAt, done });
  };

  const goOnAir = (it: Extract<Item, { kind: "air" }>) => {
    const stale = aired.slice(it.seen).filter((a) => a.seat !== it.seat).length;
    spoken.set(it.seat, spoken.get(it.seat)! + 1);
    const airMs = Math.round((it.utter.text.split(/\s+/).length / wpm) * 60_000);
    airUntil = now + airMs;
    const event = table.say(it.seat, it.utter.text, { to: it.utter.to, tag: it.utter.tag,
      data: { ...it.utter.data, atMs: now, airMs, thinkMs: it.thinkMs, stale } });
    it.utter.onAir?.({ atMs: now, stale, thinkMs: it.thinkMs });
    const speech = { seat: it.seat, seq: event.seq, addressed: new Set(seats.filter((s) =>
      it.utter.to === table.name(s) || it.utter.text.includes(table.name(s)))) };
    aired.push(speech);
    for (const s of seats) {
      const l = listening.get(s);
      if (l && matches(speech, s, l)) wake(s, airUntil, l.until === "addressed" ? "addressed" : "any_speech", event.seq);
    }
  };

  // Everyone opens their eyes at slightly different moments.
  for (const s of seats) wake(s, thinkRng.get(s)!.int(0, 3000), "opening");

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
      startAct(next.seat, next.reason, next.eventSeq);
    } else if (next.kind === "land") {
      if (next.review) privateEvent(next.seat, { type: "draft_decision", ...next.review, atMs: now });
      if (next.utter && now < o.durationMs) {
        waitingForFloor.add(next.seat);
        push({ ...next, t: Math.max(now, airUntil), kind: "air", readyAt: now, utter: next.utter });
      } else if (next.utter) {
        table.record({ type: "cut_off", seat: next.seat, atMs: now });
        table.tell(next.seat, "Time ran out before you got the floor — nobody heard what you were about to say.");
      }
      const l = next.listen;
      listening.set(next.seat, l);
      const heard = aired.slice(next.seen).find((a) => matches(a, next.seat, l));
      if (heard && !next.utter) wake(next.seat, now, l.until === "addressed" ? "addressed" : "any_speech", heard.seq);
      else sleep(next.seat, now, l);
    } else {
      if (now >= o.durationMs) {
        table.record({ type: "cut_off", seat: next.seat, atMs: now });
        table.tell(next.seat, "Time ran out before you got the floor — nobody heard what you were about to say.");
        continue;
      }
      if (now < airUntil) { push({ ...next, t: airUntil }); continue; }   // someone is still talking: wait for the floor
      waitingForFloor.delete(next.seat);
      if (o.reviewDrafts && !next.reviewed && now > next.readyAt && acts.get(next.seat)! < maxActs) {
        const trigger = aired.slice(next.seen).find((a) => a.seat !== next.seat && (a.addressed.has(next.seat) ||
          a.seat === next.utter.replyToSeat || table.name(a.seat) === next.utter.to));
        if (trigger) {
          listening.delete(next.seat);
          startAct(next.seat, "draft_review", trigger.seq, next);
          continue; // no floor reservation; other queued speakers can go on air now
        }
      }
      goOnAir(next);
      sleep(next.seat, airUntil, listening.get(next.seat) ?? { until: "any_speech", seconds: 0 });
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
