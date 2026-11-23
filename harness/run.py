"""Run games with the agent harness.

Examples
  # offline, deterministic, writes to a scratch dir
  python3 -m harness.run --mock --out /tmp/ww --seed 7

  # real game with the roster's providers (keys from .env), recorded to a cassette
  python3 -m harness.run --roster data/rosters/hydrogen-vs-deepseek.json --record

  # re-run a recorded game byte-for-byte without network
  python3 -m harness.run --roster ... --replay data/games/game_000010/cassette.jsonl --out /tmp/replay
"""
from __future__ import annotations

import argparse
import asyncio
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from .gm import GameConfig, GameMaster, write_game  # noqa: E402
from .providers import (  # noqa: E402
    MockProvider, Provider, RecordingProvider, ReplayProvider, build_provider, load_dotenv,
)

DEFAULT_ROSTER = ROOT / "data" / "rosters" / "hydrogen-vs-deepseek.json"
PROVIDERS_PATH = ROOT / "harness" / "providers.json"
GAMES_DIR = ROOT / "data" / "games"
MEMORY_DIR = ROOT / "data" / "agent_memory"
TAG_RE = re.compile(r"[<>\[\]]")


def load_roster(path: Path) -> tuple[list[dict], dict]:
    roster = json.loads(path.read_text(encoding="utf-8"))
    players = json.loads((ROOT / roster.get("players_file", "data/players.json")).read_text(encoding="utf-8"))
    seats = roster.get("seats", {})
    meta = {}
    out = []
    for p in players:
        seat = seats.get(str(p["id"]))
        if seat is None:
            raise SystemExit(f"roster {path.name} has no seat for player id {p['id']}")
        p = dict(p)
        p["model"] = seat.get("model") or seat["profile"]
        p["thinking"] = seat.get("thinking", "off")
        meta[p["name"]] = {"profile": seat["profile"]}
        out.append(p)
    return out, meta


def next_game_id(games_dir: Path) -> str:
    nums = [int(m.group(1)) for d in games_dir.glob("game_*") if (m := re.match(r"game_(\d+)$", d.name))]
    return f"game_{(max(nums) if nums else 0) + 1:06d}"


def prior_speeches(games_dir: Path) -> list[str]:
    out = []
    for path in sorted(games_dir.glob("game_*/day_result.json")):
        try:
            trace = json.loads(path.read_text(encoding="utf-8")).get("day_trace", [])
        except (OSError, ValueError):
            continue
        out += [TAG_RE.sub("", e.get("speech", "")) for e in trace if e.get("type") == "speech"]
    return out


def build_providers(players: list[dict], meta: dict, args, game_dir: Path) -> dict[str, Provider]:
    profiles = json.loads(PROVIDERS_PATH.read_text(encoding="utf-8"))
    providers: dict[str, Provider] = {}
    for p in players:
        name = p["name"]
        if args.replay:
            prov: Provider = ReplayProvider(name, Path(args.replay), strict=not args.loose_replay)
        elif args.mock:
            prov = MockProvider(name, seed=args.seed, model=f"mock-{meta[name]['profile']}")
        else:
            prov = build_provider(meta[name]["profile"], profiles, label=name, seed=args.seed)
        if args.record and not args.replay:
            prov = RecordingProvider(prov, game_dir / "cassette.jsonl")
        providers[name] = prov
    return providers


async def run_one(args, players, meta, games_dir: Path) -> Path:
    game_id = next_game_id(games_dir)
    game_dir = games_dir / game_id
    providers = build_providers(players, meta, args, game_dir)
    config = GameConfig(memory=args.memory, max_speeches=args.max_speeches)
    roles = json.loads((ROOT / "data" / "roles_pool.json").read_text(encoding="utf-8"))
    gm = GameMaster(players, providers, roles, config=config, seed=args.seed, game_id=game_id,
                    memory_dir=None if args.mock else MEMORY_DIR,
                    prior_speeches=prior_speeches(GAMES_DIR) if not args.mock else [], roster_meta=meta)
    result = await gm.run()
    write_game(result, game_dir)
    return game_dir


def summarize(game_dir: Path) -> str:
    manifest = json.loads((game_dir / "manifest.json").read_text(encoding="utf-8"))
    day = json.loads((game_dir / "day_result.json").read_text(encoding="utf-8"))
    vote = json.loads((game_dir / "vote_result.json").read_text(encoding="utf-8"))
    usage = manifest["harness"]["usage"]
    speeches = sum(1 for e in day["day_trace"] if e["type"] == "speech")
    calls = sum(u["calls"] for u in usage.values())
    tools = sum(u["tool_calls"] for u in usage.values())
    tokens = sum(u["prompt_tokens"] + u["completion_tokens"] for u in usage.values())
    return (f"{game_dir.name}: {manifest['outcome']} | executed {', '.join(vote['executed'])} | "
            f"{speeches} speeches | {calls} model calls, {tools} tool calls, ~{tokens} tokens")


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--roster", type=Path, default=DEFAULT_ROSTER)
    ap.add_argument("--games", type=int, default=1)
    ap.add_argument("--seed", type=int, default=None, help="default: random")
    ap.add_argument("--out", type=Path, default=None, help="games dir (default data/games)")
    ap.add_argument("--mock", action="store_true", help="use the offline MockProvider for every seat")
    ap.add_argument("--record", action="store_true", help="write cassette.jsonl next to the game")
    ap.add_argument("--replay", type=str, default=None, help="cassette.jsonl to replay (no network)")
    ap.add_argument("--loose-replay", action="store_true", help="do not fail when requests drift from the recording")
    ap.add_argument("--memory", choices=["off", "lessons"], default="off")
    ap.add_argument("--max-speeches", type=int, default=14)
    ap.add_argument("--post", action="store_true", help="run tag + zh translation phases afterwards")
    args = ap.parse_args(argv)

    load_dotenv(ROOT / ".env")
    players, meta = load_roster(args.roster)
    games_dir = args.out or GAMES_DIR
    games_dir.mkdir(parents=True, exist_ok=True)
    import random
    if args.seed is None and args.replay:
        recorded = Path(args.replay).parent / "manifest.json"
        if recorded.exists():
            args.seed = json.loads(recorded.read_text(encoding="utf-8"))["harness"]["seed"]
    base_seed = args.seed if args.seed is not None else random.SystemRandom().randint(1, 2**31)
    for i in range(args.games):
        args.seed = base_seed + i
        game_dir = asyncio.run(run_one(args, players, meta, games_dir))
        print(summarize(game_dir), flush=True)
        if args.post:
            import tag_phase
            import translate_zh_phase
            tag_phase.run_tag_phase(game_dir=game_dir)
            translate_zh_phase.run_translate_zh_phase(game_dir=game_dir)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
