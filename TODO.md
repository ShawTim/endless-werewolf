# Endless Werewolf — ideas to revisit

This is a working list, not a roadmap. Sections are independent, not ordered by priority. Nothing here commits us to a release, vendor, subscription or public service. When revisiting an item, pick a question, try the smallest useful experiment and record what we learned — including reasons to drop it.

**Test AI with board games. Test board games with AI.** Keep the core game-independent, free of runtime dependencies and usable without our hosting infrastructure.

## Public playground: should we host games for people?

**Why consider it?** Let someone experience the harness without cloning the repo, finding opponents or supplying their own API key. It could be fun, a useful open-source showcase and a way to learn how humans interact with agents. Decide what matters most: enjoyment, SDK adoption, research, audience growth or a commercial product. Traffic alone need not justify ongoing maintenance.

- [ ] **Try it locally first.** Start with one human and five AI seats in One Night Werewolf: short sessions, no early elimination. Compare with Classic (one human + seven AI, private wolf chat) and a bounded TRPG (one human, two AI companions, one AI GM). Keep seat assignments flexible enough for friends to join later.
- [ ] **Preserve the open floor.** A human typing must not block every agent. Test real-time scheduling alongside the existing virtual clock: reading time, AI pacing, shorter speeches and a bounded typing grace period. Keep agents free to speak, stay silent or revise drafts. Measure missed chances to speak, waiting time and call counts. Test English, Traditional Chinese and Cantonese as actual player input, not just translated replay text.
- [ ] **Can we skip login?** Compare a signed anonymous session cookie, Cloudflare Turnstile and rate limits with Google sign-in. A browser is not a person: cookies can be cleared and IPs shared. If the total spend is capped, occasional extra games may be preferable to managing accounts. Consider one active room and one sponsored game per session per day as trial settings, not guarantees.
- [ ] **Can it stay online unattended?** Set a maximum monthly cash cost and maintenance budget before launch. Trial idea: US$5–10/month total, including hosting. Check provider and infrastructure limits separately; disable paid fallback and auto top-ups. Reserve budget atomically before calls, reconcile actual usage, bound retries and concurrent rooms, and stop new games before starving active ones. When sponsorship runs out, keep free replays and self-hosting instructions available.
- [ ] **Verify provider eligibility and cost.** Recheck whether the [Vercel Token Pass](https://vercel.com/docs/ai-gateway/token-pass) permits this public game. The US$5 / US$50 DeepSeek-equivalent figure discussed was a pricing snapshot, not cash credit. Check the five-hour limit and use a [Token Pass-only key](https://vercel.com/docs/ai-gateway/token-pass/models-and-routing) if eligible. Check [OpenCode Go](https://opencode.ai/docs/console/go/) restrictions before considering it for non-coding traffic. Compare with a capped direct API account. Measure real cost and latency over 10–20 games before setting quotas.
- [ ] **Prototype the hosting boundary.** Browser → HTTPS/WSS → Cloudflare Worker → one Durable Object per room → model API. Keep provider keys in Worker Secrets. Accept game actions, never arbitrary model requests. Authenticate the session, bind it to a seat server-side and send only that seat's view. Never send the full-reveal archive to an active player. See [security boundaries](./SECURITY.md).
- [ ] **Measure capacity, not just socket count.** Test 1, 3 and 5 concurrent rooms with slow players, reconnects, duplicate actions and model timeouts. Measure outgoing inference concurrency, queue fairness, active duration, storage and cost. Check [Durable Object limits](https://developers.cloudflare.com/durable-objects/platform/limits/) and [pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/). Test alarms and WebSocket hibernation when rooms are idle.
- [ ] **Keep player data private by default.** Disclose AI use and where messages go. Define retention and deletion. Separate permission to share a replay from consent to contribute to research. Keep human games out of automated model comparisons.
- [ ] **Optional TRPG illustrations.** Compare static art with low-cost [Workers AI image generation](https://developers.cloudflare.com/workers-ai/platform/pricing/), e.g. FLUX.1 Schnell. Cap images per scene, use only public scene details, and never block play on generation. Keep this outside core.
- [ ] **Revisit after a small pilot.** Consider completion, repeat play, cost per completed game, weekly maintenance time and whether anyone tried the SDK. Continue, keep it invite-only, or stop sponsorship and retain a self-hostable example. No requirement to monetize.

## Automated playtesting and a browser Game Lab

- [ ] Extend [rule verification](./packages/core/src/verify.ts) with a separate playtest report. Distinguish broken rules from potential design issues: non-termination, seat advantage, game length, early elimination and rarely chosen actions. Let plugins supply game-specific metrics.
- [ ] Generalize the [Ember Market tie-break comparison](./docs/examples/tie-test.mjs). Compare variants on matched seeds and seat rotations, then sweep starting coins, player counts or scoring parameters. Record policy, version and sample size; make interesting runs replayable.
- [ ] Build a static Game Lab prototype using trusted bundled plugins and scripted players in a Web Worker. Start with Ember Market and Liar’s Dice. Support progress, cancellation, side-by-side charts, replay inspection and JSON/CSV export. No server or LLM required for scripted runs.
- [ ] Compare scripted, LLM and consenting human playtests on the same rule change. Which findings carry over? Simulations can flag issues, not establish whether a game is fun.

## LLM experiments and agent behavior

- [ ] **Does faster inference help an agent survive?** Add optional per-seat virtual delays alongside `fixedThinkMs`. Hold models, prompts and budgets fixed; rotate delays (e.g. 2/5/10/20 seconds), roles and seats across matched seeds. Compare first speech, airtime, draft reviews, cutoffs, votes and survival. Start with a small pilot before paying for a larger run.
- [ ] Separate choosing silence from failing to get the floor. Use Classic #016 as motivation, not proof. Consider a turn-based control and paired tests of private notebooks or draft review. Publish methodology, uncertainty and negative results without private records.

## Harness, SDK and new games

- [ ] Test developer experience by building a plugin from scratch. Explore starter templates, reusable seat-scoped policies and a metrics API. A scripted strategy should never need the GM state.
- [ ] Explore whole-game checkpoint/resume at safe boundaries. Existing agent checkpoints and board forks do not restore a live room. Cover inbox cursors, private channels, timers, pending actions, RNG and budgets; avoid repeating external calls on recovery.
- [ ] Choose a new game only if it exercises a missing capability: cooperative play with limited communication, negotiation and reputation, or economic strategy with measurable resource trade-offs.
- [ ] Revisit more 3D work if it helps explain a decision, visualize an experiment or support human play. Compare that benefit against improving the SDK or publishing an experiment first.
