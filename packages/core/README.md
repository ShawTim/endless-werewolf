# @endless-werewolf/core

An open-source TypeScript multi-agent harness for [LLM behavior experiments](https://shawt.im/endless-werewolf/en/llm-evaluation/) and [automated board game playtesting](https://shawt.im/endless-werewolf/en/playtesting/), with zero runtime dependencies. Use `LLMPlayer` directly to run a tool loop, or add `Table` for multiple participants, private observations and event-driven discussion. The compiled package targets Node 18+ and browsers; filesystem helpers are isolated under `@endless-werewolf/core/node`. No game or viewer is required.

## Install the preview

**v0.1.0 · Public Preview.** Install from [npm](https://www.npmjs.com/package/@endless-werewolf/core) or use the [GitHub release tarball](https://github.com/ShawTim/endless-werewolf/releases/tag/v0.1.0). The example below uses scripted players. Live LLM games require a model endpoint and API key.

```sh
npm install @endless-werewolf/core
node node_modules/@endless-werewolf/core/examples/starter-board.mjs
```

The example runs a simultaneous choice, replays the result and forks an alternative. Import from `@endless-werewolf/core` in ESM. Use TypeScript 5.4+ for the included declaration files. The 0.x API and serialized formats may change. [Security and privacy guidance](https://github.com/ShawTim/endless-werewolf/blob/v0.1.0/SECURITY.md).

## Run a tool loop with a model

```bash
cp node_modules/@endless-werewolf/core/examples/read-brief.mjs ./review.mjs
# Export LLM_BASE_URL, LLM_API_KEY and LLM_MODEL for your OpenAI-compatible endpoint.
node review.mjs
```

The example mounts one private document, grants `read_file` and an application-defined `submit` tool, and verifies a reference present only in the document. Tool handlers run in the host application; the model does not get host filesystem access. By default sessions live in memory. Use a checkpoint to resume an idle agent, or a provider cassette to reproduce model calls from the beginning.

## Board games

Run `node node_modules/@endless-werewolf/core/examples/starter-board.mjs` for a complete offline plugin you can copy. Use `Game<Result>` directly for open-ended play, or implement `BoardGame<State, Action, View, Result>` for sequential or simultaneous decisions. `new BoardAdapter(rules)` implements `Game<Result>` for existing players, `runGame()` and tournaments.

1. `setup(seats, rng)` returns `{ state, events? }`. Seats contain only public IDs and names. The ID `gm` is reserved. Use plain JSON data and return a new state rather than mutating the frozen snapshot. Do not close over hidden global state or use `Math.random()`.
2. `outcome(state)` returns `null` while the game continues. `decision(state)` specifies `{ name, seats, maxSteps? }`. Order defines resolution and fallback RNG order, not who responded fastest. Use one seat for a sequential turn. Active seats must have legal actions. The adapter stops runaway games after 1,000 decisions by default; override via its second argument.
3. `observe(state, seat)` projects only that seat's information. `prompt`, `legalActions` and `reject` receive that projection rather than the board. An action is `{ name, args }`; each legal action declares a matching `name`, `params` schema, `description` and optional acknowledgment. Return an error string from `reject` for additional game-specific restrictions, e.g. a non-raising bid. Only grantable actions should appear in the schemas. Keep the public `systemPrompt` independent of the hidden state.
4. `apply(state, moves, rng)` receives all validated moves together. `null` submissions are replaced by `fallback(view, seat, rng)` and validated like other moves. State, RNG and effects are staged until all named `invariants` and the next decision pass. Effects: `phase`, `public`, `speech` (untrusted player text), `private` (optional `pin`) and `record` (GM only). Rules and event listeners are trusted host code. A rejection does not undo model calls, usage charges, agent-local memory or other external side effects.

```ts
import { BoardAdapter, BoardSession, replayBoard, runGame, verifyGame } from '@endless-werewolf/core';

// rules is a BoardGame; seats is an array of SeatSpec.
const report = verifyGame(rules, { seeds: 100, seats: 2, maxTurns: 200 });
const { record } = await runGame(new BoardAdapter(rules), seats, { seed: 37 });
const atStart = replayBoard(rules, record, 0);
const fork = new BoardSession(rules, seats, atStart.checkpoint());
const choices = fork.decision!.seats.map(seat => ({ seat, action: null }));
fork.advance(choices); // try the fallback strategy instead of the original moves
```

`BoardSession` is **host-only**. Use `session.view(id)` for the seat projection, never pass the board, checkpoint, GM move log or raw record to a player. `checkpoint()` includes the state, roster, RNG cursor, turn count and rule version; bump `rules.version` when rules or configuration change. `replayBoard(rules, record, n)` replays the first `n` committed turns from a trusted GM record without model calls. Omitting `n` also checks the final outcome. These are rules-only snapshots, not live agent or scheduler snapshots.

`verifyGame` uses seeded random schema samples and checks fallback legality, invariants, terminal bounds and determinism under reversed submission order. It throws on the first failure with seed and turn. An optional `varyHidden(stateCopy, seat)` returns an alternate valid state that changes only other seats' secrets: the decision, active seat's observation, prompt and legal actions must match. `isolationChecks: 0` means no differential probe ran. These are sampled checks, not a proof; also test public effects, scoring and `findLeaks()` separately.

### Communication and observation

- Use one player instance per seat. `table.askAll` takes every inbox before dispatch. Ordinary tool handlers can still have side effects; use `BoardAdapter` for atomic game-state resolution.
- `table.createChannel({ name, members, phases, maxMessagesPerSeat, maxChars })` returns a host handle with `send(from, text)` and `close()`. Bind the sender in the granted tool, not in player-supplied arguments. Membership is fixed; only peers receive the quoted text. Closing a channel stops new messages, not access to already delivered ones.
- `runLive(table, { ...options, fixedThinkMs: 2000 })` fixes the virtual delay while preserving measured model latency.
- `spectatorEvent(event)` projects public phase, speech, announcement and outcome text or returns `null`. It drops raw metadata, tool traces, private messages and GM decisions. Do not put secrets into public text. Render text as text, not HTML.

## Context management

Pass `compaction` to `LLMPlayer` to budget **every model request**. Omitting it preserves the legacy `maxContextChars` window (60,000 characters, checked between acts) and the old prompt format. Do not combine these options.

```ts
import { LLMPlayer, SeatWorkspace, type Provider } from '@endless-werewolf/core';

function createAgent(provider: Provider) {
  const workspace = new SeatWorkspace();
  const player = new LLMPlayer(provider, {
    compaction: {
      strategy: 'hybrid', maxTokens: 16000, triggerRatio: 0.75,
      targetRatio: 0.4, preserveRecentTurns: 3,
    },
  });
  // runGame() already initializes each player with its seat's workspace.
  player.init({ seat: 'A', name: 'Ada', systemPrompt: 'Review the brief.',
    workspace, trace(kind, data) { if (kind === 'context_compacted') console.log(data); } });
  return { player, workspace };
}
```

`maxTokens` is the **input allowance**, not a model identifier or a spending cap. Reserve completion space yourself. The default `estimateTokens` estimates serialized messages and tools, not provider-specific templates. Supply `estimateTokens(messages, tools)` for an exact tokenizer. `maxTotalTokens` and `maxTotalCalls` are separate game-wide budgets. Final inputs including `beforeModel` changes are checked against the hard input limit.

At the trigger, the manager prunes large stale tool results, then drops complete old turns towards the target. Recent turns are preferred, not guaranteed. The system message, pinned facts, current observation and active tool protocol are protected. Impossible requests use the marked fallback rather than silently cutting protected input. A recognized context overflow from the provider permits one tighter retry without re-executing tools. The original transcript is retained separately; this limits model context, not process memory.

- **`'sliding'`**: retain the suffix and pinned facts without adding a summary.
- **`'hybrid'`** (default when opting in): fit recent private notes and seat-local observations into the remaining space, without an extra model call.
- **`summaryStrategy(textProvider)`**: use a separate text-capable provider to summarize the dropped prefix. Use an unwrapped provider; the main `RecordingProvider` captures summary results and usage. Summarization costs count towards agent budgets. A `ProviderError` uses the local hybrid fallback.
- **Custom `CompactionStrategy`**: supply a stable versioned `id` and `compact({ seat, removed, previousSummary, notes, memory, targetTokens })` returning `{ summary, usage?, latencyMs? }`. Use one instance per seat for stateful code. Never capture global table state. Summary text is optional data, not a source of truth; oversized lines may be omitted.

`Table.tellPinned(seat, key, text)` delivers a fact and pins its latest value. `workspace.remember({ kind, text, key?, pinned? })` stores host-defined records. The table indexes rendered inbox text and the seat's own aired speech, not raw event payloads, drafts or other players' private records. Use `workspace.recall(query, limit, kind?)` or explicitly grant `workspace.tools({ notebook: true, memory: true })` to offer `memory_recall`. No retrieval tool is granted implicitly.

`context_compacted` events are seat-private. `reliabilityBySeat()` and `evaluateRecords()` report `compactions`, `estimatedTokensRemoved` (sum of local request-size differences, **not** billed savings), and `summaryTokens`. With compaction enabled, cassettes can also contain `kind: 'compaction'` and `kind: 'overflow'` frames. Consumers reading completions directly should narrow with `'completion' in entry`. Replay with the same options; strict replay checks the strategy ID and summary input digest and never regenerates recorded summaries.

## Private checkpoint and resume

```ts
import { saveSession, loadSession } from '@endless-werewolf/core/node';

// After awaiting an act, with no queued acts:
const id = 'review-42';
saveSession('memory/review-42.json', player.checkpoint(id));
// Later, using createAgent above with the same identity and configuration:
const resumed = createAgent(provider);
resumed.player.restore(id, loadSession('memory/review-42.json'));
// Recreate tool handlers against resumed.workspace before the next act.
```

A checkpoint stores working context, full transcript, summary, counters, workspace files, memories, and notes. Mock RNG and strict replay cursors are included. Browser callers can store the JSON-compatible checkpoint themselves. Restore only **trusted private files** into a freshly initialized agent with the matching session ID, seat, name, system prompt, strategy and provider label/model. The Node helper replaces the file via a sibling temporary file with mode `0600`; it does not encrypt it. Keep snapshots and cassettes outside published archives. Providers, credentials, hooks, custom strategy state, and tool handlers are not serialized. Use the same budget configuration on resume. A seat checkpoint does **not** restore a running `Game.play()` stack, game state, table RNG, inbox cursors or the live discussion scheduler.

## Highlights

- **Table primitives:** `tell` (private), `broadcast` (moderator), `say` (untrusted quoted player speech), `record` (spectators), `ask`, `askAll` (simultaneous secret acts), `floor` (floor bidding), and `runLive` (real-time event-driven debate on a virtual clock).
- **Agent loop with guardrails:** typed tool schemas (`t.object`, `t.oneOf`, …), schema-validated arguments, rejected calls fed back for self-correction (`ToolRejected`), terminal-only tools on the final step, context compaction, and marked fallbacks.
- **Isolation regression tests:** visibility-scoped `EventLog` + generic canary leak test `findLeaks(game, seats)`.
- **Personas as a harness feature:** give a seat `persona` and `runGame` appends it to that seat's system prompt (before the table protocol), so every game gets characters without writing prompt code. Personas shape voice and temperament, never hidden information; they stay with the seat when tournaments rotate models.
- **Provider replay:** use a unique provider label per seat. Strict `ReplayProvider` checks serialized messages, tool schemas and tool choice for new `v2:` requests; legacy frames check only messages and ordered tool names. Digests detect drift, not tampering. Replay does not freeze the environment, reproduce arbitrary network failures, or suppress external tool effects.
- **Evaluation:** `wilsonInterval`, `brierScore` (with 5-bin calibration), `reliabilityBySeat`, `evaluateRecords`.

See the repository root README for full documentation, Werewolf and Liar's Dice examples, and the Three.js 3D trace visualizer.
