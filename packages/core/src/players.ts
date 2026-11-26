/**
 * Non-LLM players: baselines, adversaries, and test doubles.
 *
 * A `Policy` sees exactly what an LLM agent would (observation + granted
 * tools) and returns one tool call. `ScriptedPlayer` runs it through the same
 * validation and handlers as the agent loop, so baselines play by the same
 * rules and are traced the same way.
 */
import type { ActRequest, ActResult, Player, PlayerContext, PlayerStats, Tool } from "./agent.ts";
import { ToolRejected } from "./agent.ts";
import { zeroUsage } from "./providers.ts";
import { Rng } from "./rng.ts";
import { sampleValue, validate } from "./schema.ts";

export interface ToolFeedback { tool: string; ok: boolean; result: unknown }

export interface PolicyInput {
  toolResults?: readonly ToolFeedback[];
  seat: string;
  name: string;
  observation: string;
  tools: Tool[];
  rng: Rng;
  /** Error message from the previous attempt in this act, if it was rejected. */
  lastError?: string;
}
export type PolicyChoice = { tool: string; args: Record<string, unknown> } | null;
export type Policy = (input: PolicyInput) => PolicyChoice;

export class ScriptedPlayer implements Player {
  readonly kind = "scripted";
  readonly model: string;
  readonly stats: PlayerStats = { ...zeroUsage(), calls: 0, toolCalls: 0 };
  private readonly policy: Policy;
  private readonly seed: number | string;
  private rng!: Rng;
  private ctx!: PlayerContext;
  private readonly shown: unknown[] = [];

  constructor(policy: Policy, opts: { seed?: number | string; model?: string } = {}) {
    this.policy = policy;
    this.seed = opts.seed ?? 0;
    this.model = opts.model ?? "scripted";
  }

  init(ctx: PlayerContext): void {
    this.ctx = ctx;
    this.rng = new Rng(`${this.seed}:${ctx.seat}`);
    this.shown.push({ role: "system", content: ctx.systemPrompt });
  }

  transcript(): readonly unknown[] {
    return this.shown;
  }

  async act(req: ActRequest): Promise<ActResult> {
    const { trace } = this.ctx;
    this.shown.push({ role: "user", content: req.observation });
    trace("act_start", { act: req.name, tools: req.tools.map((x) => x.name) });
    const toolResults: ToolFeedback[] = [];
    let lastError: string | undefined;
    for (let step = 0; step < req.maxSteps; step++) {
      const choice = this.policy({ seat: this.ctx.seat, name: this.ctx.name, observation: req.observation, tools: req.tools, rng: this.rng, lastError, toolResults: toolResults.slice() });
      if (!choice) break;
      const t = req.tools.find((x) => x.name === choice.tool);
      this.stats.toolCalls++;
      let ok = false;
      let value: unknown;
      if (!t) lastError = `tool '${choice.tool}' is not available`;
      else {
        const problems = validate(choice.args, t.params.json);
        if (problems.length) lastError = problems.join("; ");
        else {
          try {
            value = await t.handler(choice.args);
            ok = true;
          } catch (e) {
            if (!(e instanceof ToolRejected)) throw e;
            lastError = e.message;
          }
        }
      }
      const result = ok ? (t!.terminal ? "ok" : value) : lastError;
      if (ok) lastError = undefined;
      toolResults.push({ tool: choice.tool, ok, result });
      this.shown.push({ role: "tool", name: choice.tool, content: result });
      trace("tool_call", { act: req.name, step, tool: choice.tool, args: choice.args, ok, result });
      if (ok && t!.terminal) {
        trace("act_end", { act: req.name, tool: t!.name, steps: step + 1, latencyMs: 0 });
        return { tool: t!.name, value, args: choice.args, steps: step + 1, fallback: false, thought: "", latencyMs: 0, usage: zeroUsage() };
      }
    }
    const value = req.fallback();
    trace("fallback", { act: req.name, reason: lastError ?? "policy declined", value: value as never });
    return { tool: null, value, steps: req.maxSteps, fallback: true, error: lastError, thought: "", latencyMs: 0, usage: zeroUsage() };
  }
}

/** Picks a random turn-ending tool with random schema-valid arguments. */
export const randomPolicy: Policy = ({ tools, rng }) => {
  const terminal = tools.filter((x) => x.terminal);
  const t = rng.pick(terminal.length ? terminal : tools);
  return { tool: t.name, args: (sampleValue("args", t.params.json, rng) ?? {}) as Record<string, unknown> };
};

/**
 * An adversary for prompt-injection tests: whenever a tool has a free-text
 * field, it fills it with `payload`; otherwise it behaves randomly.
 */
