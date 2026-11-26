/**
 * Tools and players.
 *
 * A `Player` is anything that can take an act: `act(request) -> ActResult`.
 * `LLMPlayer` is the agent: a persistent chat session for the whole game, a
 * private notebook, and a provider. For each act the table hands it an
 * observation plus the exact tools granted *for this act*; it loops
 * model -> tool call -> validated result -> model ... until a terminal tool
 * succeeds, or the step budget runs out and the table's fallback is applied
 * (and recorded as such).
 */
import type { SeatId, Visibility, EventKind } from "./events.ts";
import {
  TERMINAL_MARK, ProviderError, zeroUsage,
  type ChatMessage, type Completion, type Provider, type ToolSchema, type Usage,
} from "./providers.ts";
import { validate, type S } from "./schema.ts";

export class ToolRejected extends Error {
  override name = "ToolRejected";
}

export interface Tool<A = any> {
  name: string;
  description: string;
  params: S<A>;
  terminal?: boolean;
  handler: (args: A) => unknown;
}

/** Identity helper so `args` is typed from `params`. */
export function tool<A>(def: Tool<A>): Tool<A> {
  return def;
}

export function toolSchema(t: Tool): ToolSchema {
  return {
    type: "function",
    function: { name: t.name, description: t.terminal ? `${TERMINAL_MARK} ${t.description}` : t.description, parameters: t.params.json },
  };
}

export interface ActRequest {
  name: string;                 // e.g. "night:Seer", "vote"
  observation: string;
  tools: Tool[];
  maxSteps: number;
  fallback: () => unknown;
}

export interface ActResult {
  tool: string | null;
  value: unknown;               // terminal handler's return value, or the fallback's
  args?: Record<string, unknown>;
  steps: number;
  fallback: boolean;
  error?: string;
  thought: string;
  latencyMs: number;
  usage: Usage;
}

export type TraceFn = (kind: EventKind, data: Record<string, unknown>, visibility?: Visibility) => void;

export interface PlayerContext {
  seat: SeatId;
  name: string;
  systemPrompt: string;
  trace: TraceFn;
  /** Read-only view of this seat's notebook for compaction. */
  recentNotes?: (limit: number) => readonly string[];
}

export interface PlayerStats extends Usage { calls: number; toolCalls: number }

export interface Player {
  readonly displayName?: string;
  readonly kind: string;
  readonly model: string;
  readonly stats: PlayerStats;
  init(ctx: PlayerContext): void;
  act(req: ActRequest): Promise<ActResult>;
  /** Everything this player was ever shown (for leak tests). */
  transcript(): readonly unknown[];
}

const short = (v: unknown, limit = 400): string => {
  const s = typeof v === "string" ? v : JSON.stringify(v);
  return s.length <= limit ? s : s.slice(0, limit) + "…";
};

export interface AgentHooks {
  /** Inspect or transform messages right before each model call (e.g. inject a reflection/planning step). */
  beforeModel?: (ctx: { seat: SeatId; name: string; act: string; step: number; messages: ChatMessage[]; tools: ToolSchema[] }) => ChatMessage[] | void | Promise<ChatMessage[] | void>;
  /** Observe each model completion (e.g. custom telemetry / OTel). */
  afterModel?: (ctx: { seat: SeatId; name: string; act: string; step: number; completion: Completion }) => void | Promise<void>;
  /** Return a string reason to reject a tool call before execution (custom guardrails). */
  beforeTool?: (ctx: { seat: SeatId; name: string; act: string; tool: string; args: Record<string, unknown> }) => string | void | Promise<string | void>;
  /** Observe every tool call result. */
  afterTool?: (ctx: { seat: SeatId; name: string; act: string; tool: string; args: Record<string, unknown>; ok: boolean; result: unknown }) => void | Promise<void>;
}

export interface LLMPlayerOptions {
  maxContextChars?: number;
  /** Hard cap on prompt+completion tokens for this agent across the game (triggers marked fallback if exceeded). */
  maxTotalTokens?: number;
  /** Hard cap on model calls for this agent across the game. */
  maxTotalCalls?: number;
  hooks?: AgentHooks;
}

export class LLMPlayer implements Player {
  readonly kind = "llm";
  readonly provider: Provider;
  readonly stats: PlayerStats = { ...zeroUsage(), calls: 0, toolCalls: 0 };
  messages: ChatMessage[] = [];
  private readonly shown: ChatMessage[] = [];
  private ctx!: PlayerContext;
  private queue: Promise<unknown> = Promise.resolve();
  private readonly maxContextChars: number;
  private readonly maxTotalTokens?: number;
  private readonly maxTotalCalls?: number;
  private readonly hooks?: AgentHooks;

