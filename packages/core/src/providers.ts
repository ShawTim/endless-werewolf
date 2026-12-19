/**
 * LLM providers. One internal protocol: OpenAI-style chat messages in, a
 * `Completion` (assistant message + parsed tool calls + usage) out.
 *
 *  - OpenAICompatProvider  any /chat/completions endpoint, via `fetch`
 *                          (works in Node 18+ and in the browser).
 *                          toolMode "native" = function calling,
 *                          toolMode "json"   = tools described in the prompt,
 *                                              model replies {"tool","args"}.
 *  - MockProvider          deterministic schema-driven fake agent (offline).
 *  - RecordingProvider / ReplayProvider   cassette record & strict replay.
 */
import { Rng, hashHex } from "./rng.ts";
import { sampleValue, type JsonSchema } from "./schema.ts";

import type { CompactionResult } from './context.ts';

export const TERMINAL_MARK = "[ENDS TURN]";

export interface ChatToolCall { id: string; type: "function"; function: { name: string; arguments: string } }
export interface ChatMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string | null;
  tool_calls?: ChatToolCall[];
  tool_call_id?: string;
  name?: string;
  reasoning_content?: string;
}
export interface ToolSchema { type: "function"; function: { name: string; description: string; parameters: JsonSchema } }
export type ToolChoice = "auto" | "required";

export interface ToolCall { id: string; name: string; arguments: Record<string, unknown> | null; raw: string }
export interface Usage { promptTokens: number; completionTokens: number; cachedTokens: number }
export interface Completion {
  message: ChatMessage;
  toolCalls: ToolCall[];
  text: string;
  reasoning: string;
  usage: Usage;
  latencyMs: number;
  model: string;
}

/** Only deterministic test providers need a cursor. Never serialize provider configuration. */
export type ProviderCursor = { kind: 'mock'; calls: number; rng: number[] } | { kind: 'replay'; index: number; prefix: string };

export interface Provider {
  cursor?(): ProviderCursor | undefined;
  restoreCursor?(cursor: ProviderCursor): void;
  /** Optional human-facing label; never sent as the API model ID. */
  readonly displayName?: string;
  readonly label: string;
  readonly model: string;
  complete(messages: ChatMessage[], tools: ToolSchema[], toolChoice?: ToolChoice): Promise<Completion>;
  resolveCompaction?(digest: string, generate: () => Promise<CompactionResult>): Promise<CompactionResult>;
}

export class ProviderError extends Error {
  override name = "ProviderError";
}

export function isContextOverflow(e: unknown): e is ProviderError {
  return e instanceof ProviderError && /context_length_exceeded|maximum context length|context (window|length) (?:exceeded|overflow)|prompt is too long/i.test(e.message);
}

/** Not a ProviderError on purpose: a drifting replay must abort the game, never fall back. */
export class ReplayDivergence extends Error {
  override name = "ReplayDivergence";
}

export const zeroUsage = (): Usage => ({ promptTokens: 0, completionTokens: 0, cachedTokens: 0 });

/** Drift detection, not authentication. Include the legal argument space and
 * terminal tool policy, not just the names of the available actions. */
export function requestDigest(messages: ChatMessage[], tools: ToolSchema[], choice: ToolChoice = 'auto'): string {
  return 'v2:' + hashHex(JSON.stringify({ messages, tools, choice }));
}

function legacyDigest(messages: ChatMessage[], tools: ToolSchema[]): string {
  return hashHex(JSON.stringify({ m: messages, t: tools.map((x) => x.function.name) }));
}

function parseArgs(raw: unknown): Record<string, unknown> | null {
  if (raw && typeof raw === "object" && !Array.isArray(raw)) return raw as Record<string, unknown>;
  if (typeof raw !== "string" || !raw.trim()) return {};
  try {
    const v = JSON.parse(raw);
    return v && typeof v === "object" && !Array.isArray(v) ? v : null;
  } catch {
    return null;
  }
}

