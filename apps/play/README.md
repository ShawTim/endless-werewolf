# One Night · local human table

From the repository root, with Node 22.6+ and npm:

```sh
npm ci
npm run play
```

Open **http://127.0.0.1:8220/** in a browser on the same machine. Set `PLAY_PORT` before launching to use another port. This is a single-table development host, not a public service. Do not tunnel or port-forward it. Avoid running it on a shared or untrusted computer.

- **On-device MLX (Apple Silicon):** with [uv](https://docs.astral.sh/uv/) installed, run `npm run model:serve`. Wait for the model to load, then run `npm run play:local` in another terminal. This selects Qwen3 1.7B 4-bit and disables cloud profiles without reading `.env`. The normal `npm run play` also offers MLX if the server was ready at startup. Local mode shares weights, not conversation history. It uses a 384-token output cap per call. Close both processes with Ctrl+C when finished. See [setup and benchmarks](../../scripts/LOCAL_MODEL.md).
- **Practice (default in normal mode):** five scripted seats, no external inference. Pick a starting card to rehearse a night action or leave it random. The scripts respond to simple cues; they are not language models.
- **Live models:** configure `<NAME>_BASE_URL`, `<NAME>_API_KEY`, `<NAME>_MODEL` in the repository `.env` (see `.env.example`), restart, then choose that profile and confirm. All five seats use the same endpoint with separate sessions. Live play sends game context and public chat to the provider, which may charge for usage. Each LLM seat has a 14-completion budget and a 1,024 output-token cap per completion. This is **not** a billing cap: even failed or retried requests can incur costs. Use a restricted provider key. Never enter credentials into the game UI.
- **You are 旅人.** Take any night action offered, then read your private clues. The displayed card is the original deal, not a live view. Choose when to start the discussion. Send a message at any time, wait, or close discussion early. Vote for another seat. The table reveals the ballots, starting and final roles, and center cards only after all votes are in.
- **Pacing:** 3 minutes or 75 seconds. The host uses wall time, independent agent decisions, a short reading pause, limited typing grace and at most one review of a queued draft. Each opponent gets up to six discussion decisions and three speeches. This prototype does not use the replay simulator’s virtual clock. Public speech can be in Traditional Chinese or Cantonese; model quality depends on the provider.
- **Local state:** a same-tab refresh can recover the in-memory game within 15 seconds. The clock and model work may continue during that grace period. Browser-only notes and unsent text are not restored. Leave the table or stop the process to end a game. No raw games are written to disk or published to the Observatory.

The server binds only to IPv4 loopback. It validates WebSocket origin, binds a random ticket to the human seat, validates legal actions and sends a player projection rather than a GM record. The 3D frame only receives public visual cues. Three.js and `ws` are local workspace development dependencies; neither is a dependency of `@endless-werewolf/core`.
