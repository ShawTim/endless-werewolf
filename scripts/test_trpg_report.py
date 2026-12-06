#!/usr/bin/env python3
import copy
import json
import tempfile
import unittest
from pathlib import Path

from build_pages import build_index
from trpg_report import validate_trpg_report


def sample_report():
    return {
        "adventure": {
            "title": "The Sunken Observatory",
            "title_zh": "沉沒星象台",
            "premise": "Three adventurers descend into a half-flooded tidal observatory.",
            "premise_zh": "三位冒險者潛入半淹的潮汐星象台。",
        },
        "gm": "The Chronicler",
        "players": ["The Chronicler", "The Warden", "The Archivist", "The Lockpick"],
        "party_start": [
            {"name": "The Warden", "hp": 14, "maxHp": 14, "stats": {"might": 3, "mind": 0, "shadow": 1}, "items": ["Brass Lantern", "Iron Crowbar"]},
            {"name": "The Archivist", "hp": 10, "maxHp": 10, "stats": {"might": -1, "mind": 3, "shadow": 1}, "items": ["Star Chart", "Silver Chalk"]},
            {"name": "The Lockpick", "hp": 11, "maxHp": 11, "stats": {"might": 0, "mind": 1, "shadow": 3}, "items": ["Brass Lockpicks", "Smoke Vial"]},
        ],
        "party_end": [
            {"name": "The Warden", "hp": 11, "maxHp": 14, "stats": {"might": 3, "mind": 0, "shadow": 1}, "items": ["Brass Lantern", "Iron Crowbar", "Brass Astrolabe Key"]},
            {"name": "The Archivist", "hp": 10, "maxHp": 10, "stats": {"might": -1, "mind": 3, "shadow": 1}, "items": ["Star Chart", "Silver Chalk"]},
            {"name": "The Lockpick", "hp": 11, "maxHp": 11, "stats": {"might": 0, "mind": 1, "shadow": 3}, "items": ["Brass Lockpicks", "Smoke Vial"]},
        ],
        "scenes": [
            {
                "scene": 1,
                "title": "The Flooded Stair",
                "title_zh": "淹水石階",
                "location": "Observatory Threshold",
                "location_zh": "星象台入口",
                "narration": "Cold seawater laps at the marble steps.",
                "narration_zh": "冰冷海水拍打大理石階。",
                "image_prompt": "Flooded marble observatory stair under lantern light, no text",
                "image_path": "scenes/scene_01.svg",
                "actions": [
                    {
                        "speaker": "The Warden",
                        "intent": "Pry the tide-gate",
                        "stat": "might",
                        "used_item": "Iron Crowbar",
                        "speech": "Hold the lantern steady.",
                        "zh": "幫我穩住提燈。",
                    }
                ],
                "rolls": [
                    {
                        "player": "The Warden",
                        "stat": "might",
                        "d20": 14,
                        "modifier": 3,
                        "total": 17,
                        "dc": 13,
                        "success": True,
                        "crit": None,
                        "reason": "Pry the jammed gear",
                        "reason_zh": "撬開卡死的齒輪",
                    }
                ],
                "state_changes": [
                    {
                        "player": "The Warden",
                        "hp_delta": -3,
                        "hp_after": 11,
                        "add_item": "Brass Astrolabe Key",
                        "note": "A cold surge hits while retrieving the key.",
                        "note_zh": "取鑰匙時遭冰冷湧浪撞擊。",
                    }
                ],
                "outcome": "The gate groans open.",
                "outcome_zh": "閘門緩緩開啟。",
            }
        ],
        "ending": "victory",
    }


class TestTrpgReport(unittest.TestCase):
    def test_valid_report(self):
        validate_trpg_report(sample_report())

    def test_rejects_bad_roll_math(self):
        rep = sample_report()
        rep["scenes"][0]["rolls"][0]["total"] = 99
        with self.assertRaises(ValueError):
            validate_trpg_report(rep)

    def test_rejects_unsafe_image_path(self):
        for bad in ("../escape.png", "/etc/passwd.png", "scenes/bad.html", "scenes/../x.svg"):
            rep = sample_report()
            rep["scenes"][0]["image_path"] = bad
            with self.assertRaises(ValueError):
                validate_trpg_report(rep)

    def test_rejects_leaked_secret_field(self):
        rep = sample_report()
        rep["party_start"][0]["secret"] = "Private hook"
        with self.assertRaises(ValueError):
            validate_trpg_report(rep)

    def test_build_pages_publishes_only_report_and_scene_images(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            archive = root / "archive"
            site = root / "site"
            gdir = archive / "trpg_000001"
            (gdir / "scenes").mkdir(parents=True)
            rep = sample_report()
            (gdir / "trpg_report.json").write_text(json.dumps(rep), encoding="utf-8")
            (gdir / "manifest.json").write_text(json.dumps({
                "game_id": "trpg_000001",
                "status": "completed",
                "harness": {"game": "trpg", "seed": 7, "scenes": 1, "image_hook": True},
            }), encoding="utf-8")
            (gdir / "scenes" / "scene_01.svg").write_text("<svg></svg>", encoding="utf-8")
            # Private artifacts & unsafe scene files must never be copied
            (gdir / "record.json").write_text('{"secret":"nope"}', encoding="utf-8")
            (gdir / "events.jsonl").write_text('{"kind":"info"}\n', encoding="utf-8")
            (gdir / "cassette.jsonl").write_text('{"raw":"nope"}\n', encoding="utf-8")
            (gdir / "scenes" / "evil.html").write_text("<script>alert(1)</script>", encoding="utf-8")

            index_path = build_index(archive, site)
            idx = json.loads(index_path.read_text(encoding="utf-8"))
            self.assertEqual(len(idx["games"]), 1)
            row = idx["games"][0]
            self.assertEqual(row["game_id"], "trpg_000001")
            self.assertEqual(row["game"], "trpg")
            self.assertEqual(row["ending"], "victory")
            self.assertEqual(row["scenes"], 1)

            pub_dir = site / "data" / "games" / "trpg_000001"
            self.assertTrue((pub_dir / "trpg_report.json").is_file())
            self.assertTrue((pub_dir / "scenes" / "scene_01.svg").is_file())
            self.assertFalse((pub_dir / "record.json").exists())
            self.assertFalse((pub_dir / "events.jsonl").exists())
            self.assertFalse((pub_dir / "cassette.jsonl").exists())
            self.assertFalse((pub_dir / "scenes" / "evil.html").exists())
            self.assertTrue((site / "trpg_cast.json").is_file())


if __name__ == "__main__":
    unittest.main()
