# @endless-werewolf/core

A zero-runtime-dependency AI agent harness. Use `LLMPlayer` directly to run a tool loop, or add `Table` for multiple participants, private observations and event-driven discussion. The compiled package targets Node 18+ and browsers; filesystem helpers are isolated under `@endless-werewolf/core/node`. No game or viewer is required.

## Install from npm

Once the first public release is published, install the library in your own project. No clone, workspace CLI or TypeScript build is needed:

```bash
npm install @endless-werewolf/core
```

## Run the included example

```bash
cp node_modules/@endless-werewolf/core/examples/read-brief.mjs ./review.mjs
# Export LLM_BASE_URL, LLM_API_KEY and LLM_MODEL for your OpenAI-compatible endpoint.
node review.mjs
```

The example mounts one private document, grants `read_file` and an application-defined `submit` tool, and verifies a reference present only in the document. Tool handlers run in the host application; the model does not get host filesystem access. `LLMPlayer` messages and `SeatWorkspace` notes are in memory: provider cassettes replay calls but do not resume a crashed session.

## Highlights

- **Table primitives:** `tell` (private), `broadcast` (moderator), `say` (untrusted quoted player speech), `record` (spectators), `ask`, `askAll` (simultaneous secret acts), `floor` (floor bidding), and `runLive` (real-time event-driven debate on a virtual clock).
- **Agent loop with guardrails:** typed tool schemas (`t.object`, `t.oneOf`, …), schema-validated arguments, rejected calls fed back for self-correction (`ToolRejected`), terminal-only tools on the final step, context compaction, and marked fallbacks.
- **Isolation regression tests:** visibility-scoped `EventLog` + generic canary leak test `findLeaks(game, seats)`.
- **Personas as a harness feature:** give a seat `persona` and `runGame` appends it to that seat's system prompt (before the table protocol), so every game gets characters without writing prompt code. Personas shape voice and temperament, never hidden information; they stay with the seat when tournaments rotate models.
- **Deterministic replay:** `RecordingProvider` + strict `ReplayProvider` (`ReplayDivergence` aborts on drift).
- **Evaluation:** `wilsonInterval`, `brierScore` (with 5-bin calibration), `reliabilityBySeat`, `evaluateRecords`.

See the repository root README for full documentation, Werewolf and Liar's Dice examples, and the Three.js 3D trace visualizer.
