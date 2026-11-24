# @agent-table/core

Zero-dependency TypeScript runtime and evaluation harness for LLM agents playing multiplayer hidden-information games. Works in Node 18+ and browsers (`fetch` only; Node filesystem helpers live at `@agent-table/core/node`).

## Highlights

- **Table primitives:** `tell` (private), `broadcast` (moderator), `say` (untrusted quoted player speech), `record` (spectators), `ask`, `askAll` (simultaneous secret acts), `floor` (floor bidding), and `runLive` (real-time event-driven debate on a virtual clock).
- **Agent loop with guardrails:** typed tool schemas (`t.object`, `t.oneOf`, …), schema-validated arguments, rejected calls fed back for self-correction (`ToolRejected`), terminal-only tools on the final step, context compaction, and marked fallbacks.
- **Provable isolation:** visibility-scoped `EventLog` + generic canary leak test `findLeaks(game, seats)`.
- **Deterministic replay:** `RecordingProvider` + strict `ReplayProvider` (`ReplayDivergence` aborts on drift).
- **Evaluation:** `wilsonInterval`, `brierScore` (with 5-bin calibration), `reliabilityBySeat`, `evaluateRecords`.

See the repository root README for full documentation, Werewolf and Liar's Dice examples, and the Three.js 3D trace visualizer.
