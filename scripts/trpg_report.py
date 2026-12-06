"""Validate public TRPG chronicle reports before publishing."""
import re

VALID_STATS = {"might", "mind", "shadow"}
VALID_ENDINGS = {"victory", "defeat", "cliffhanger"}
VALID_CRITS = {None, "success", "fail"}
SAFE_IMAGE_RE = re.compile(r"^scenes/[A-Za-z0-9_.-]+\.(?:webp|png|jpe?g|svg)$")
TOP_KEYS = {"adventure", "gm", "players", "party_start", "party_end", "scenes", "ending"}
OPTIONAL_TOP_KEYS = {"models"}
SCENE_KEYS = {
    "scene", "title", "title_zh", "location", "location_zh",
    "narration", "narration_zh", "image_prompt", "image_path",
    "actions", "rolls", "state_changes", "outcome", "outcome_zh",
}


def _check_str(val, label: str, non_empty: bool = True):
    if not isinstance(val, str) or (non_empty and not val.strip()):
        raise ValueError(f"{label} must be a {'non-empty ' if non_empty else ''}string")


def _check_party(party, label: str, expected_names: set[str]):
    if not isinstance(party, list) or len(party) != len(expected_names):
        raise ValueError(f"{label} must list all {len(expected_names)} adventurers")
    seen = set()
    for i, m in enumerate(party):
        if not isinstance(m, dict):
            raise ValueError(f"{label}[{i}] must be an object")
        name = m.get("name")
        if name not in expected_names or name in seen:
            raise ValueError(f"{label}[{i}] invalid or duplicate adventurer {name!r}")
        seen.add(name)
        hp, max_hp = m.get("hp"), m.get("maxHp")
        if type(max_hp) is not int or max_hp < 1:
            raise ValueError(f"{label}[{i}].maxHp must be a positive int")
        if type(hp) is not int or not (0 <= hp <= max_hp):
            raise ValueError(f"{label}[{i}].hp out of range 0..{max_hp}")
        stats = m.get("stats")
        if not isinstance(stats, dict) or set(stats) != VALID_STATS:
            raise ValueError(f"{label}[{i}].stats must have keys {sorted(VALID_STATS)}")
        for k, v in stats.items():
            if type(v) is not int or not (-10 <= v <= 10):
                raise ValueError(f"{label}[{i}].stats.{k} out of range")
        items = m.get("items")
        if not isinstance(items, list) or not all(isinstance(x, str) and x.strip() for x in items):
            raise ValueError(f"{label}[{i}].items must be a list of non-empty strings")
        if "secret" in m:
            raise ValueError(f"{label}[{i}] must not expose private adventurer secrets")


