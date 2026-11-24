# Agent Table — Multi-Agent Game Harness & 3D Trace Visualizer

**Zero-dependency TypeScript runtime and evaluation harness for LLM agents playing hidden-information games — paired with an interactive Three.js 3D replay debugger.**

**Live 3D Showcase:** https://shawt.im/endless-werewolf/

> Two layers, one system: **`@agent-table/core`** enforces information isolation, capability-scoped tools, live event-driven debate, and byte-exact cassette replay; **Endless Werewolf 3D** visualizes multi-agent deception, claims, suspicions, and voting around a procedural Three.js council table.

---

## Architecture

```mermaid
flowchart LR
  subgraph Core["@agent-table/core (zero runtime deps · Node & browser)"]
    Table["Table primitives<br/>tell · broadcast · say<br/>ask · askAll · floor · runLive"]
    Agent["LLMPlayer & ScriptedPlayer<br/>persistent session · notebook<br/>schema-validated self-repair"]
    Log["Visibility-scoped EventLog<br/>public · gm · [seat]"]
    Prov["Providers<br/>OpenAI-compat (native/json)<br/>mock · record · replay"]
  end
  Games["Game plugins<br/>Werewolf · Liar's Dice"] --> Table
  Table <--> Agent --> Prov
  Table --> Log
  Log --> Eval["Evaluation suite<br/>Wilson 95% CI · Brier calibration<br/>guardrail recovery · ablations"]
  Log --> UI["Three.js 3D Trace Visualizer<br/>character rigs · camera director<br/>claims & suspicion graph"]
```

## Engineering Invariants

What separates an agent harness from a prompt wrapper:

| Invariant | How it works | Verification |
|---|---|---|
| **Capability-scoped tools** | Tools are granted *per act*. A Villager never sees `seer_inspect_player`; on the final step of an act budget, only turn-ending tools are offered. | `games/werewolf/test/werewolf.test.ts` |
| **Schema-validated self-repair** | Tool arguments are validated against typed JSON schemas (`t.object`, `t.oneOf`, …). Rejected calls (bad targets, non-English speech, near-duplicate speech) are fed back so the model self-corrects; exhausted budgets fall back explicitly. | `packages/core/test/core.test.ts` |
| **Live, event-driven debate** | `runLive` replaces turn-taking with a discrete-event simulation on a virtual clock driven by measured model latency. Agents wake, inspect deltas, and decide whether to `speak` or `listen` (`any_speech`, `addressed`, or `seconds`). Overlapping replies queue for airtime and record missed speeches (`stale`). | `packages/core/src/live.ts` |
| **Provable information isolation** | Every event carries `visibility: "public" \| "gm" \| SeatId[]`. `findLeaks(game, seats)` injects a unique canary per seat and asserts no other agent's transcript ever contains it — works for *any* game. | `packages/core/src/testing.ts` |
| **Untrusted table talk** | Player speech goes through `table.say` and is delivered to peers as single-line `«…»` quotes, separate from `[moderator]` lines, backed by a standing table protocol. | `injectorPolicy` regression tests |
| **Byte-exact replay** | `--record` writes `cassette.jsonl` (request digests + completions + latencies); `--replay` re-runs offline identically and aborts (`ReplayDivergence`) on drift. | `packages/core/src/providers.ts` |
| **Rigorous evaluation** | Per-model win rates with 95% Wilson CIs, suspicion **Brier score** + 5-bin calibration curves, village vote accuracy, wolf bluff survival, guardrail self-correction rate, and paired `--ablation` runs (`notebook`, `claims`, `debate`). | `packages/core/src/eval.ts`, `games/werewolf/src/eval.ts` |

---

## Quickstart (10 seconds, no API key needed)

Requires **Node 22.6+** (for direct `.ts` execution in dev; the compiled `@agent-table/core` package targets Node 18+ and browsers).

```bash
npm install
npm run check                                                # build @agent-table/core + typecheck + 52 offline tests
npm run agent-table -- run werewolf --mock --seed 7          # live-streaming mock Werewolf game in terminal
npm run agent-table -- tournament liars-dice --seats heuristic,random --games 8
npm run eval:werewolf -- --run --ablation notebook --games 6 --mock --out /tmp/ablation
```

### Running with real LLMs (OpenAI-compatible)

Copy `.env.example` to `.env` (gitignored) and define **any** OpenAI-compatible provider as `<NAME>_BASE_URL`, `<NAME>_API_KEY`, and `<NAME>_MODEL` (plus optional `<NAME>_TOOL_MODE=json` and `<NAME>_REASONING_EFFORT=low|medium|high|off`, defaulting to `"low"`). Providers are discovered automatically — nothing is hardcoded:

```bash
# Verify connectivity, native function calling, nullable schemas & latency for all .env providers
npm run agent-table -- probe

# Live-streaming real game (auto-alternates .env providers, or pass --seats profile:model,...)
npm run agent-table -- run werewolf --record --out /tmp/ww-run
npm run agent-table -- run liars-dice --record --out /tmp/dice-run

# Terminal Seat Inspector: compare God view vs what Seat 2 actually saw (proves isolation)
npm run agent-table -- inspect /tmp/ww-run/events.jsonl --seat 2

# Rotated-seat tournament + Markdown/JSON eval report (Werewolf or Liar's Dice)
npm run agent-table -- tournament liars-dice --games 12 --out /tmp/dice-tourney
npm run eval:werewolf -- --run --games 30 --record --out data/tournaments/run-1

# Paired notebook ablation on the exact same seeds
npm run eval:werewolf -- --run --ablation notebook --games 18 --record --out data/tournaments/ablation-notebook

# Replay any recorded game offline, byte-for-byte
npm run agent-table -- run werewolf --replay /tmp/ww-run/cassette.jsonl
```

