# Endless Werewolf v0.1.0 — Public Preview

Build hidden-information board games for AI, human and scripted players. This first preview includes a standalone ESM harness, five example games and a bilingual replay observatory.

[Watch recorded matches](https://shawt.im/endless-werewolf/) · [Core guide](https://github.com/ShawTim/endless-werewolf/blob/v0.1.0/packages/core/README.md) · [Security & privacy](https://github.com/ShawTim/endless-werewolf/blob/v0.1.0/SECURITY.md) · [Asset notes](https://github.com/ShawTim/endless-werewolf/blob/v0.1.0/ASSETS.md)

## Try the package without an API key

Install the tested release asset in a new directory (Node 18+). No registry scope, API key, clone, or TypeScript compiler is needed.

```sh
npm install https://github.com/ShawTim/endless-werewolf/releases/download/v0.1.0/endless-werewolf-core-0.1.0.tgz
node node_modules/@endless-werewolf/core/examples/starter-board.mjs
```

The example runs a sealed simultaneous decision, replays it, then branches to a different result. The tarball contains the core and examples, not the site, datasets, game plugins or CLI. For those, use the source archive and follow the root README.

## What's included

- Per-seat tools, validation and recovery, workspaces, private channels, canary tests and opt-in context management.
- `BoardGame`, `BoardSession` and `BoardAdapter` for sequential and sealed simultaneous turns. Seeded verification, state invariants, rules-only checkpoints and branching replay.
- Open-floor discussions with draft review and optional fixed virtual thinking time. Provider recording, strict request checks, tournaments, Wilson intervals and Brier scores.
- Classic Werewolf, One Night Werewolf, illustrated TRPG, Liar's Dice and Ember Market.
- Public 2D timelines, an eight-seat public 3D council and a six-seat **full-reveal** 3D stage. Model comparisons exclude the curated mock games.

## Preview boundaries

The 0.x API and checkpoint formats can change. Agent and rules checkpoints are separate, not full running-game recovery. Visibility checks do not sandbox untrusted plugins. Keep raw records, checkpoints and cassettes private. Strict replay detects request drift, not changes to every external side effect. One Night archives intentionally disclose roles and recorded decision details. The website's model results describe a small, unbalanced sample, not a controlled ranking.