def validate_trpg_report(r: dict):
    """Ensure a public TRPG chronicle has valid structure, math, and zero private leakage."""
    if not isinstance(r, dict) or not TOP_KEYS.issubset(r) or not set(r).issubset(TOP_KEYS | OPTIONAL_TOP_KEYS):
        raise ValueError(f"trpg_report top keys mismatch: {sorted(r) if isinstance(r, dict) else type(r)}")

    adv = r["adventure"]
    if not isinstance(adv, dict):
        raise ValueError("adventure must be an object")
    for k in ("title", "title_zh", "premise", "premise_zh"):
        _check_str(adv.get(k), f"adventure.{k}")

    gm = r["gm"]
    _check_str(gm, "gm")
    players = r["players"]
    if not isinstance(players, list) or len(players) != 4 or len(set(players)) != 4 or players[0] != gm:
        raise ValueError("players must list 4 unique names with gm first")
    party_names = set(players[1:])
    if "models" in r:
        models = r["models"]
        if not isinstance(models, dict) or not set(models).issubset(set(players)):
            raise ValueError("models must map valid player names to model strings")
        for k, v in models.items():
            _check_str(v, f"models.{k}")

    _check_party(r["party_start"], "party_start", party_names)
    _check_party(r["party_end"], "party_end", party_names)

    if r["ending"] not in VALID_ENDINGS:
        raise ValueError(f"invalid ending {r['ending']!r}")

    scenes = r["scenes"]
    if not isinstance(scenes, list) or not (1 <= len(scenes) <= 8):
        raise ValueError("scenes must contain 1..8 scenes")

    for idx, sc in enumerate(scenes, start=1):
        if not isinstance(sc, dict):
            raise ValueError(f"scenes[{idx - 1}] must be an object")
        extra = set(sc) - SCENE_KEYS
        if extra:
            raise ValueError(f"scenes[{idx - 1}] has unexpected keys: {sorted(extra)}")
        if sc.get("scene") != idx:
            raise ValueError(f"scenes[{idx - 1}].scene must be {idx}")
        for k in ("title", "location", "narration", "image_prompt", "outcome"):
            _check_str(sc.get(k), f"scene {idx}.{k}")
        for k in ("title_zh", "location_zh", "narration_zh", "outcome_zh"):
            if k in sc and sc[k] is not None:
                _check_str(sc[k], f"scene {idx}.{k}")
        if "image_path" in sc and sc["image_path"] is not None:
            img = sc["image_path"]
            if not isinstance(img, str) or ".." in img or not SAFE_IMAGE_RE.fullmatch(img):
                raise ValueError(f"scene {idx}.image_path unsafe: {img!r}")

        actions = sc.get("actions")
        if not isinstance(actions, list):
            raise ValueError(f"scene {idx}.actions must be a list")
        for a_i, act in enumerate(actions):
            if not isinstance(act, dict):
                raise ValueError(f"scene {idx}.actions[{a_i}] must be an object")
            if act.get("speaker") not in party_names:
                raise ValueError(f"scene {idx}.actions[{a_i}].speaker invalid")
            if act.get("stat") not in VALID_STATS:
                raise ValueError(f"scene {idx}.actions[{a_i}].stat invalid")
            _check_str(act.get("intent"), f"scene {idx}.actions[{a_i}].intent")
            _check_str(act.get("speech"), f"scene {idx}.actions[{a_i}].speech")
            if "used_item" in act and act["used_item"] is not None:
                _check_str(act["used_item"], f"scene {idx}.actions[{a_i}].used_item")

        rolls = sc.get("rolls")
        if not isinstance(rolls, list):
            raise ValueError(f"scene {idx}.rolls must be a list")
        for r_i, rl in enumerate(rolls):
            if not isinstance(rl, dict):
                raise ValueError(f"scene {idx}.rolls[{r_i}] must be an object")
            if rl.get("player") not in party_names:
                raise ValueError(f"scene {idx}.rolls[{r_i}].player invalid")
            if rl.get("stat") not in VALID_STATS:
                raise ValueError(f"scene {idx}.rolls[{r_i}].stat invalid")
            d20, mod, total, dc = rl.get("d20"), rl.get("modifier"), rl.get("total"), rl.get("dc")
            if type(d20) is not int or not (1 <= d20 <= 20):
                raise ValueError(f"scene {idx}.rolls[{r_i}].d20 out of 1..20")
            if type(mod) is not int or type(total) is not int or total != d20 + mod:
                raise ValueError(f"scene {idx}.rolls[{r_i}] total != d20 + modifier")
            if type(dc) is not int or not (5 <= dc <= 20):
                raise ValueError(f"scene {idx}.rolls[{r_i}].dc out of 5..20")
            if type(rl.get("success")) is not bool:
                raise ValueError(f"scene {idx}.rolls[{r_i}].success must be bool")
            if rl.get("crit") not in VALID_CRITS:
                raise ValueError(f"scene {idx}.rolls[{r_i}].crit invalid")
            _check_str(rl.get("reason"), f"scene {idx}.rolls[{r_i}].reason")

        changes = sc.get("state_changes")
        if not isinstance(changes, list):
            raise ValueError(f"scene {idx}.state_changes must be a list")
        for c_i, ch in enumerate(changes):
            if not isinstance(ch, dict):
                raise ValueError(f"scene {idx}.state_changes[{c_i}] must be an object")
            if ch.get("player") not in party_names:
                raise ValueError(f"scene {idx}.state_changes[{c_i}].player invalid")
            if type(ch.get("hp_delta")) is not int or type(ch.get("hp_after")) is not int or ch["hp_after"] < 0:
                raise ValueError(f"scene {idx}.state_changes[{c_i}] invalid hp values")
            _check_str(ch.get("note"), f"scene {idx}.state_changes[{c_i}].note")
