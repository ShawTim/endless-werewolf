# Local MLX pilot · Qwen3 1.7B 4-bit

Apple M4 · 24 GiB unified memory · Metal · Node 24.22 · MLX-LM 0.32.2 · snapshot 3b1b1768f8f8cf8351c712464f906e86c2b8269e · no training or hosted inference.

All game results below are single smoke runs, seed 42, not estimates of win rate or intelligence. A successful decision means an act ended via an accepted terminal tool. The engine can finish a game even if every action was a fallback. Model calls are not interchangeable with decisions. MLX sampling, concurrency and the sequence of moves can vary between runs.

| Game | Transport | Completed acts | Fallbacks | Model requests | Public lines |
| --- | --- | ---: | ---: | ---: | ---: |
| Ember Market | native | 10/10 | 0 | 10 | 0 |
| Liar's Dice | native | 12/22 | 10 | 48 | 12 |
| One Night | native | 0/32 | 32 | 140 | 0 |
| Ember Market | auto | 10/10 | 0 | 10 | 0 |
| Liar's Dice | auto | 18/21 | 3 | 36 | 18 |
| One Night | auto | 19/32 | 13 | 100 | 0 |
| One Night | JSON | 9/32 | 23 | 124 | 1 |

Native runs used the generic OpenAI-compatible CLI, temperature 0.35, max output 384, no thinking, and the initial MLX server (6 decode slots, 2 concurrent prompts). The subsequent launcher reduced MLX concurrency and cache retention (3 decode slots, 1 prompt). Auto accepts a validated single JSON name/arguments envelope in addition to native tools. In Liar’s Dice this recovered 12 calls, and 13 in One Night. Not every recovered call is legal under game rules. Different sampling, cache settings and concurrency mean these are not controlled estimates of the adapter's effect.

One Night uses the original English plugin, including its multi-field speech schema, simultaneous ballots and interviews. Live acts per seat: 3; virtual decision time: 3 seconds. The human table has a separate simplified discussion schema and a wall clock. Its public chat does not count toward the CLI benchmark.

## Practical checks

- Warm, short streaming probe: 1 / 2 / 4 / 6 simultaneous clients produced 61.0 / 104.8 / 106.3 / 135.2 aggregate output tokens/s. Median times to first content: 125 / 183 / 316 / 941 ms. These are not full game latencies.
- A bid of 3 was requested once per language. Native passed English and Traditional Chinese, missed Cantonese. JSON passed all three. Too few samples to infer language quality.
- Browser automation took the human seat, sent a Cantonese question, saw three Chinese replies from local model seats, ended discussion early and verified six ballots and the reveal. The final JSON-mode run took 25 seconds, with at least one fallback. Replies were repetitive. This validates the integration, not the quality of play.
- Initial native server process peak reported by macOS footprint: ~15 GB. With the tuned batch and cache settings the process peak through the second UI test was ~7.4 GB and MLX peak allocations ~6.72 GiB. These are separate server-lifetime high-water marks, not minimum RAM requirements. Browser memory is separate.
- The separate full One Night JSON run hit a 10 GB process peak and had only one public line. JSON worked better in the much simpler UI smoke test, not generally. An offline restart succeeded. Synthetic note recall was exact at 3,526 and 7,126 input tokens (4.25 s and 9.99 s, respectively); this does not test strategic reasoning.

## Reproduce the experiment

See the [MLX setup guide](../../../scripts/LOCAL_MODEL.md) for installation, memory measurement and the differences between the human table and the CLI. Run these separately with the server running and no other games in progress:

```sh
npm run model:bench -- --game probe
npm run model:bench -- --mode native --seed 42
npm run model:bench -- --mode auto --seed 42
npm run model:bench -- --game one-night-werewolf --mode json --seed 42
```

The current [launcher](../../../scripts/serve_mlx.py) uses the reduced concurrency settings for all modes. A rerun compares the transports under these settings, not the initial server's memory profile. The simplified speech schema is a candidate explanation for the UI/CLI gap, not a demonstrated cause. Isolate schema, language, prompt, player mix and timing before drawing conclusions.
