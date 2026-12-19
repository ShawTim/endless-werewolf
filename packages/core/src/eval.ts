/**
 * Game-agnostic evaluation metrics for Endless Werewolf.
 *
 * Works on any game's `GameRecord[]` or raw `GameEvent[]` (from events.jsonl):
 *  - Wilson 95% confidence intervals (accurate for small N = 20..50)
 *  - Brier score + 5-bin calibration table for probabilistic predictions
 *  - Harness reliability: tool rejection rate, self-correction (guardrail
 *    recovery) rate, fallback rate, token usage, latency
 */
import type { GameEvent, SeatId } from "./events.ts";
import type { GameRecord } from "./game.ts";

export interface Prediction {
  /** Predicted probability in [0, 1]. */
  p: number;
  actual: 0 | 1;
}

export interface CalibrationBin {
  bucket: string;
  n: number;
  meanP: number;
  actualRate: number;
}

export interface BrierSummary {
  n: number;
  score: number | null;
  ci95: [number, number] | null;
  calibration: CalibrationBin[];
}

export interface EventReliability {
  compactions: number;
  estimatedTokensRemoved: number;
  summaryTokens: number;
  acts: number;
  modelCalls: number;
  toolCalls: number;
  toolRejections: number;
  actsWithRejection: number;
  selfCorrectedActs: number;
  fallbacks: number;
  totalLatencyMs: number;
  promptTokens: number;
  completionTokens: number;
  cachedTokens: number;
}

export interface ModelMetrics extends EventReliability {
  model: string;
  games: number;
  wins: number;
  winRate: number;
  winCi95: [number, number];
  rejectionRate: number;
  recoveryRate: number | null;
  fallbackRate: number;
  avgLatencyMs: number | null;
}

export interface EvalSummary {
  games: number;
  models: Record<string, ModelMetrics>;
}

const r4 = (x: number) => Math.round(x * 10_000) / 10_000;

/** Wilson score interval for a binomial proportion (z = 1.96 => 95% CI). */
export function wilsonInterval(successes: number, trials: number, z = 1.96): [number, number] {
  if (trials <= 0) return [0, 0];
  const p = Math.min(1, Math.max(0, successes / trials));
  const z2 = z * z;
  const denom = 1 + z2 / trials;
  const center = (p + z2 / (2 * trials)) / denom;
  const half = (z / denom) * Math.sqrt((p * (1 - p) + z2 / (4 * trials)) / trials);
  return [r4(Math.max(0, center - half)), r4(Math.min(1, center + half))];
}

/** Brier score (lower is better; 0 = perfect, 0.25 = uninformative 50% coin flip) + 5-bin calibration. */
export function brierScore(preds: readonly Prediction[]): BrierSummary {
  const bins = [
    { label: "0-20%", lo: 0, hi: 0.2, n: 0, sumP: 0, sumY: 0 },
    { label: "20-40%", lo: 0.2, hi: 0.4, n: 0, sumP: 0, sumY: 0 },
    { label: "40-60%", lo: 0.4, hi: 0.6, n: 0, sumP: 0, sumY: 0 },
    { label: "60-80%", lo: 0.6, hi: 0.8, n: 0, sumP: 0, sumY: 0 },
    { label: "80-100%", lo: 0.8, hi: 1.01, n: 0, sumP: 0, sumY: 0 },
  ];
  const n = preds.length;
  if (!n) return { n: 0, score: null, ci95: null, calibration: bins.map((b) => ({ bucket: b.label, n: 0, meanP: 0, actualRate: 0 })) };

  const errs: number[] = [];
  let sum = 0;
  for (const { p: raw, actual } of preds) {
    const p = Math.min(1, Math.max(0, raw));
    const e = (p - actual) ** 2;
    errs.push(e);
    sum += e;
    const bin = bins.find((b) => p >= b.lo && p < b.hi) ?? bins[bins.length - 1];
    bin.n++;
    bin.sumP += p;
    bin.sumY += actual;
  }
  const mean = sum / n;
  const variance = n > 1 ? errs.reduce((s, e) => s + (e - mean) ** 2, 0) / (n - 1) : 0;
  const half = n > 1 ? 1.96 * Math.sqrt(variance / n) : 0;
  return {
    n,
    score: r4(mean),
    ci95: [r4(Math.max(0, mean - half)), r4(Math.min(1, mean + half))],
    calibration: bins.map((b) => ({
      bucket: b.label,
      n: b.n,
      meanP: b.n ? r4(b.sumP / b.n) : 0,
      actualRate: b.n ? r4(b.sumY / b.n) : 0,
    })),
  };
}

