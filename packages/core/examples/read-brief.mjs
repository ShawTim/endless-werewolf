// A standalone ESM consumer: no Table, game plugin, UI, dotenv loader or TS runtime.
import { randomUUID } from 'node:crypto';
import { LLMPlayer, OpenAICompatProvider, SeatWorkspace, ToolRejected, t, tool } from '@endless-werewolf/core';

const model = new OpenAICompatProvider({
  baseUrl: process.env.LLM_BASE_URL, apiKey: process.env.LLM_API_KEY, model: process.env.LLM_MODEL,
});
const ref = randomUUID();
const workspace = new SeatWorkspace();
workspace.mount('brief.txt', `Release reference: ${ref}`);
const agent = new LLMPlayer(model, { maxTotalCalls: 4 });
agent.init({ seat: 'reviewer', name: 'Reviewer', systemPrompt: 'Read the brief before signing off. Use the available tools.',
  recentNotes: n => workspace.recentNotes(n),
  trace: (kind, data) => { if (kind === 'tool_call') console.log(`${data.tool}: ${data.ok ? 'ok' : 'rejected'}`); },
});
const result = await agent.act({ name: 'sign-off', observation: 'Read brief.txt, then submit its exact release reference.',
  tools: [...workspace.tools({ notebook: false }), tool({
    name: 'submit', description: 'Sign off with the reference from the brief.', terminal: true,
    params: t.object({ reference: t.str() }),
    handler: ({ reference }) => {
      if (reference !== ref) throw new ToolRejected('Reference does not match the brief.');
      return reference;
    },
  })], maxSteps: 4, fallback: () => null,
});
if (result.fallback || result.value !== ref) throw new Error(`Sign-off failed: ${result.error ?? 'incorrect reference'}`);
console.log(`Sign-off verified (${agent.stats.calls} model calls).`);