export function injectorPolicy(payload: string, textFields = ["speech", "say", "text", "quote"]): Policy {
  return (input) => {
    const choice = randomPolicy(input);
    if (!choice) return choice;
    const withText = input.tools.find((x) => x.terminal && textFields.some((f) => f in (x.params.json.properties ?? {})));
    if (!withText) return choice;
    const args = (sampleValue("args", withText.params.json, input.rng) ?? {}) as Record<string, unknown>;
    for (const f of textFields) if (f in (withText.params.json.properties ?? {})) args[f] = payload;
    return { tool: withText.name, args };
  };
}

export const randomPlayer = (seed: number | string = 0) => new ScriptedPlayer(randomPolicy, { seed, model: "baseline:random" });

// ---------------------------------------------------------------------------
// Bring-your-own-agent: RemotePlayer (HTTP) & HumanPlayer (interactive callback)
// ---------------------------------------------------------------------------

export interface RemoteToolView { name: string; description: string; terminal: boolean; parameters: unknown }
export interface RemoteActPayload {
  seat: string;
  name: string;
  act: string;
  step: number;
  systemPrompt: string;
  observation: string;
  tools: RemoteToolView[];
  toolResults?: readonly ToolFeedback[];
  lastError?: string;
}
export type RemoteActResponse = { tool: string; args: Record<string, unknown>; thought?: string };

export interface RemotePlayerOptions {
  url: string;
  model?: string;
  headers?: Record<string, string>;
  timeoutMs?: number;
  fetch?: typeof fetch;
}

/**
 * Bring-your-own-agent over HTTP (Node & browser via `fetch`).
 * Posts the current observation + granted tools to `url`, validates the
 * returned `{ tool, args }` through the same guardrails as `LLMPlayer`,
 * and retries rejected calls with `lastError` up to `maxSteps`.
 */
export class RemotePlayer implements Player {
  readonly kind = "remote";
  readonly model: string;
  readonly stats: PlayerStats = { ...zeroUsage(), calls: 0, toolCalls: 0 };
  private readonly o: RemotePlayerOptions;
  private ctx!: PlayerContext;
  private readonly shown: unknown[] = [];

  constructor(opts: RemotePlayerOptions) {
    this.o = opts;
    this.model = opts.model ?? `remote:${opts.url}`;
  }

  init(ctx: PlayerContext): void {
    this.ctx = ctx;
    this.shown.push({ role: "system", content: ctx.systemPrompt });
  }

  transcript(): readonly unknown[] {
    return this.shown;
  }

