#!/usr/bin/env bash
set -euo pipefail

allow_patterns=(
  ".gitignore"
  "LICENSE"
  "README.md"
  "bridge_agent.py"
  "cross_game_memory.py"
  "day_phase.py"
  "gm_night.py"
  "night_phase.py"
  "postgame_phase.py"
  "resolve_phase.py"
  "run_full_game.py"
  "state_manager.py"
  "tag_phase.py"
  "translate_phase.py"
  "translate_zh_phase.py"
  "data/current_game.json"
  "data/game_counter.json"
  "data/players.json"
  "data/classic_cast.json"
  "data/trpg_cast.json"
  "data/roles_pool.json"
  "data/games/"
  "data/rosters/"
  "docs/"
  "scripts/"
  ".env.example"
  "package.json"
  "package-lock.json"
  "tsconfig.json"
  "config/"
  "packages/"
  "games/"
  ".github/"
)

is_allowed() {
  local f="$1"
  for p in "${allow_patterns[@]}"; do
    if [[ "$f" == "$p" || "$f" == "$p"* ]]; then
      return 0
    fi
  done
  return 1
}

bad=0
while IFS= read -r f; do
  if ! is_allowed "$f"; then
    echo "[BLOCK] non-public-safe tracked file: $f"
    bad=1
  fi
done < <(git ls-files)

if [[ $bad -ne 0 ]]; then
  echo "Public check failed."
  exit 1
fi

echo "Public check passed."
