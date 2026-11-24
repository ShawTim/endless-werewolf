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

export interface PolicyInput {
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
    let lastError: string | undefined;
    for (let step = 0; step < req.maxSteps; step++) {
      const choice = this.policy({ seat: this.ctx.seat, name: this.ctx.name, observation: req.observation, tools: req.tools, rng: this.rng, lastError });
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
      this.shown.push({ role: "tool", name: choice.tool, content: ok ? "ok" : lastError });
      trace("tool_call", { act: req.name, step, tool: choice.tool, args: choice.args, ok, result: ok ? "ok" : lastError });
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