export function emptyReliability(): EventReliability {
  return {
    compactions: 0, estimatedTokensRemoved: 0, summaryTokens: 0,
    acts: 0, modelCalls: 0, toolCalls: 0, toolRejections: 0, actsWithRejection: 0,
    selfCorrectedActs: 0, fallbacks: 0, totalLatencyMs: 0, promptTokens: 0, completionTokens: 0, cachedTokens: 0,
  };
}

/** Extract per-seat harness reliability metrics from an event stream. */
export function reliabilityBySeat(events: readonly GameEvent[]): Record<SeatId, EventReliability> {
  const out: Record<SeatId, EventReliability> = {};
  const get = (seat: SeatId) => (out[seat] ??= emptyReliability());
  const actRejected = new Map<string, boolean>();

  for (const e of events) {
    if (!e.actor) continue;
    const m = get(e.actor);
    const act = String(e.data?.act ?? "");
    const key = `${e.actor}:${act}`;
    if (e.kind === "act_start") {
      m.acts++;
      actRejected.set(key, false);
    } else if (e.kind === 'context_compacted') {
      m.compactions++;
      m.estimatedTokensRemoved += Number(e.data?.beforeTokens ?? 0) - Number(e.data?.afterTokens ?? 0);
      m.summaryTokens += Number(e.data?.summaryTokens ?? 0);
    }
    if (e.kind === 'llm_call' || (e.kind === 'context_compacted' && e.data?.usage)) {
      m.modelCalls++;
      m.totalLatencyMs += Number(e.data?.latencyMs ?? 0);
      const u = (e.data?.usage ?? {}) as Record<string, number>;
      m.promptTokens += u.promptTokens ?? 0;
      m.completionTokens += u.completionTokens ?? 0;
      m.cachedTokens += u.cachedTokens ?? 0;
    } else if (e.kind === "tool_call") {
      m.toolCalls++;
      if (e.data?.ok === false) {
        m.toolRejections++;
        actRejected.set(key, true);
      }
    } else if (e.kind === "act_end") {
      if (actRejected.get(key)) {
        m.actsWithRejection++;
        m.selfCorrectedActs++;
      }
      actRejected.delete(key);
    } else if (e.kind === "fallback") {
      m.fallbacks++;
      if (actRejected.get(key)) m.actsWithRejection++;
      actRejected.delete(key);
    }
  }
  return out;
}

export function mergeReliability(target: EventReliability, src: EventReliability): void {
  target.compactions += src.compactions;
  target.estimatedTokensRemoved += src.estimatedTokensRemoved;
  target.summaryTokens += src.summaryTokens;
  target.acts += src.acts;
  target.modelCalls += src.modelCalls;
  target.toolCalls += src.toolCalls;
  target.toolRejections += src.toolRejections;
  target.actsWithRejection += src.actsWithRejection;
  target.selfCorrectedActs += src.selfCorrectedActs;
  target.fallbacks += src.fallbacks;
  target.totalLatencyMs += src.totalLatencyMs;
  target.promptTokens += src.promptTokens;
  target.completionTokens += src.completionTokens;
  target.cachedTokens += src.cachedTokens;
}

/** Game-agnostic summary across a batch of finished games. */
export function evaluateRecords(records: readonly GameRecord[]): EvalSummary {
  const acc: Record<string, EventReliability & { games: number; wins: number }> = {};
  for (const rec of records) {
    const winners = new Set(rec.outcome.winners);
    const rel = reliabilityBySeat(rec.events);
    for (const s of rec.seats) {
      const label = String(s.meta?.model ?? s.model);
      const row = (acc[label] ??= { ...emptyReliability(), games: 0, wins: 0 });
      row.games++;
      if (winners.has(s.id)) row.wins++;
      if (rel[s.id]) mergeReliability(row, rel[s.id]);
    }
  }
  const models: Record<string, ModelMetrics> = {};
  for (const [model, r] of Object.entries(acc)) {
    models[model] = {
      model,
      ...r,
      winRate: r.games ? r4(r.wins / r.games) : 0,
      winCi95: wilsonInterval(r.wins, r.games),
      rejectionRate: r.toolCalls ? r4(r.toolRejections / r.toolCalls) : 0,
      recoveryRate: r.actsWithRejection ? r4(r.selfCorrectedActs / r.actsWithRejection) : null,
      fallbackRate: r.acts ? r4(r.fallbacks / r.acts) : 0,
      avgLatencyMs: r.modelCalls ? Math.round(r.totalLatencyMs / r.modelCalls) : null,
    };
  }
  return { games: records.length, models };
}