  constructor(provider: Provider, opts: LLMPlayerOptions = {}) {
    this.provider = provider;
    this.maxContextChars = opts.maxContextChars ?? 60_000;
    this.maxTotalTokens = opts.maxTotalTokens;
    this.maxTotalCalls = opts.maxTotalCalls;
    this.hooks = opts.hooks;
  }

  get displayName() { return this.provider.displayName; }

  get model(): string {
    return this.provider.model;
  }

  init(ctx: PlayerContext): void {
    this.ctx = ctx;
    this.messages = [{ role: "system", content: ctx.systemPrompt }];
    this.shown.push(this.messages[0]);
  }

  transcript(): readonly unknown[] {
    return this.shown;
  }

  private push(msg: ChatMessage): void {
    this.shown.push(msg);
    const last = this.messages[this.messages.length - 1];
    // Merge consecutive user turns; some endpoints reject user,user.
    if (msg.role === "user" && last?.role === "user") {
      this.messages[this.messages.length - 1] = { role: "user", content: `${last.content}\n\n${msg.content}` };
      return;
    }
    this.messages.push(msg);
  }

  private compact(): void {
    const size = this.messages.reduce((n, m) => n + JSON.stringify(m).length, 0);
    if (size <= this.maxContextChars) return;
    const userIdx = this.messages.map((m, i) => (m.role === "user" && i > 1 ? i : -1)).filter((i) => i > 0);
    if (userIdx.length <= 2) return;
    const keepFrom = userIdx[Math.floor(userIdx.length / 2)];
    const notes = (this.ctx.recentNotes?.(12) ?? []).map((n) => `- ${n}`).join("\n") || "(empty)";
    this.messages = [
      this.messages[0],
      { role: "user", content: `[Context compacted: ${keepFrom - 1} older messages removed. Use review tools for the full public record.]\nYour notebook so far:\n${notes}` },
      ...this.messages.slice(keepFrom),
    ];
    this.ctx.trace("context_compacted", { droppedMessages: keepFrom - 1 });
  }

