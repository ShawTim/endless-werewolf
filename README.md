# Endless Werewolf

**Test AI with board games. Test board games with AI.**

Endless Werewolf is an open-source TypeScript harness for studying LLM behavior and playtesting hidden-information board games. Give each agent a private view, let players decide when to speak, and replay decisions to see what changed.

**v0.1.0 · Public Preview** · [Release notes](./CHANGELOG.md) · [Core API](./packages/core/README.md) · [Security & privacy](./SECURITY.md) · [繁體中文](#繁體中文簡介)

[Website](https://shawt.im/endless-werewolf/en/) · [AI Board Game Observatory](https://shawt.im/endless-werewolf/observatory.html?lang=en) · [Engineering notes](#engineering-notes) · [npm](https://www.npmjs.com/package/@endless-werewolf/core)

## Two ways to use the harness

- **[Study LLM behavior](https://shawt.im/endless-werewolf/en/llm-evaluation/).** In [Classic Werewolf #016](https://shawt.im/endless-werewolf/3d.html?mode=classic&game=classic_000016&lang=en&play=1), the Musician voted without speaking. Did he choose to stay silent, or did he run out of time? Compare open discussions across matched seeds, seat rotations and virtual timing settings.
- **[Playtest game rules](https://shawt.im/endless-werewolf/en/playtesting/).** In [a scripted Ember Market test](./docs/examples/tie-test.mjs), four players make identical bids on six lots. Fixed tie priority gives the first seat all six; rotating priority distributes them 2–2–1–1. This tests one edge case, not overall balance or enjoyment. Use simulations alongside human playtests.

## Install the core

```sh
npm install @endless-werewolf/core
node node_modules/@endless-werewolf/core/examples/starter-board.mjs
```

The core has zero runtime dependencies. The starter uses scripted players. [Hosted LLM games](#run-with-real-llms-any-openai-compatible-provider) require a configured endpoint and API key. Archived replays do not.

## Play locally as a human

From a checkout, run `npm ci` and `npm run play`, then open [the local table](http://127.0.0.1:8220/). Take one seat in One Night Werewolf against five scripted opponents, or explicitly choose a configured model profile for paid live play. The prototype uses a local WebSocket server and a Traditional Chinese UI. [Setup, limits and privacy](./apps/play/README.md).

On Apple Silicon you can also [run Qwen3 1.7B locally](./scripts/LOCAL_MODEL.md) with MLX. Start `npm run model:serve`, then `npm run play:local` in another terminal. This mode has no cloud fallback. The first run downloads the model (~984 MB) and Python dependencies.

## Run the bundled playtests

The CLI, example games and viewers live in this repository. From a fresh checkout with Node 22.6+ and npm:

```sh
npm ci
npm run build
node --experimental-strip-types docs/examples/tie-test.mjs
npm run endless-werewolf -- verify ember-market --seeds 100 --players 4
```

The first test compares two tie-breaks with fixed bids. The second command runs seeded rule and visibility checks using simulated moves.

[![Five game replays and model comparisons in the AI Board Game Observatory](.github/preview.gif)](https://shawt.im/endless-werewolf/observatory.html?lang=en)

**Before sharing a run:** Classic publishes only a public report. The One Night archive deliberately reveals cards and recorded decision details. Keep raw logs, checkpoints and provider cassettes private. See [the sharing checklist](./SECURITY.md#sharing-a-game).

---

## Engineering notes

- [No fixed turns, no moderator cues](https://shawt.im/notes/event-driven-open-floor-multi-agent-debate/) — Why the Musician stayed silent on day one, and why adding a human required a second clock.
- [Running six Qwen3-1.7B agents on Apple Silicon](https://shawt.im/notes/running-qwen3-1-7b-local-mlx-multi-agent-werewolf/) — How a game finished despite 32 failed decisions. [MLX benchmark results](./research/local-model/reports/qwen3-1.7b-mlx-baseline.md)
- [Enforcing hidden information in code](https://shawt.im/notes/canary-testing-multi-agent-visibility/) — How canary tests and frozen seat observations help catch information leaks.

[All Endless Werewolf engineering notes →](https://shawt.im/notes/?project=endless-werewolf)

## Harness + Game Plugins

This repository is built as a clean two-layer architecture:

1. **The Harness — [`@endless-werewolf/core`](./packages/core/README.md)**
   A zero-runtime-dependency TypeScript execution core (Node 18+ and browsers) for tool-using agents operating in shared, partial-information environments. Start with the [standalone single-agent example](./packages/core/examples/read-brief.mjs) if you want only the harness—no game or UI is required.
2. **Pluggable Board Games — [`games/`](./games/)**
   Self-contained rules using `BoardGame<State, Action, View, Result>` via `BoardAdapter`, or `Game<Result>` directly against `Table` for free-form play. Every plugin inherits capability-scoped tools, seat workspaces & personas, generic canary leak testing (`findLeaks()`), live open-floor debate (`runLive()`), cassette record/replay, and rotated-seat tournaments without touching core.

| Plugin | Seats | What it exercises in `@endless-werewolf/core` | Viewer |
| --- | --- | --- | --- |
| **[`games/classic-werewolf`](./games/classic-werewolf)** | 8 | Multi-night deduction, private wolf pack chat & hunt agreement, private seer checks, `runLive` open floor with draft review, simultaneous ballots, bilingual titled cast (`data/classic_cast.json`), strictly spoiler-free public report | [2D Council Reader](https://shawt.im/endless-werewolf/2d.html) &amp; [3D Public Council](https://shawt.im/endless-werewolf/3d.html?mode=classic) |
| **[`games/werewolf`](./games/werewolf)** (`one-night-werewolf`) | 6 + 3 center | Hidden role swaps (Seer, Robber, Troublemaker, Tanner, Minion, Insomniac), structured stance/claim tracking, suspicion Brier calibration, paired `--ablation` benchmarks, inline bilingual tool calls | [2D Reader](https://shawt.im/endless-werewolf/2d.html) &amp; [3D Stage](https://shawt.im/endless-werewolf/3d.html) |
| **[`games/trpg`](./games/trpg)** (`trpg`) | 1 GM + 3 Party | Asymmetric AI Game Master (`scenario.md` dossier + `whisper_player`) &amp; 3 adventurers (HP, `might`/`mind`/`shadow` stats, inventory `ToolRejected` guards, personal hooks), seeded `d20 + mod vs DC` checks, pluggable `--image-cmd` scene illustration hook, bilingual chronicle (`data/trpg_cast.json`) | [2D Illustrated Chronicle](https://shawt.im/endless-werewolf/2d.html) |
| **[`games/liars-dice`](./games/liars-dice)** | 2–6 | Sequential board: private dice, strict raises, automatic elimination, heuristic baseline | [Public demos](https://shawt.im/endless-werewolf/#library/liars-dice) / CLI / Tournament |
| **[`games/ember-market`](./games/ember-market)** | 2–6 | Simultaneous board: private commissions, sealed auctions, rotating tie priority and finite purses | [Public demos](https://shawt.im/endless-werewolf/#library/ember-market) / CLI / Tournament |

---

## Architecture

```mermaid
flowchart LR
  subgraph Core["@endless-werewolf/core (zero runtime deps · Node & browser)"]
    Table["Table & Live Engine<br/>tell · broadcast · say<br/>ask · askAll · floor · runLive"]
    Agent["Agent Loop & Workspaces<br/>LLMPlayer · Scripted · Remote · Human<br/>SeatSpec.persona · notebook · self-repair"]
    Log["Visibility EventLog<br/>public · gm · [seat]<br/>findLeaks() canary tests"]
    Prov["Providers & Cassettes<br/>OpenAI-compat (native/json)<br/>mock · record · strict replay"]
  end
  Plugins["Game Plugins<br/>Classic · One Night · TRPG<br/>Liar's Dice · Ember Market · Your Game"] --> Table
  Table <--> Agent --> Prov
  Table --> Log
  Log --> Eval["Evaluation & Tournaments<br/>Wilson 95% CI · Brier calibration<br/>guardrail recovery · paired ablations"]
  Log --> Viewers["Optional Static Viewers<br/>Tabletop Homepage · 2D Council Log<br/>Three.js Classic & One Night Stages"]
```

---

## Engineering Invariants

What separates a tabletop agent harness from a prompt wrapper:

| Invariant | How it works | Verification |
| --- | --- | --- |
| **Capability-scoped tools** | Tools are dealt *per act*. A Villager never sees `seer_inspect_player`; on the final step of an act budget, only turn-ending tools are offered. | [`games/werewolf/test/werewolf.test.ts`](./games/werewolf/test/werewolf.test.ts) |
| **Seat visibility checks** | Each event is public, GM-only or seat-scoped. `findLeaks()` looks for injected canary strings in other seats' transcripts and reports undelivered canaries. This is a regression check, not a proof about arbitrary plugins. | [Canary tests](./packages/core/src/testing.ts) |
| **Event-driven live debate** | `runLive()` replaces rigid turn order with a virtual clock driven by measured model latency. Agents wake on speech, address, or self-scheduled timers, queue FIFO, and can keep, replace, or withdraw queued drafts. | [`packages/core/src/live.ts`](./packages/core/src/live.ts) |
| **Schema-validated self-repair** | Tool arguments are validated against typed JSON schemas (`t.object`, `t.oneOf`, …). Rejected moves (bad targets, language violations, duplicate speeches) bounce back for model self-repair; exhausted budgets fall back explicitly. | [`packages/core/test/core.test.ts`](./packages/core/test/core.test.ts) |
| **Untrusted table talk** | Player speech flows through `table.say` and is delivered to peers as single-line `«…»` quotes, structurally separated from `[moderator]` directives and backed by a standing table protocol. | `injectorPolicy` tests |
| **Seat workspaces &amp; personas** | Each seat gets an isolated in-memory workspace (`rules.md`, `character.md`, private notebook) plus optional `SeatSpec.persona` voice shaping without leaking hidden alignments. | [`packages/core/test/workspace.test.ts`](./packages/core/test/workspace.test.ts) |
| **Strict cassette replay** | `--record` captures model responses and timing. `--replay` checks requests and raises `ReplayDivergence` on mismatch. New recordings include tool schemas and tool choice in the check. Timestamps, external effects and whole archive bytes are not guaranteed identical. | [Providers](./packages/core/src/providers.ts) |
| **Rigorous evaluation** | Per-model win rates with 95% Wilson CIs, suspicion **Brier score** + calibration curves, guardrail self-correction rate, and paired same-seed `--ablation` benchmarks. | [`packages/core/src/eval.ts`](./packages/core/src/eval.ts) |

---

## Per-seat context budgets and memory

`run` and `tournament` support `--compaction hybrid|sliding` and `--context-tokens N`. Both are opt-in: no flags preserves historical prompts and the character-based window. With either flag the default is local hybrid compaction and a 16,000-token estimated input allowance. Neither CLI strategy adds model calls. Game plugins pin critical seat-specific facts, while the core manages turn boundaries, tool results, notebooks, and request sizing.

```bash
# Use a fresh archive, then replay with identical options and seed.
archive=$(mktemp -d)
npm run endless-werewolf -- run classic-werewolf --mock --seed 37 --record \
  --compaction hybrid --context-tokens 2400 --out "$archive" --quiet
npm run endless-werewolf -- run classic-werewolf --seed 37 \
  --replay "$archive/classic_000001/cassette.jsonl" \
  --compaction hybrid --context-tokens 2400 --out "$archive" --quiet
```

See the [Core API](./packages/core/README.md#context-management) for custom tokenizers, summary providers, private retrieval and agent checkpoint/resume. Checkpoints and cassettes contain private data and must not be published. A checkpoint resumes a seat between acts, not an entire running game.

## Write or verify a game plugin

For turn-based games, define a **BoardGame**: project an observation per seat, derive legal tools from that view, then apply one ordered batch of validated moves. A single active seat means a sequential turn. Several active seats mean a simultaneous decision, even with just one provider slot. Invalid moves, failed invariants, and incomplete batches cannot commit the new board or advance its random stream. For open debate and GM-led play, the imperative **Game** interface with setup, systemPrompt and play remains available.

- [Copyable starter](./packages/core/examples/starter-board.mjs) — an offline two-seat game, verified, played and branched.
- [Sequential game](./games/liars-dice/src/index.ts) and [sealed-bid game](./games/ember-market/src/index.ts) — production examples of both decision modes.
- [Rules API, checkpoint boundaries and testing](./packages/core/README.md#board-games).

```bash
npm run build
node packages/core/examples/starter-board.mjs
npm run endless-werewolf -- verify liars-dice --seeds 1000 --players 4
npm run endless-werewolf -- verify ember-market --seed 37 --max-turns 6

archive=$(mktemp -d)
npm run endless-werewolf -- run ember-market --mock --record --seed 37 --out "$archive" --quiet
npm run -s endless-werewolf -- spectate "$archive/ember-market_000001/events.jsonl"
npm run endless-werewolf -- tournament ember-market --mock --games 8
```

The four-seat **Ember Market** CLI table auctions six relics. A private commission changes each player's score. A zero offer passes, only the highest positive offer pays, and ties rotate by round. Losing amounts and private commissions stay out of the public feed. A depleted seat leaves the bidding, but can still win on points.

**Live timing:** add `--fixed-think-ms 2000` to a Werewolf run or tournament to use the same virtual decision delay for every participant. Provider latency measurements are unchanged; this does not equalize turn counts or costs. Use the same timing options on replay.

**Old dice tapes:** the board now offers only `call_liar` after the maximum bid. Use `--legacy-dice` with `run liars-dice --replay <cassette>` for pre-board tapes that still offered the impossible raise. Strict request checks remain enabled.

---

## Run the example games

Requires **Node 22.6+** for direct `.ts` execution in development (the compiled `@endless-werewolf/core` package targets Node 18+ and browsers).

```bash
npm ci
npm run check  # build core, typecheck and run offline tests
npm run endless-werewolf -- run classic-werewolf --mock --seed 7
npm run endless-werewolf -- run one-night-werewolf --mock --seed 7
npm run endless-werewolf -- run trpg --mock --inline-bilingual --seed 7 \
  --image-cmd "node scripts/trpg-image-script.mjs --plate" --out /tmp/archive
npm run endless-werewolf -- tournament liars-dice --seats heuristic,random --games 8
npm run eval:werewolf -- --run --ablation notebook --games 6 --mock --out /tmp/ablation
```

### Run with Real LLMs (Any OpenAI-Compatible Provider)

Copy `.env.example` to `.env` (gitignored) and define **any** OpenAI-compatible provider as `<NAME>_BASE_URL`, `<NAME>_API_KEY`, and `<NAME>_MODEL` (plus optional `<NAME>_TOOL_MODE=json` and `<NAME>_REASONING_EFFORT=low|medium|high|off`, defaulting to `"low"`). Providers are discovered automatically—nothing is hardcoded:

```bash
# 1. Verify connectivity, native tool calling, nullable schemas & latency
npm run endless-werewolf -- probe

# 2. Run real bilingual games with cassette recording
npm run endless-werewolf -- run classic-werewolf --inline-bilingual --seats deepseek,hydrogen,neon --live-acts 5 --seed 7 --record --out /tmp/archive
npm run endless-werewolf -- run one-night-werewolf --inline-bilingual --seats deepseek,hydrogen,neon --live-acts 5 --record --out /tmp/archive

# 3. Inspect the seat-visible events locally; do not publish this output
npm run endless-werewolf -- inspect /tmp/archive/classic_000001/events.jsonl --seat 2

# 4. Strict offline replay from recorded cassette
npm run endless-werewolf -- run classic-werewolf --inline-bilingual --live-acts 5 --seed 7 --replay /tmp/archive/classic_000001/cassette.jsonl

# 5. Build a standalone local site (Observatory + 2D reader + both 3D modes)
python3 scripts/build_pages.py --games-dir /tmp/archive --site-dir /tmp/site
python3 -m http.server 8000 --bind 127.0.0.1 --directory /tmp/site
```

### TRPG Scenarios (`--scenario`) & Pluggable Image Hook (`--image-cmd`)

- **Three scenario modes**:
  - `--scenario default` — built-in *The Sunken Observatory* dossier & hooks
  - `--scenario improvise [--theme "..."]` — in a private `prep` phase before Scene 1, the AI GM invents a brand-new original mystery, GM-only secret dossier, and seat-private personal hooks + gear (covered by canary leak checks)
  - `--scenario ./my-scenario.json` — plug in any custom scenario JSON (`title`, `title_zh`, `premise`, `premise_zh`, `gm_dossier`, optional `hooks` & `items`)
- **Pluggable image-generation hook (`--image-cmd`)**: `games/trpg` stays decoupled from any specific image vendor. Pass `--image-cmd "<command>"` to invoke any local script or API wrapper whenever the AI Game Master frames a new scene:

- **stdin** ← JSON `{ scene, title, location, prompt, outPath, scenesDir, aspect: "16:9" }`
- **stdout** → optional JSON `{ "path": "scenes/scene_01.webp" }` (or write directly to `outPath` / `scenes/scene_NN.<webp|png|jpg|svg>`). Paths outside `<gameDir>/scenes/` are rejected automatically, and generator errors never crash the live session.
- **Bundled reference script**: [`scripts/trpg-image-script.mjs`](./scripts/trpg-image-script.mjs) calls any OpenAI-compatible `${IMAGE_API_URL}/images/generations` when `IMAGE_API_URL` + `IMAGE_API_KEY` are set, or renders deterministic antique-brass SVG collector plates offline with `--plate`.

---

## Bilingual Runs, Workspaces & Research Diagnostics

- **Inline bilingual tool calls (`--inline-bilingual`)**: Asks each live player for paired English and written Traditional Chinese (`zh_Hant`) in the same tool call. Only canonical English table talk is relayed to peers; structural votes, targets, and outcomes remain identical across locales.
- **Seat workspace API**: Games can mount seat-specific virtual files in `setup` and expose read/note tools explicitly per act:
  ```ts
  const ws = table.workspace(seatId);
  ws.mount("rules.md", publicRules);
  ws.mount("character.md", privateStartingCard);
  const tools = [...ws.tools({ notebook: true }), submitAction];
  ```
- **Open discussion & draft review**: `runLive` records seat-private `live_wake` reasons (`opening`, `speech`, `address`, `timer`, `idle`, `draft_review`). Use `--event-only` to disable idle wakes or `--no-draft-review` for paired ablations.
- **Classic pacing & first-hunt experiments**:
  - `python3 games/classic-werewolf/compare_pacing.py baseline/archive trial/archive` compares private pacing diagnostics (voluntary listen vs. clock cutoff vs. stale aired speech).
  - `--first-hunt-order shuffled` shuffles Night-1 `choose_target` ordering per wolf; `node --experimental-strip-types games/classic-werewolf/compare-first-hunt.ts ARCHIVE NEW_OUTPUT --live` runs paired private pre-hunt replays.

---

## Static Web Showcase (`docs/`)

The viewers are optional. `scripts/build_pages.py` builds a static archive without raw event logs or provider cassettes. **One Night exports are intentionally full-reveal**, even if you only link to a 2D view.

- **`docs/index.html` and `docs/en/index.html`** — Static product pages with bilingual LLM evaluation and playtesting guides. Edit `scripts/build_landing.mjs` and run `npm run build:landing` to regenerate the six pages and sitemap. Legacy language and archive URLs still work.
- **Engineering notes:** the published site refreshes the latest three posts from [ShawTim’s JSON Feed](https://shawt.im/feed.json) using the notes index’s project labels. Run `npm run sync:notes` to refresh the checked-in metadata and static HTML for non-JavaScript readers. Ordinary builds and CI use the saved snapshot offline.
- **`docs/observatory.html`** — AI Board Game Observatory. Browse `#library`, inspect public events and player activity at `#watch/<game_id>/<step>`, or compare One Night seat win rates and per-seat usage in `#models`. The latter is descriptive, not a controlled tournament. Model names and usage come from published manifests, not cast defaults.
- **`docs/framework.html`** — Original tabletop walkthrough, interactive visibility cards, bilingual casts and developer resources.
- **Board demos** — `npm run build:demos` regenerates the six curated mock replays from seeded offline games. Only public moves, reveals, sales and winners are projected. Other runs can be viewed locally: redirect `npm run -s endless-werewolf -- spectate /path/to/events.jsonl > public.jsonl` and open that file in the library (not the original private log). Local imports are not uploaded or persisted.
- **`docs/2d.html`** — Spoiler-free 2D council log reader supporting both **Classic Werewolf** and **One Night Werewolf**, with circular seating ring, vote/stance arrows, player focus filtering, and step-by-step playback.
- **`docs/3d.html?mode=classic`** — Eight-seat Classic Werewolf in public view. Open the latest council or add `&game=classic_000016&publicStep=7` to jump to a 1-based event. Add `&play=1` to autoplay. The observatory, 2D and 3D views share the same dawn, speech, ballot and outcome timeline. Select a voter to follow one arrow, or open a portrait for the player's record so far. Empty seats carry unlit lanterns. Classic uses only the public index, cast and public report; there is no role reveal or per-player winner inference. Sunrise and gestures are scenic, not extra recorded decisions.
- **`docs/3d.html`** — One Night Werewolf's full-reveal Three.js stage. Switch between a speaker close-up and a wide council shot during debate. Press **H** for a clean stage during replay and **Esc** to restore controls. In **AI Agents**, drag to rotate a character and double-click to reset (keyboard: arrows / Home). The three-quarter shots use a depth-aware background blur; reduced-motion viewers start wide. The animated mouths illustrate speech beats, not audio lip sync.
- **Stage performance** — `docs/performance-cues.js` times persona gestures from the start of each line. An explicit accusation can cut briefly to a listener without changing the speaker; ordinary questions do not trigger that shot. `docs/verdict.js` turns over the six illustrated final roles and marks the recorded winners. Use **Reveal again** at resolution. The ritual uses the full-reveal 3D archive, not the public reader; gestures and reaction shots are illustrative, not additional model decisions.
- **Sound** — Click the speaker or press **M** in the 3D viewer. Hover or focus the control to set volume. Music is off by default and fetched only after opt-in. `docs/soundstage.js` crossfades *Beneath the Star Chart* (night, 52s) and *Dialogue at the Steeple* (day, 60s), with wind, wooden knocks, turn sounds and outcome motifs synthesized in Web Audio. Tracks were generated with Lyria 3.5 and edited for looping. `docs/art/roles.webp` is an AI-generated illustrated role sheet. Music and role illustrations ship with the site. Playback requires no generation API; Three.js and web fonts still use the existing CDNs.
- **Stage art** — `docs/atelier.js` builds the shared costumes and expressions, `docs/classic-figures.js` adds eight occupation-specific props, `docs/valley.js` builds the 3D village and council, and `docs/portrait-lens.js` supplies the portrait post-process. The mountains are a painted panorama, not navigable terrain. The valley and astrolabe textures in `docs/art/` were AI-generated and edited for the stage. Run `bash scripts/build_assets.sh` after changing viewer source.

After editing `docs/app.js` or `docs/styles.css`, rebuild minified bundles and run full pre-publish checks:

```bash
bash scripts/build_assets.sh
bash scripts/prepublish_check.sh
```

---

## Repository Layout

```text
packages/core/                 @endless-werewolf/core (zero runtime deps; compiles to dist/*.js + *.d.ts)
  src/schema.ts                  typed tool-arg builders (t.object, t.oneOf …) + validator + sampler
  src/providers.ts               OpenAI-compatible (native/json tools), mock, record, strict replay
  src/agent.ts                   Tool, Player interface, LLMPlayer (agent loop, hooks, budgets, checkpoints)
  src/board.ts                   BoardSession, BoardAdapter, ordered atomic decisions, rules-only replay
  src/verify.ts                  Seeded simulations, invariants, hidden-state differential checks
  src/context.ts                 Per-request token budgets, compaction strategies and metrics
  src/players.ts                 ScriptedPlayer (random, injector), RemotePlayer (HTTP BYOA), HumanPlayer
  src/events.ts                  visibility-scoped EventLog, live subscriptions, formatEvent
  src/table.ts                   tell / broadcast / say / record / ask / askAll / floor / personaPrompt
  src/live.ts                    event-driven live debate on a virtual clock (FIFO floor queue + review)
  src/game.ts                    Game interface + runGame
  src/testing.ts                 findLeaks() generic canary leak verifier
  src/eval.ts                    Wilson 95% CI, Brier score + calibration, guardrail reliability
  src/tournament.ts              game-agnostic rotated-seat tournament & paired ablation runner
  src/node/                      .env + cassette file helpers (Node-only subpath)
games/classic-werewolf/        8-seat multi-night Classic Werewolf plugin (spoiler-free public report)
games/werewolf/                6-seat One Night Ultimate Werewolf plugin + eval CLI + replay exporter
games/trpg/                    4-seat AI GM + Party TRPG plugin + pluggable --image-cmd scene hook
games/liars-dice/              Sequential board + probability-aware heuristic baseline
games/ember-market/            Simultaneous sealed offers and private commissions
scripts/endless-werewolf.ts    Unified CLI (probe, run, tournament, verify, inspect, spectate)
scripts/trpg-image-script.mjs  Reference TRPG scene image hook (OpenAI-compat API or offline --plate SVG)
scripts/build_pages.py         Builds docs/data/ or a standalone local viewer site
scripts/prepublish_check.sh    Full offline test, language audit, safety & bundle freshness gate
data/                          Cast definitions (classic_cast.json, players.json, trpg_cast.json), roles, recorded games
docs/                          Harness, guides, Observatory and 2D/3D viewers
```

---

## Preview limits and open questions

- The 0.x API and saved-state formats may change. A board checkpoint restores game rules and RNG, not all live players, timers or external services.
- Use trusted plugins and separate player instances. Visibility labels are not an authorization service. Input token estimates are not billing measurements.
- See [TODO: ideas to revisit](./TODO.md) for open questions about hosted human play, playtesting, LLM experiments and the SDK. These are not release commitments.

## Publishing `@endless-werewolf/core` to npm

The npm release target is `@endless-werewolf/core` (public, ESM). The workspace root and `games/*` plugins remain private:

```bash
npm ci && npm run check
node scripts/check_packed_core.mjs
npm publish --workspace=@endless-werewolf/core --dry-run
# Only after the scope owner authorizes the release and 2FA requirements are met:
npm publish --workspace=@endless-werewolf/core --access public --tag preview
```

---

## 繁體中文簡介

**用桌遊測試 AI，用 AI 測試桌遊。** [Endless Werewolf](https://shawt.im/endless-werewolf/) 是一套開源 TypeScript 多代理桌遊框架，支援 [LLM 行為觀察](https://shawt.im/endless-werewolf/llm-evaluation/)及[桌遊自動化試玩](https://shawt.im/endless-werewolf/playtesting/)。透過腳本玩家比較規則，有助於及早發現設計問題，並不能取代真人試玩。

- **零依賴核心框架（`@endless-werewolf/core`）**：提供按回合授權工具、按座位限制資訊可見性與金絲雀測試（`findLeaks()`）、事件驅動實時辯論（`runLive()`）、Schema 驗證退回自我修正、座位專屬人設與工作區、可核對請求的離線重播（`cassette.jsonl`），以及 Wilson 95% 信賴區間與 Brier 校準評測。
- **五款內建遊戲插件（`games/`）**：傳統狼人殺、一夜狼人殺、圖文跑團 TRPG、大話骰及秘密競價遊戲 Ember Market。回合制桌遊可使用 `BoardGame`、`BoardAdapter` 及 `verifyGame`，自由討論與 GM 主導遊戲可沿用 `Game` 介面。
- **公開雙語重播檢視器（`docs/`）**：[AI 桌遊觀測站](https://shawt.im/endless-werewolf/observatory.html)（對局庫與模型表現統計）、框架介紹（`/framework.html`）、2D 無劇透戰報與圖文 TRPG 閱讀器（`/2d.html`），以及傳統狼人殺八人公開圓桌（`/3d.html?mode=classic`）與一夜狼人殺六人全知舞台（`/3d.html`）。

## License

[MIT](LICENSE) for the software. See [asset and attribution notes](ASSETS.md) for website media and third-party components.