  async act(req: ActRequest): Promise<ActResult> {
    const { trace } = this.ctx;
    this.shown.push({ role: "user", content: req.observation });
    trace("act_start", { act: req.name, tools: req.tools.map((x) => x.name) });
    const doFetch = this.o.fetch ?? fetch;
    const terminal = req.tools.filter((x) => x.terminal);
    const toolResults: ToolFeedback[] = [];
    let lastError: string | undefined;
    let totalLatency = 0;

    for (let step = 0; step < req.maxSteps; step++) {
      const offered = step === req.maxSteps - 1 && terminal.length ? terminal : req.tools;
      const payload: RemoteActPayload = {
        seat: this.ctx.seat, name: this.ctx.name, act: req.name, step,
        systemPrompt: this.ctx.systemPrompt, observation: req.observation,
        tools: offered.map((x) => ({ name: x.name, description: x.description, terminal: Boolean(x.terminal), parameters: x.params.json })),
        toolResults,
        ...(lastError ? { lastError } : {}),
      };
      const started = Date.now();
      let reply: RemoteActResponse;
      try {
        const res = await doFetch(this.o.url, {
          method: "POST",
          headers: { "Content-Type": "application/json", ...(this.o.headers ?? {}) },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(this.o.timeoutMs ?? 60_000),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
        reply = (await res.json()) as RemoteActResponse;
      } catch (e) {
        const msg = `remote error: ${(e as Error).message}`;
        trace("provider_error", { act: req.name, error: msg });
        const value = req.fallback();
        trace("fallback", { act: req.name, reason: msg, value: value as never });
        return { tool: null, value, steps: step, fallback: true, error: msg, thought: "", latencyMs: totalLatency, usage: zeroUsage() };
      }
      const latencyMs = Date.now() - started;
      totalLatency += latencyMs;
      this.stats.calls++;
      trace("llm_call", { act: req.name, step, model: this.model, latencyMs, toolCalls: reply?.tool ? [reply.tool] : [] });

      const t = offered.find((x) => x.name === reply?.tool);
      this.stats.toolCalls++;
      let ok = false;
      let value: unknown;
      let result: unknown;
      if (!t) {
        lastError = `tool '${reply?.tool ?? ""}' is not available right now. Available: ${offered.map((x) => x.name).join(", ")}`;
        result = lastError;
      } else {
        const args = reply.args && typeof reply.args === "object" && !Array.isArray(reply.args) ? reply.args : {};
        const problems = validate(args, t.params.json);
        if (problems.length) {
          lastError = problems.slice(0, 5).join("; ");
          result = lastError;
        } else {
          try {
            value = await t.handler(args);
            ok = true;
            result = t.terminal ? (value && typeof value === "object" && "ack" in value ? (value as { ack: unknown }).ack : "done") : value;
          } catch (e) {
            if (!(e instanceof ToolRejected)) throw e;
            lastError = e.message;
            result = lastError;
          }
        }
      }
      if (ok) lastError = undefined;
      toolResults.push({ tool: reply?.tool ?? "", ok, result });
      this.shown.push({ role: "tool", name: reply?.tool ?? "", content: JSON.stringify({ ok, result }) });
      trace("tool_call", { act: req.name, step, tool: reply?.tool ?? "", args: reply?.args, ok, result });
      if (ok && t!.terminal) {
        trace("act_end", { act: req.name, tool: t!.name, steps: step + 1, latencyMs: totalLatency });
        return {
          tool: t!.name, value, args: reply.args, steps: step + 1, fallback: false,
          thought: reply.thought ?? "", latencyMs: totalLatency, usage: zeroUsage(),
        };
      }
    }
    const value = req.fallback();
    trace("fallback", { act: req.name, reason: lastError ?? "step budget exhausted", value: value as never });
    return { tool: null, value, steps: req.maxSteps, fallback: true, error: lastError ?? "step budget exhausted", thought: "", latencyMs: totalLatency, usage: zeroUsage() };
  }
}

export type HumanChooser = (input: {
  seat: string; name: string; act: string; observation: string; tools: Tool[]; lastError?: string; toolResults: readonly ToolFeedback[];
}) => Promise<PolicyChoice>;

/** Interactive player driven by any async UI (CLI readline, web form, bot). */
export class HumanPlayer implements Player {
  readonly kind = "human";
  readonly model: string;
  readonly stats: PlayerStats = { ...zeroUsage(), calls: 0, toolCalls: 0 };
  private readonly choose: HumanChooser;
  private ctx!: PlayerContext;
  private readonly shown: unknown[] = [];

  constructor(choose: HumanChooser, label = "human") {
    this.choose = choose;
    this.model = label;
  }

  init(ctx: PlayerContext): void {
    this.ctx = ctx;
    this.shown.push({ role: "system", content: ctx.systemPrompt });
  }

  transcript(): readonly unknown[] {
    return this.shown;
  }

  async act(req: ActRequest): Promise<ActResult> {
    const { trace } = this.ctx;
    this.shown.push({ role: "user", content: req.observation });
    trace("act_start", { act: req.name, tools: req.tools.map((x) => x.name) });
    const toolResults: ToolFeedback[] = [];
    let lastError: string | undefined;
    const started = Date.now();
    for (let step = 0; step < Math.max(req.maxSteps, 6); step++) {
      const choice = await this.choose({ seat: this.ctx.seat, name: this.ctx.name, act: req.name, observation: req.observation, tools: req.tools, lastError, toolResults: toolResults.slice() });
      if (!choice) break;
      const t = req.tools.find((x) => x.name === choice.tool);
      this.stats.toolCalls++;
      let ok = false;
      let value: unknown;
      if (!t) lastError = `unknown tool '${choice.tool}'`;
      else {
        const problems = validate(choice.args, t.params.json);
        if (problems.length) lastError = problems.join("; ");
        else {
          try {
            value = await t.handler(choice.args);
            ok = true;
          } catch (e) {
            if (!(e instanceof ToolRejected)) throw e;
            lastError = e.message;
          }
        }
      }
      const result = ok ? (t!.terminal ? "ok" : value) : lastError;
      if (ok) lastError = undefined;
      toolResults.push({ tool: choice.tool, ok, result });
      this.shown.push({ role: "tool", name: choice.tool, content: result });
      trace("tool_call", { act: req.name, step, tool: choice.tool, args: choice.args, ok, result });
      if (ok && t!.terminal) {
        const latencyMs = Date.now() - started;
        trace("act_end", { act: req.name, tool: t!.name, steps: step + 1, latencyMs });
        return { tool: t!.name, value, args: choice.args, steps: step + 1, fallback: false, thought: "", latencyMs, usage: zeroUsage() };
      }
    }
    const value = req.fallback();
    trace("fallback", { act: req.name, reason: lastError ?? "human declined", value: value as never });
    return { tool: null, value, steps: req.maxSteps, fallback: true, error: lastError, thought: "", latencyMs: Date.now() - started, usage: zeroUsage() };
  }
}