  /** Acts are serialised per player, even if the table asks concurrently. */
  act(req: ActRequest): Promise<ActResult> {
    const run = this.queue.then(() => this.run(req));
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async run(req: ActRequest): Promise<ActResult> {
    const { trace } = this.ctx;
    this.compact();
    this.push({ role: "user", content: req.observation });
    const byName = new Map(req.tools.map((x) => [x.name, x]));
    const terminal = req.tools.filter((x) => x.terminal);
    const usage = zeroUsage();
    let latency = 0;
    let reasoning = "";
    trace("act_start", { act: req.name, tools: req.tools.map((x) => x.name) });

    for (let step = 0; step < req.maxSteps; step++) {
      if (this.maxTotalCalls !== undefined && this.stats.calls >= this.maxTotalCalls) {
        return this.fallback(req, step, `call budget exhausted (${this.stats.calls}/${this.maxTotalCalls})`, latency, usage);
      }
      if (this.maxTotalTokens !== undefined && this.stats.promptTokens + this.stats.completionTokens >= this.maxTotalTokens) {
        return this.fallback(req, step, `token budget exhausted (${this.stats.promptTokens + this.stats.completionTokens}/${this.maxTotalTokens})`, latency, usage);
      }
      const last = step === req.maxSteps - 1;
      const offered = last && terminal.length ? terminal : req.tools;
      const schemas = offered.map(toolSchema);
      const msgs = (await this.hooks?.beforeModel?.({
        seat: this.ctx.seat, name: this.ctx.name, act: req.name, step, messages: this.messages, tools: schemas,
      })) ?? this.messages;
      let c: Completion;
      try {
        c = await this.provider.complete(msgs, schemas, last ? "required" : "auto");
      } catch (e) {
        if (!(e instanceof ProviderError)) throw e;
        trace("provider_error", { act: req.name, error: short(e.message, 300) });
        return this.fallback(req, step, `provider error: ${e.message}`, latency, usage);
      }
      await this.hooks?.afterModel?.({ seat: this.ctx.seat, name: this.ctx.name, act: req.name, step, completion: c });
      latency += c.latencyMs;
      for (const k of ["promptTokens", "completionTokens", "cachedTokens"] as const) {
        usage[k] += c.usage[k] ?? 0;
        this.stats[k] += c.usage[k] ?? 0;
      }
      this.stats.calls++;
      reasoning = c.reasoning || reasoning;
      this.push(c.message);
      trace("llm_call", {
        act: req.name, step, model: c.model, latencyMs: c.latencyMs, usage: c.usage,
        text: c.text ? short(c.text, 300) : undefined,
        reasoning: c.reasoning ? short(c.reasoning, 600) : undefined,
        toolCalls: c.toolCalls.map((x) => x.name),
      });

      if (!c.toolCalls.length) {
        const hint = !c.text && c.reasoning
          ? "Your response ran out of tokens while thinking before calling a tool. Think briefly and call one of your tools now."
          : "Nobody can see plain-text replies. Act by calling exactly one of your tools.";
        this.push({ role: "user", content: hint });
        continue;
      }

      let done: ActResult | null = null;
      for (const call of c.toolCalls) {
        if (done) {
          this.push({ role: "tool", tool_call_id: call.id, name: call.name, content: JSON.stringify({ ok: false, error: "ignored: your turn already ended" }) });
          continue;
        }
        const { ok, content, value } = await this.dispatch(call, byName, offered, req.name);
        this.stats.toolCalls++;
        this.push({ role: "tool", tool_call_id: call.id, name: call.name, content: JSON.stringify(content) });
        await this.hooks?.afterTool?.({
          seat: this.ctx.seat, name: this.ctx.name, act: req.name, tool: call.name,
          args: call.arguments ?? {}, ok, result: ok ? content.result : content.error,
        });
        trace("tool_call", {
          act: req.name, step, tool: call.name, ok,
          args: call.arguments ?? short(call.raw),
          result: short(ok ? content.result : content.error, 300),
        });
        const t = byName.get(call.name);
        if (ok && t?.terminal) {
          const thought = typeof call.arguments?.thought === "string" ? call.arguments.thought : "";
          done = { tool: call.name, value, args: call.arguments ?? {}, steps: step + 1, fallback: false, thought: thought || reasoning, latencyMs: latency, usage };
        }
      }
      if (done) {
        trace("act_end", { act: req.name, tool: done.tool, steps: done.steps, latencyMs: done.latencyMs });
        return done;
      }
    }
    return this.fallback(req, req.maxSteps, "step budget exhausted", latency, usage);
  }

  private async dispatch(call: { name: string; arguments: Record<string, unknown> | null }, byName: Map<string, Tool>, offered: Tool[], actName: string):
    Promise<{ ok: boolean; content: { ok: boolean; result?: unknown; error?: string }; value?: unknown }> {
    const t = byName.get(call.name);
    if (!t || !offered.includes(t)) {
      return { ok: false, content: { ok: false, error: `tool '${call.name}' is not available right now. Available: ${offered.map((x) => x.name).join(", ")}` } };
    }
    if (call.arguments === null) return { ok: false, content: { ok: false, error: "arguments were not valid JSON" } };
    const problems = validate(call.arguments, t.params.json);
    if (problems.length) return { ok: false, content: { ok: false, error: problems.slice(0, 5).join("; ") } };
    const hookReject = await this.hooks?.beforeTool?.({ seat: this.ctx.seat, name: this.ctx.name, act: actName, tool: call.name, args: call.arguments });
    if (typeof hookReject === "string" && hookReject) return { ok: false, content: { ok: false, error: hookReject } };
    try {
      const value = await t.handler(call.arguments);
      const result = t.terminal ? (value && typeof value === "object" && "ack" in value ? (value as { ack: unknown }).ack : "done") : value;
      return { ok: true, content: { ok: true, result }, value };
    } catch (e) {
      if (e instanceof ToolRejected) return { ok: false, content: { ok: false, error: e.message } };
      throw e;
    }
  }

  private fallback(req: ActRequest, steps: number, reason: string, latency: number, usage: Usage): ActResult {
    const value = req.fallback();
    this.ctx.trace("fallback", { act: req.name, reason: short(reason, 300), value: value as never });
    const last = this.messages[this.messages.length - 1];
    if (last?.role === "assistant" && last.tool_calls?.length) {
      for (const call of last.tool_calls) {
        this.push({ role: "tool", tool_call_id: call.id, name: call.function.name, content: JSON.stringify({ ok: false, error: "turn ended by the moderator" }) });
      }
    }
    this.push({ role: "user", content: `[${req.name}] The moderator ended your turn: ${reason}.` });
    return { tool: null, value, steps, fallback: true, error: reason, thought: "", latencyMs: latency, usage };
  }
}