export function extractJsonObject(text: string): Record<string, unknown> | null {
  const cleaned = (text ?? "").trim().replace(/^```(?:json)?\s*|\s*```$/g, "");
  const attempt = (s: string) => {
    try {
      const v = JSON.parse(s);
      return v && typeof v === "object" && !Array.isArray(v) ? v : null;
    } catch {
      return null;
    }
  };
  const direct = attempt(cleaned);
  if (direct) return direct;
  const a = cleaned.indexOf("{");
  const b = cleaned.lastIndexOf("}");
  return a !== -1 && b > a ? attempt(cleaned.slice(a, b + 1)) : null;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------------------
// OpenAI-compatible
// ---------------------------------------------------------------------------

export type ReasoningEffort = "minimal" | "low" | "medium" | "high" | "none";

export interface OpenAICompatOptions {
  displayName?: string;
  baseUrl: string;
  apiKey: string;
  model: string;
  label?: string;
  toolMode?: "native" | "json";
  temperature?: number | null;
  maxTokens?: number | null;
  /** Sent as `reasoning_effort` (default "low"). Set `null` to omit; auto-omitted on HTTP 400 if unsupported. */
  reasoningEffort?: ReasoningEffort | null;
  timeoutMs?: number;
  maxRetries?: number;
  extraBody?: Record<string, unknown>;
  /** Some reasoning endpoints need reasoning_content echoed back inside a tool loop. */
  sendReasoningBack?: boolean;
  fetch?: typeof fetch;
}

export class OpenAICompatProvider implements Provider {
  get displayName() { return this.o.displayName; }
  readonly label: string;
  readonly model: string;
  readonly toolMode: "native" | "json";
  private reasoningEffort: ReasoningEffort | null;
  private readonly o: OpenAICompatOptions;

  constructor(o: OpenAICompatOptions) {
    if (!o.baseUrl || !o.apiKey || !o.model) throw new ProviderError(`provider ${o.label ?? o.model ?? "?"} needs baseUrl, apiKey and model`);
    this.o = o;
    this.label = o.label ?? o.model;
    this.model = o.model;
    this.toolMode = o.toolMode ?? "native";
    this.reasoningEffort = o.reasoningEffort === undefined ? "low" : o.reasoningEffort;
  }

  /** Exposed for tests: the raw HTTP call. */
  async post(body: Record<string, unknown>): Promise<any> {
    const url = this.o.baseUrl.replace(/\/+$/, "") + "/chat/completions";
    const doFetch = this.o.fetch ?? fetch;
    let last: Error | null = null;
    const retries = this.o.maxRetries ?? 4;
    for (let attempt = 0; attempt < retries; attempt++) {
      try {
        const res = await doFetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${this.o.apiKey}` },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(this.o.timeoutMs ?? 120_000),
        });
        if (res.ok) return await res.json();
        const detail = (await res.text()).slice(0, 500);
        last = new ProviderError(`HTTP ${res.status} from ${this.label}: ${detail}`);
        if (![408, 409, 429, 500, 502, 503, 504].includes(res.status)) throw last;
      } catch (e) {
        if (e instanceof ProviderError && !/^HTTP (408|409|429|5\d\d)/.test(e.message)) throw e;
        last = e instanceof ProviderError ? e : new ProviderError(`network error from ${this.label}: ${(e as Error).message}`);
      }
      await sleep(Math.min(30_000, 2 ** attempt * 1000 + Math.random() * 1000));
    }
    throw last ?? new ProviderError("request failed");
  }

  private clean(messages: ChatMessage[]): ChatMessage[] {
    return messages.map((m) => {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(m)) if (v !== undefined && v !== null || k === "content") out[k] = v;
      if (!this.o.sendReasoningBack) delete out.reasoning_content;
      return out as unknown as ChatMessage;
    });
  }

  private jsonModeHistory(messages: ChatMessage[], tools: ToolSchema[], choice: ToolChoice): ChatMessage[] {
    const lines = ["You act ONLY by calling tools. Available tools:"];
    for (const { function: fn } of tools) lines.push(`- ${fn.name}: ${fn.description}\n  args schema: ${JSON.stringify(fn.parameters)}`);
    lines.push('Reply with exactly ONE JSON object and nothing else: {"tool": "<tool name>", "args": {...}}');
    if (choice === "required") lines.push("You MUST call one of the tools now.");
    const out: ChatMessage[] = [];
    for (const m of this.clean(messages)) {
      if (m.role === "assistant" && m.tool_calls?.length) {
        const fn = m.tool_calls[0].function;
        out.push({ role: "assistant", content: JSON.stringify({ tool: fn.name, args: parseArgs(fn.arguments) ?? {} }) });
      } else if (m.role === "tool") {
        out.push({ role: "user", content: `TOOL RESULT (${m.name ?? "tool"}):\n${m.content}` });
      } else {
        out.push({ role: m.role, content: m.content ?? "" });
      }
    }
    out.push({ role: "system", content: lines.join("\n") });
    return out;
  }

  async complete(messages: ChatMessage[], tools: ToolSchema[], toolChoice: ToolChoice = "auto"): Promise<Completion> {
    const body: Record<string, unknown> = { model: this.model };
    if (this.o.temperature !== null) body.temperature = this.o.temperature ?? 0.9;
    if (this.o.maxTokens !== null) body.max_tokens = this.o.maxTokens ?? 4096;
    if (this.reasoningEffort !== null) body.reasoning_effort = this.reasoningEffort;
    if (this.toolMode === "native") {
      body.messages = this.clean(messages);
      if (tools.length) { body.tools = tools; body.tool_choice = toolChoice; }
    } else {
      body.messages = this.jsonModeHistory(messages, tools, toolChoice);
    }
    Object.assign(body, this.o.extraBody ?? {});

    const started = Date.now();
    let payload: any;
    try {
      payload = await this.post(body);
    } catch (e) {
      if (e instanceof ProviderError && body.reasoning_effort !== undefined && /^HTTP 400\b/.test(e.message) && /reasoning_effort/i.test(e.message)) {
        this.reasoningEffort = null;
        delete body.reasoning_effort;
        payload = await this.post(body);
      } else {
        throw e;
      }
    }
    const latencyMs = Date.now() - started;
    const msg = payload?.choices?.[0]?.message;
    if (!msg) throw new ProviderError(`unexpected response shape: ${JSON.stringify(payload).slice(0, 300)}`);

    const text: string = msg.content ?? "";
    const reasoning: string = msg.reasoning_content ?? msg.reasoning ?? "";
    let toolCalls: ToolCall[] = [];
    let message: ChatMessage;
    if (this.toolMode === "native") {
      toolCalls = (msg.tool_calls ?? []).map((tc: any, i: number) => {
        const raw = tc.function?.arguments ?? "";
        return { id: tc.id ?? `call_${i}`, name: tc.function?.name ?? "", arguments: parseArgs(raw), raw: typeof raw === "string" ? raw : JSON.stringify(raw) };
      });
      message = { role: "assistant", content: text || null, ...(msg.tool_calls?.length ? { tool_calls: msg.tool_calls } : {}) };
    } else {
      const obj = extractJsonObject(text);
      message = { role: "assistant", content: text };
      if (obj && typeof obj.tool === "string") {
        const args = obj.args && typeof obj.args === "object" && !Array.isArray(obj.args) ? (obj.args as Record<string, unknown>) : {};
        const id = `json_${hashHex(text).slice(0, 8)}`;
        const raw = JSON.stringify(args);
        toolCalls = [{ id, name: obj.tool, arguments: args, raw }];
        message = { role: "assistant", content: null, tool_calls: [{ id, type: "function", function: { name: obj.tool, arguments: raw } }] };
      }
    }
    if (reasoning) message.reasoning_content = reasoning;
    const u = payload.usage ?? {};
    return {
      message, toolCalls, text, reasoning, latencyMs, model: payload.model ?? this.model,
      usage: {
        promptTokens: u.prompt_tokens ?? 0,
        completionTokens: u.completion_tokens ?? 0,
        cachedTokens: u.prompt_cache_hit_tokens ?? u.prompt_tokens_details?.cached_tokens ?? 0,
      },
    };
  }
}

// ---------------------------------------------------------------------------
// Mock: a dull but well-formed agent
// ---------------------------------------------------------------------------

const INFO_PREFERENCE = new Set(["claims_board", "review_transcript", "notebook_write", "my_private_info"]);
const TERMINAL_PREFERENCE: Record<string, number> = { speak: 0.8, raise_hand: 0.75 };
export class MockProvider implements Provider {
  readonly label: string;
  readonly model: string;
  private readonly rng: Rng;
  private calls = 0;

  constructor(label: string, seed: number | string = 0, model = "mock") {
    this.label = label;
    this.model = model;
    this.rng = new Rng(`${seed}:${label}`);
  }

  cursor(): ProviderCursor { return { kind: 'mock', calls: this.calls, rng: this.rng.snapshot() }; }
  restoreCursor(cursor: ProviderCursor): void {
    if (cursor.kind !== 'mock' || !Number.isSafeInteger(cursor.calls) || cursor.calls < 0) throw new Error('invalid mock cursor');
    this.rng.restore(cursor.rng);
    this.calls = cursor.calls;
  }

  async complete(messages: ChatMessage[], tools: ToolSchema[], toolChoice: ToolChoice = "auto"): Promise<Completion> {
    this.calls++;
    let stepsThisAct = 0;
    for (let i = messages.length - 1; i >= 0 && messages[i].role !== "user"; i--) if (messages[i].role === "assistant") stepsThisAct++;
    const fns = tools.map((x) => x.function);
    const terminal = fns.filter((f) => f.description.startsWith(TERMINAL_MARK));
    const info = fns.filter((f) => !terminal.includes(f) && INFO_PREFERENCE.has(f.name));
    let fn: (typeof fns)[number];
    if (stepsThisAct === 0 && info.length && toolChoice !== "required" && this.rng.next() < 0.6) {
      fn = this.rng.pick(info);
    } else {
      const pool = terminal.length ? terminal : fns;
      const preferred = pool.find((f) => f.name in TERMINAL_PREFERENCE);
      if (preferred && pool.length > 1) {
        fn = this.rng.next() < TERMINAL_PREFERENCE[preferred.name] ? preferred : this.rng.pick(pool.filter((f) => f !== preferred));
      } else {
        fn = this.rng.pick(pool);
      }
    }
    const args = (sampleValue("args", fn.parameters, this.rng) ?? {}) as Record<string, unknown>;
    const id = `mock_${this.label.replace(/\W+/g, "_")}_${this.calls}`;
    const raw = JSON.stringify(args);
    const chars = messages.reduce((n, m) => n + (m.content?.length ?? 0), 0);
    return {
      message: { role: "assistant", content: null, tool_calls: [{ id, type: "function", function: { name: fn.name, arguments: raw } }] },
      toolCalls: [{ id, name: fn.name, arguments: args, raw }],
      text: "", reasoning: "", latencyMs: 0, model: this.model,
      usage: { promptTokens: Math.round(chars / 4), completionTokens: Math.round(raw.length / 4), cachedTokens: 0 },
    };
  }
}

// ---------------------------------------------------------------------------
// Record / replay
// ---------------------------------------------------------------------------

export type CassetteEntry = { agent: string; digest: string; displayName?: string } & (
  | { kind?: 'completion'; completion: Completion }
  | { kind: 'compaction'; model: string; result: CompactionResult }
  | { kind: 'overflow'; model: string; error: string }
);

export class RecordingProvider implements Provider {
  get displayName() { return this.inner.displayName; }
  cursor() { return this.inner.cursor?.(); }
  restoreCursor(cursor: ProviderCursor): void {
    if (!this.inner.restoreCursor) throw new Error('provider has no cursor');
    this.inner.restoreCursor(cursor);
  }
  readonly label: string;
  readonly model: string;
  private readonly inner: Provider;
  private readonly sink: (e: CassetteEntry) => void;

  constructor(inner: Provider, sink: (e: CassetteEntry) => void) {
    this.inner = inner;
    this.sink = sink;
    this.label = inner.label;
    this.model = inner.model;
  }

  async complete(messages: ChatMessage[], tools: ToolSchema[], toolChoice: ToolChoice = "auto"): Promise<Completion> {
    const digest = requestDigest(messages, tools, toolChoice);
    let completion: Completion;
    try {
      completion = await this.inner.complete(messages, tools, toolChoice);
    } catch (e) {
      if (isContextOverflow(e)) this.sink({ agent: this.label, digest, kind: 'overflow', error: e.message, model: this.model, displayName: this.displayName });
      throw e;
    }
    this.sink({ agent: this.label, digest, completion, ...(this.displayName && { displayName: this.displayName }) });
    return completion;
  }

  async resolveCompaction(digest: string, generate: () => Promise<CompactionResult>): Promise<CompactionResult> {
    const result = await generate();
    this.sink({ agent: this.label, digest, kind: 'compaction', model: this.model, result, displayName: this.displayName });
    return result;
  }
}

export class ReplayProvider implements Provider {
  get displayName() { return this.entries[0]?.displayName; }
  readonly label: string;
  readonly model: string;
  private readonly entries: CassetteEntry[];
  private readonly strict: boolean;
  private index = 0;

  constructor(label: string, entries: CassetteEntry[], strict = true) {
    this.label = label;
    this.strict = strict;
    this.entries = entries.filter((e) => e.agent === label);
    const first = this.entries[0];
    this.model = !first ? 'replay' : 'completion' in first ? first.completion.model : first.model;
  }

  cursor(): ProviderCursor {
    return { kind: 'replay', index: this.index, prefix: hashHex(JSON.stringify(this.entries.slice(0, this.index))) };
  }
  restoreCursor(cursor: ProviderCursor): void {
    if (cursor.kind !== 'replay' || !Number.isSafeInteger(cursor.index) || cursor.index < 0 || cursor.index > this.entries.length
      || cursor.prefix !== hashHex(JSON.stringify(this.entries.slice(0, cursor.index)))) throw new ReplayDivergence('incompatible replay cursor');
    this.index = cursor.index;
  }

  private take(digest: string): CassetteEntry {
    const entry = this.entries[this.index];
    if (!entry) throw new ReplayDivergence(`cassette exhausted for ${this.label} at call ${this.index}`);
    this.index++;
    if (this.strict && entry.digest !== digest) {
      throw new ReplayDivergence(`${this.label} call ${this.index - 1}: request differs from the recording`);
    }
    return entry;
  }

  async resolveCompaction(digest: string): Promise<CompactionResult> {
    const entry = this.take(digest);
    if (entry.kind !== 'compaction') throw new ReplayDivergence(`${this.label}: expected compaction`);
    return structuredClone(entry.result);
  }

  async complete(messages: ChatMessage[], tools: ToolSchema[], toolChoice: ToolChoice = 'auto'): Promise<Completion> {
    const legacy = this.entries[this.index]?.digest.match(/^[a-f0-9]{14}$/);
    const entry = this.take(legacy ? legacyDigest(messages, tools) : requestDigest(messages, tools, toolChoice));
    if (entry.kind === 'overflow') throw new ProviderError(entry.error);
    if (entry.kind === 'compaction') throw new ReplayDivergence(`${this.label}: expected completion`);
    return structuredClone(entry.completion);
  }
}

// ---------------------------------------------------------------------------
// Profiles (dynamic from env + optional providers.json overrides)
// ---------------------------------------------------------------------------

export interface ProviderProfile {
  displayName?: string;
  type?: "openai" | "mock";
  baseUrl?: string; baseUrlEnv?: string;
  apiKey?: string; apiKeyEnv?: string;
  model?: string; modelEnv?: string;
  toolMode?: "native" | "json";
  temperature?: number | null;
  maxTokens?: number | null;
  reasoningEffort?: ReasoningEffort | null;
  timeoutMs?: number;
  extraBody?: Record<string, unknown>;
  sendReasoningBack?: boolean;
}

const normProfile = (s: string) => s.trim().toLowerCase().replace(/-/g, "_");

/**
 * Discover OpenAI-compatible profiles from environment variables matching
 * `<NAME>_BASE_URL` + `<NAME>_API_KEY` (with optional `<NAME>_MODEL`,
 * `<NAME>_TOOL_MODE`, `<NAME>_TEMPERATURE`, `<NAME>_MAX_TOKENS`).
 * Zero hardcoding: any provider name works just by setting env vars.
 */
export function discoverEnvProfiles(env: Record<string, string | undefined>): Record<string, ProviderProfile> {
  const out: Record<string, ProviderProfile> = {};
  for (const [key, val] of Object.entries(env)) {
    const m = /^([A-Z0-9_]+)_BASE_URL$/.exec(key);
    if (!m || !val?.trim()) continue;
    const prefix = m[1];
    if (!env[`${prefix}_API_KEY`]?.trim()) continue;
    const name = normProfile(prefix);
    const mode = env[`${prefix}_TOOL_MODE`]?.trim().toLowerCase();
    const temp = env[`${prefix}_TEMPERATURE`];
    const maxTok = env[`${prefix}_MAX_TOKENS`];
    const effortRaw = (env[`${prefix}_REASONING_EFFORT`]?.trim() || env.LLM_REASONING_EFFORT?.trim())?.toLowerCase();
    const effort: ReasoningEffort | null | undefined =
      effortRaw === "off" ? null
        : effortRaw && ["minimal", "low", "medium", "high", "none"].includes(effortRaw) ? (effortRaw as ReasoningEffort)
        : undefined;
    out[name] = {
      type: "openai",
      baseUrlEnv: `${prefix}_BASE_URL`,
      apiKeyEnv: `${prefix}_API_KEY`,
      modelEnv: `${prefix}_MODEL`,
      ...(env[`${prefix}_DISPLAY_NAME`]?.trim() ? { displayName: env[`${prefix}_DISPLAY_NAME`]!.trim() } : {}),
      ...(mode === "json" || mode === "native" ? { toolMode: mode } : {}),
      ...(temp ? { temperature: Number(temp) } : {}),
      ...(maxTok ? { maxTokens: Number(maxTok) } : {}),
      ...(effort !== undefined ? { reasoningEffort: effort } : {}),
    };
  }
  return out;
}

/**
 * Build a Provider from a profile name or `profile:model` spec.
 * Checks built-in `mock`, explicit `profiles`, and env-discovered profiles.
 */
export function buildProvider(spec: string, profiles: Record<string, ProviderProfile>, label: string,
  env: Record<string, string | undefined> = {}, seed: number | string = 0): Provider {
  const colon = spec.indexOf(":");
  const rawName = colon === -1 ? spec : spec.slice(0, colon);
  const modelOverride = colon === -1 ? "" : spec.slice(colon + 1).trim();
  const key = normProfile(rawName);

  if (key === "mock") return new MockProvider(label, seed, modelOverride || "mock");

  const discovered = discoverEnvProfiles(env);
  const explicitByKey: Record<string, ProviderProfile> = {};
  for (const [k, v] of Object.entries(profiles)) explicitByKey[normProfile(k)] = v;

  const p = discovered[key] || explicitByKey[key] ? { ...explicitByKey[key], ...discovered[key] } : undefined;
  if (!p) {
    const known = [...new Set(["mock", ...Object.keys(discovered), ...Object.keys(explicitByKey)])].sort();
    throw new ProviderError(`unknown provider "${rawName}"; known: ${known.join(", ")} (or set <NAME>_BASE_URL + <NAME>_API_KEY in .env)`);
  }
  if (p.type === "mock") return new MockProvider(label, seed, modelOverride || p.model || `mock-${rawName}`);

  const pick = (field: "baseUrl" | "apiKey" | "model") => {
    const envName = p[`${field}Env` as const];
    return (envName ? env[envName]?.trim() : undefined) || p[field] || "";
  };
  return new OpenAICompatProvider({
    baseUrl: pick("baseUrl"), apiKey: pick("apiKey"), model: modelOverride || pick("model"), label,
    // An explicit override selecting a different model must not inherit the default model's badge.
    displayName: !modelOverride || modelOverride === pick("model") ? p.displayName : undefined,
    toolMode: p.toolMode, temperature: p.temperature, maxTokens: p.maxTokens, reasoningEffort: p.reasoningEffort,
    timeoutMs: p.timeoutMs, extraBody: p.extraBody, sendReasoningBack: p.sendReasoningBack,
  });
}

/**
 * Expand a `--seats` string like `"a,b"` or `"openai:gpt-4o*3,openai:gpt-4o-mini*3"`
 * to `count` seat specs (cycling if fewer entries than seats).
 */
export function parseSeatSpecs(spec: string, count: number): string[] {
  const expanded: string[] = [];
  for (const raw of spec.split(",").map((s) => s.trim()).filter(Boolean)) {
    const m = /^(.+?)(?:\s*[x*]\s*(\d+))$/i.exec(raw);
    const entry = m ? m[1].trim() : raw;
    const n = m ? Math.max(1, Number(m[2])) : 1;
    for (let i = 0; i < n; i++) expanded.push(entry);
  }
  if (!expanded.length) throw new ProviderError("empty --seats specification");
  return Array.from({ length: count }, (_, i) => expanded[i % expanded.length]);
}
