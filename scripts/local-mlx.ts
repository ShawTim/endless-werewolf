/** Local experiment host only. Never consult .env or use a paid provider as fallback. */
import { randomUUID } from 'node:crypto';
import {
  OpenAICompatProvider,
  validate,
  type ChatMessage,
  type Completion,
  type ToolChoice,
  type ToolSchema,
} from '@endless-werewolf/core';

export const MLX_URL = 'http://127.0.0.1:8081';
export const MLX_MODEL = 'mlx-community/Qwen3-1.7B-4bit';
export type LocalMode = 'native' | 'json' | 'auto';

export async function checkMLX() {
  const r = await fetch(`${MLX_URL}/health`, { signal: AbortSignal.timeout(3000), redirect: 'error' });
  const info = (await r.json()) as { model: string; revision: string; peakMlxBytes: number; ready: boolean };
  if (!r.ok || !info.ready || info.model !== MLX_MODEL) throw new Error('Local MLX model not ready');
  return info;
}

// Qwen sometimes writes a complete native function envelope as plain content.
// Never extract embedded snippets, execute unknown tools or guess missing values.
export function localEnvelope(text: string, tools: ToolSchema[]) {
  let v;
  try {
    v = JSON.parse(text);
  } catch {
    return null;
  }
  if (!v || typeof v.name !== 'string' || Object.keys(v).length !== 2 || !v.arguments) return null;
  const spec = tools.find((t) => t.function.name === v.name);
  if (!spec || validate(v.arguments, spec.function.parameters).length) return null;
  return { name: v.name as string, arguments: v.arguments as Record<string, unknown> };
}

export class LocalMLX extends OpenAICompatProvider {
  readonly mode: LocalMode;
  recovered = 0;
  constructor(label: string, mode: LocalMode = 'auto', signal?: AbortSignal) {
    super({
      label,
      baseUrl: `${MLX_URL}/v1`,
      model: MLX_MODEL,
      apiKey: 'local',
      toolMode: mode === 'json' ? 'json' : 'native',
      temperature: 0.35,
      maxTokens: 384,
      timeoutMs: 90000,
      maxRetries: 1,
      reasoningEffort: null,
      fetch: (input, init) =>
        fetch(input, {
          ...init,
          redirect: 'error',
          signal: signal && init?.signal ? AbortSignal.any([signal, init.signal]) : init?.signal,
        }),
    });
    this.mode = mode;
  }

  override async complete(
    messages: ChatMessage[],
    tools: ToolSchema[],
    choice: ToolChoice = 'auto',
  ): Promise<Completion> {
    const response = await super.complete(messages, tools, choice);
    if (this.mode !== 'auto' || response.toolCalls.length || !response.text) return response;
    const call = localEnvelope(response.text, tools);
    if (!call) return response;
    const raw = JSON.stringify(call.arguments);
    const id = `local_${randomUUID()}`;
    this.recovered++;
    return {
      ...response,
      message: {
        role: 'assistant',
        content: null,
        tool_calls: [{ id, type: 'function', function: { name: call.name, arguments: raw } }],
      },
      toolCalls: [{ ...call, id, raw }],
    };
  }
}
