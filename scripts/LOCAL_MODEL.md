# Local Qwen3 baseline on Apple Silicon

This is an inference experiment, not a trained Werewolf model. The game runs in Node and the model runs on the Mac’s Metal GPU. The browser draws the table and sends human actions; it does not run WebGPU inference. No Cloudflare, Colab or hosted model account is needed.

## Run

Use a native Apple Silicon terminal with Node 22.6+, npm and [uv](https://docs.astral.sh/uv/). From the repo root:

```sh
npm ci
npm run model:serve
```

Wait for the model to load. In another terminal:

```sh
npm run play:local
```

Open **http://127.0.0.1:8220/**. Choose **本機 · Qwen3 1.7B (MLX)** for five independent model sessions, or choose scripted practice. Try the 3-minute clock first; a busy Mac may take longer to prepare replies. `play:local` skips `.env`, disables remote profiles and checks the local server before starting. If using `npm run play` instead, start MLX first so it appears alongside other profiles. A running game can use the rules' fallback for a missed action. That is different from switching providers: there is no cloud fallback.

Stop each process with **Ctrl+C**. The first start downloads Python dependencies into uv’s isolated cache and [~984 MB of weights and tokenizer files](https://huggingface.co/mlx-community/Qwen3-1.7B-4bit/tree/3b1b1768f8f8cf8351c712464f906e86c2b8269e) into Hugging Face’s cache. These are outside the repository and not included in the npm package. To check an offline restart after the initial download:

```sh
UV_OFFLINE=1 HF_HUB_OFFLINE=1 npm run model:serve
```

The human UI uses JSON tool mode with a short seat reminder and the simplified interactive speech and vote schemas. The CLI profile uses auto mode and the original game plugin. Treat these as different tasks.

The server is locked to one pinned model and text-only chat completions, on `127.0.0.1:8081`. Do not forward/tunnel either port. Other processes on the same machine can use the server. `curl http://127.0.0.1:8081/health` shows model revision, readiness and peak MLX allocations. Use the provided launcher, not a generic server that can switch models by request. `mlx-lm` is pinned because its handler API and launch options may change.

## Measure before training

[Read the first M4 pilot results](../research/local-model/reports/qwen3-1.7b-mlx-baseline.md), including fallback counts, memory peaks and limitations.

Run these without a game or another benchmark in progress. No general provider probe is needed: the ordinary `probe` command can call all configured cloud models.

```sh
npm run model:bench -- --game probe
npm run model:bench -- --game ember-market --mode auto
npm run model:bench -- --game liars-dice --mode json
npm run model:bench -- --game one-night-werewolf --mode native
# Probes and all three games with local envelope recovery:
npm run model:bench
```

`--runs N` increments the game seed from `--seed 42` by default. Reports go to ignored `logs/bench/<timestamp>/` as JSON, Markdown and (for game runs) CSV. They contain aggregate metrics, not private transcripts. To get a separate, private CLI game record, explicitly select the local profile and a fresh output directory:

```sh
npm run endless-werewolf -- run one-night-werewolf --seats local-mlx --seed 42 \
  --english-only --live-acts 3 --fixed-think-ms 3000 --quiet --out "$(mktemp -d)"
```

- **native** uses only `message.tool_calls`. **json** uses the harness's existing `tool` / `args` protocol. **auto** uses native calls first, then accepts a plain-text response only when the entire response is a single `name` / `arguments` JSON envelope for an offered tool with valid schema. Normal game rules still apply. `recovered` counts envelope conversions, not necessarily successful moves.
- Compare `completed` with `acts` and `fallbacks`; a completed game may be mostly fallbacks. `rejections` count tool attempts, including repeated attempts within a decision. `publicLines` include table talk in games such as Liar’s Dice, not just Werewolf speeches. The virtual One Night benchmark uses up to three live decisions per seat and a fixed three-second decision delay, separate from the human table’s wall clock. It includes night, voting and interviews.
- A stream probe uses short prompts and up to 64 output tokens. TTFT is time to first nonempty content, and throughput is aggregate output tokens divided by batch wall time, including prefill. A batch of six clients does not imply six concurrent decoding slots. Prompt caching and warm-up affect results. `peakMlxBytes` is server-lifetime MLX allocation high-water, not total system RAM or browser memory.
- Game seeds fix the deal and game RNG, not sampling or wall-clock timing. Repeat across seeds before drawing conclusions about strategy, language ability or playing strength.