---

## Writing a New Game

Games only implement rules (`setup`, `systemPrompt`, `play`) against `Table`. **`games/liars-dice`** (~130 lines) proves the abstraction without modifying `@agent-table/core`: it passes the same generic `findLeaks` test, enforces raise validation via `ToolRejected`, and ships a probability-aware `heuristicPolicy` that beats `randomPolicy` 200/200.

---

## Flagship Demo: Endless Werewolf 3D

`docs/` is a static Three.js 3D replay debugger hosted on GitHub Pages (https://shawt.im/endless-werewolf/):

- **Procedural 3D scene:** candlelit council table, 6 rigged characters with idle breathing, gaze tracking toward the active speaker, pointing/accusation reactions, procedural night-sky shader with stars and moon, village cottages with lit windows, ground mist, and a cinematic camera director that yields immediately on manual drag/wheel.
- **Multi-agent observability:** per-seat model badges, private-knowledge vs. public-claim comparison (truthful vs. bluff), live SVG claim/accusation/suspicion graph, full-trace guided story replay, vote arrows, and bilingual EN / 正體中文書面語 tracks.

### Frontend build step

`docs/index.html` loads minified `docs/app.min.js` and `docs/styles.min.css`; `docs/app.js` and `docs/styles.css` are the readable sources. After editing either, rebuild and verify:

```bash
bash scripts/build_assets.sh
bash scripts/prepublish_check.sh
```

---

## Repository Layout

```
packages/core/                 @agent-table/core (compiles to dist/*.js + *.d.ts, zero runtime deps)
  src/schema.ts                  typed tool-arg builders (t.object, t.oneOf …) + validator + sampler
  src/providers.ts               OpenAI-compatible (native/json tools), mock, record, replay
  src/agent.ts                   Tool, Player interface, LLMPlayer (agent loop, AgentHooks, token/call budgets)
  src/players.ts                 ScriptedPlayer (random, injector), RemotePlayer (HTTP BYOA), HumanPlayer
  src/events.ts                  visibility-scoped EventLog, live subscriptions, formatEvent
  src/table.ts                   tell / broadcast / say / record / ask / askAll / floor
  src/live.ts                    real-time event-driven debate on a virtual clock (FIFO floor queue)
  src/game.ts                    Game interface + runGame
  src/testing.ts                 findLeaks (generic canary leak test)
  src/eval.ts                    Wilson CI, Brier score + calibration, guardrail reliability
  src/tournament.ts              game-agnostic rotated-seat tournament & paired ablation runner
  src/node/                      .env + cassette file helpers (Node-only subpath)
scripts/agent-table.ts         unified CLI (probe, run, tournament, inspect)
games/werewolf/                One Night Ultimate Werewolf (rules, live/floor debate, legacy export, eval CLI)
games/liars-dice/              Second game (~130 LOC) + probability-aware heuristic baseline
config/providers.json          Optional provider overrides (env vars work without touching this)
data/                          Players, roles, rosters, archived games
docs/                          Three.js 3D replay site (GitHub Pages)
```

### Structured debate & archive format

Each game directory under `data/games/game_XXXXXX/` contains `manifest.json`, `night_result.json`, `day_result.json`, `vote_result.json`, `resolve_result.json`, `postgame_result.json`, `chat_history.md`, `events.jsonl` (new games), and `*_zh.json` translations.

Optional structured fields recorded on `day_trace` speeches (and `suspicions` on `pass` / `vote_trace`):

| Field | Type | Meaning |
| --- | --- | --- |
| `reply_to` | player name \| `null` | whose earlier speech this answers |
| `stance` | `accuse` \| `defend` \| `question` \| `support` \| `null` | attitude toward `target` |
| `claimed_role` | role from `roles_pool.json` \| `null` | starting role publicly claimed this speech |
| `suspicions` | `{player name: int 0-100}` \| `null` | private P(werewolf team) for every other player |
| `live` | `{at_ms, think_ms, stale}` | live-debate airtime, latency, and missed speeches |

Text markup uses `<Role>` and `[Player]` tags applied deterministically by `tag_phase.py` so highlighting and EN → 正體中文書面語 translation (`translate_zh_phase.py`, over HTTP) stay consistent.

---

## Legacy v1/v2 Pipeline

Archived games `game_000001`–`game_000009` were generated by the original root Python/OpenClaw scripts (`gm_night.py`, `day_phase.py`, `bridge_agent.py`, `postgame_phase.py`, `run_full_game.py`). They remain in the repo for archive compatibility and bilingual post-processing (`tag_phase.py`, `translate_zh_phase.py`, `scripts/audit_all_games.py`); all new games and evaluations use Agent Table.

---

## 中文簡介

**Agent Table** 是一個零執行期依賴的 TypeScript 多 Agent 遊戲框架與評估系統，配合 Three.js 3D 重播檢視器（[線上展示](https://shawt.im/endless-werewolf/)）：

- **真正嘅 Agent 循環**：持續 session、私人筆記簿、按行動授權 tool、schema 驗證退回自我修正、步數預算與明確 fallback。
- **即時事件驅動辯論**：不輪流派 turn，各 agent 自主醒來決定發言或靜待（等人開口／被點名／等 N 秒），虛擬時鐘確保既即時又可逐 byte 重播。
- **可證明嘅安全與隔離**：每個 event 標明可見權限，通用 `findLeaks` canary 測試與防 prompt injection 對話隔離適用於任何遊戲。
- **嚴謹評估**：Wilson 95% 信賴區間、猜疑機率 Brier 校準度、投票準確率、自我修正率，以及同 seed 配對 ablation（筆記簿／聲稱表／辯論模式）。

## License

[MIT](LICENSE)
