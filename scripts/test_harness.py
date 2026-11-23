#!/usr/bin/env python3
"""Tests for the agent harness (offline: mock / scripted / replay providers only)."""
from __future__ import annotations

import asyncio
import json
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from harness.agent import Agent, Tool, Tracer  # noqa: E402
from harness.gm import GameConfig, GameMaster, write_game  # noqa: E402
from harness.providers import (  # noqa: E402
    Completion, MockProvider, OpenAICompatProvider, Provider, ProviderError, RecordingProvider,
    ReplayDivergence, ReplayProvider, ToolCall,
)
from harness.schema import validate  # noqa: E402

PLAYERS = json.loads((ROOT / "data" / "players.json").read_text(encoding="utf-8"))
ROLES = json.loads((ROOT / "data" / "roles_pool.json").read_text(encoding="utf-8"))
NAMES = [p["name"] for p in PLAYERS]


def make_gm(providers: dict[str, Provider], seed: int = 3, **cfg) -> GameMaster:
    return GameMaster([dict(p) for p in PLAYERS], providers, ROLES, config=GameConfig(**cfg), seed=seed)


def mock_providers(seed: int = 3) -> dict[str, Provider]:
    return {n: MockProvider(n, seed=seed) for n in NAMES}


def tool_call(name: str, args: dict, i: int = 0) -> Completion:
    raw = json.dumps(args)
    return Completion(message={"role": "assistant", "content": None, "tool_calls": [
        {"id": f"c{i}", "type": "function", "function": {"name": name, "arguments": raw}}]},
        tool_calls=[ToolCall(f"c{i}", name, args, raw)])


class ScriptedProvider(Provider):
    def __init__(self, script):
        self.script, self.label, self.model, self.seen = list(script), "scripted", "scripted", []

    def complete(self, messages, tools, tool_choice="auto"):
        self.seen.append([t["function"]["name"] for t in tools])
        return self.script.pop(0)


class FailingProvider(Provider):
    label, model = "down", "down"

    def complete(self, messages, tools, tool_choice="auto"):
        raise ProviderError("endpoint unreachable")


class SchemaTests(unittest.TestCase):
    def test_validator(self):
        schema = {"type": "object", "properties": {
            "a": {"type": "integer", "minimum": 1, "maximum": 3},
            "b": {"type": ["string", "null"], "enum": ["x", None]},
            "c": {"type": "array", "items": {"type": "integer"}, "minItems": 2, "uniqueItems": True}},
            "required": ["a"], "additionalProperties": False}
        self.assertEqual(validate({"a": 2, "b": None, "c": [1, 2]}, schema), [])
        self.assertTrue(validate({"a": 5}, schema))
        self.assertTrue(validate({"a": True}, schema))           # bool is not an integer
        self.assertTrue(validate({"a": 1, "c": [1, 1]}, schema))
        self.assertTrue(validate({"a": 1, "zzz": 1}, schema))
        self.assertTrue(validate({}, schema))


class AgentLoopTests(unittest.TestCase):
    def _agent(self, provider):
        return Agent({"name": "Tester", "id": "1"}, provider, Tracer(), "system")

    def test_rejected_call_is_fed_back_and_retried(self):
        seen = []
        tool = Tool("speak", "say", {"type": "object", "properties": {"speech": {"type": "string", "maxLength": 10}},
                                     "required": ["speech"]}, lambda a: seen.append(a["speech"]) or {"ack": "ok"},
                    terminal=True)
        provider = ScriptedProvider([tool_call("speak", {"speech": "x" * 50}, 0), tool_call("speak", {"speech": "hi"}, 1)])
        agent = self._agent(provider)
        result = asyncio.run(agent.act("go", [tool], lambda: None, max_steps=3))
        self.assertEqual(result.tool, "speak")
        self.assertEqual(seen, ["hi"])
        tool_msgs = [m for m in agent.messages if m["role"] == "tool"]
        self.assertIn("too long", tool_msgs[0]["content"])

    def test_unoffered_tool_is_refused(self):
        end = Tool("end", "end", {"type": "object", "properties": {}}, lambda a: {"ack": "ok"}, terminal=True)
        provider = ScriptedProvider([tool_call("seer_inspect_player", {"target": "X"}, 0), tool_call("end", {}, 1)])
        agent = self._agent(provider)
        result = asyncio.run(agent.act("go", [end], lambda: None, max_steps=3))
        self.assertEqual(result.tool, "end")
        self.assertIn("not available", [m for m in agent.messages if m["role"] == "tool"][0]["content"])

    def test_last_step_offers_only_terminal_tools(self):
        info = Tool("look", "look", {"type": "object", "properties": {}}, lambda a: "seen")
        end = Tool("end", "end", {"type": "object", "properties": {}}, lambda a: {"ack": "ok"}, terminal=True)
        provider = ScriptedProvider([tool_call("look", {}, 0), tool_call("end", {}, 1)])
        asyncio.run(self._agent(provider).act("go", [info, end], lambda: None, max_steps=2))
        self.assertEqual(provider.seen, [["look", "end"], ["end"]])

    def test_budget_exhaustion_falls_back(self):
        info = Tool("look", "look", {"type": "object", "properties": {}}, lambda a: "seen")
        provider = ScriptedProvider([tool_call("look", {}, i) for i in range(3)])
        result = asyncio.run(self._agent(provider).act("go", [info], lambda: "default", max_steps=3))
        self.assertTrue(result.fallback)
        self.assertEqual(result.value, "default")


class ProviderParsingTests(unittest.TestCase):
    def test_native_tool_calls(self):
        p = OpenAICompatProvider("http://x", "k", "m")
        p._post = lambda body: {"model": "m", "usage": {"prompt_tokens": 10, "completion_tokens": 2},
                                "choices": [{"message": {"content": None, "tool_calls": [
                                    {"id": "a", "type": "function", "function": {"name": "speak", "arguments": "{\"speech\": \"hi\"}"}}]}}]}
        c = p.complete([{"role": "user", "content": "go"}], [])
        self.assertEqual((c.tool_calls[0].name, c.tool_calls[0].arguments), ("speak", {"speech": "hi"}))

    def test_json_mode(self):
        p = OpenAICompatProvider("http://x", "k", "m", tool_mode="json")
        captured = {}

        def fake_post(body):
            captured.update(body)
            return {"choices": [{"message": {"content": "```json\n{\"tool\": \"speak\", \"args\": {\"speech\": \"hi\"}}\n```"}}]}
        p._post = fake_post
        tools = [Tool("speak", "say", {"type": "object", "properties": {}}, lambda a: None).schema()]
        history = [{"role": "user", "content": "go"},
                   {"role": "assistant", "content": None, "tool_calls": [{"id": "z", "type": "function",
                    "function": {"name": "look", "arguments": "{}"}}]},
                   {"role": "tool", "tool_call_id": "z", "name": "look", "content": "{\"ok\": true}"}]
        c = p.complete(history, tools)
        self.assertNotIn("tools", captured)
        self.assertTrue(all(m["role"] != "tool" for m in captured["messages"]))
        self.assertEqual(c.tool_calls[0].arguments, {"speech": "hi"})
        self.assertEqual(c.message["tool_calls"][0]["function"]["name"], "speak")

    def test_reasoning_not_sent_back_by_default(self):
        p = OpenAICompatProvider("http://x", "k", "m")
        cleaned = p._clean_history([{"role": "assistant", "content": "a", "reasoning_content": "secret"}])
        self.assertNotIn("reasoning_content", cleaned[0])


class GameTests(unittest.TestCase):
    def test_full_mock_game_writes_ui_schema(self):
        gm = make_gm(mock_providers())
        result = asyncio.run(gm.run())
        with tempfile.TemporaryDirectory() as tmp:
            write_game(result, Path(tmp) / "g")
            for name in ("manifest.json", "night_result.json", "day_result.json", "vote_result.json",
                         "resolve_result.json", "postgame_result.json", "agent_trace.json", "chat_history.md"):
                self.assertTrue((Path(tmp) / "g" / name).exists(), name)
        self.assertEqual(len(result["vote"]["votes"]), 6)
        self.assertIn(result["resolve"]["outcome"], {"village_win", "werewolf_win", "tanner_win",
                                                     "village_win_no_wolf", "no_team_win"})
        speeches = [e for e in result["day"]["day_trace"] if e["type"] == "speech"]
        self.assertTrue(speeches)
        for e in speeches:
            for key in ("player_name", "speech", "target", "reply_to", "stance", "claimed_role", "suspicions", "bid"):
                self.assertIn(key, e)
            self.assertNotIn(e["player_name"], e["suspicions"] or {})
        self.assertTrue(all(len(q["quote"]) > 0 for rows in result["postgame"]["interviews"].values() for q in rows))

    def test_night_tools_only_go_to_role_holders(self):
        gm = make_gm(mock_providers(), seed=5)
        asyncio.run(gm.run_night())
        night_tools = {"peek_center_card", "seer_inspect_player", "seer_inspect_center", "robber_rob", "troublemaker_swap"}
        for e in gm.tracer.events:
            if e["kind"] == "act_start":
                role = gm.by_name[e["agent"]]["initial_role"]
                granted = set(e["tools"]) & night_tools
                if role in ("Villager", "Tanner", "Minion", "Insomniac"):
                    self.assertFalse(granted, (e["agent"], role, granted))

    def test_private_information_does_not_leak(self):
        gm = make_gm(mock_providers(), seed=9)
        canaries = {n: f"CANARY-{i}-{n.split()[-1].upper()}" for i, n in enumerate(gm.names)}
        for n, c in canaries.items():
            gm.by_name[n]["night_memory"].append(f"Secret token {c}.")

        async def until_vote():
            await gm.run_night()
            await gm.run_day()
            await gm.run_vote()
        asyncio.run(until_vote())
        for n, agent in gm.agents.items():
            seen = json.dumps(agent.transcript, ensure_ascii=False)
            self.assertIn(canaries[n], seen)
            for other, canary in canaries.items():
                if other != n:
                    self.assertNotIn(canary, seen, f"{other}'s private memory leaked to {n}")
            role = gm.by_name[n]["initial_role"]
            if role not in ("Seer", "Werewolf"):
                self.assertNotIn("center card", seen.replace("center cards", ""),
                                 f"center-card result leaked to {n} ({role})")

    def test_record_then_strict_replay_is_identical(self):
        with tempfile.TemporaryDirectory() as tmp:
            cassette = Path(tmp) / "cassette.jsonl"
            first = asyncio.run(make_gm({n: RecordingProvider(MockProvider(n, seed=4), cassette) for n in NAMES}, seed=11).run())
            replay = asyncio.run(make_gm({n: ReplayProvider(n, cassette) for n in NAMES}, seed=11).run())
            self.assertEqual([e.get("speech") for e in first["day"]["day_trace"]],
                             [e.get("speech") for e in replay["day"]["day_trace"]])
            self.assertEqual(first["vote"]["votes"], replay["vote"]["votes"])
            self.assertEqual(first["resolve"]["outcome"], replay["resolve"]["outcome"])
            with self.assertRaises(ReplayDivergence):   # a different deal must not silently replay
                asyncio.run(make_gm({n: ReplayProvider(n, cassette) for n in NAMES}, seed=12).run())

    def test_dead_endpoint_still_finishes_with_marked_fallbacks(self):
        result = asyncio.run(make_gm({n: FailingProvider() for n in NAMES}).run())
        self.assertTrue(all(e["source"] == "fallback" for e in result["vote"]["vote_trace"]))
        self.assertTrue(any(e["kind"] == "provider_error" for e in result["agent_trace"]["events"]))
        self.assertEqual(len(result["vote"]["votes"]), 6)

    def test_duplicate_speech_is_rejected(self):
        old = "I am the Seer and I looked at the Prosecutor, who is a Werewolf, believe me."
        gm = GameMaster([dict(p) for p in PLAYERS], mock_providers(), ROLES, seed=3, prior_speeches=[old])
        box: dict = {}
        speak = [t for t in gm._speak_tools(NAMES[0], box) if t.name == "speak"][0]
        args = {"speech": old.upper(), "target": None, "reply_to": None, "stance": None, "claimed_role": None,
                "suspicions": {n: 50 for n in NAMES[1:]}, "thought": "t"}
        from harness.agent import ToolRejected
        with self.assertRaises(ToolRejected):
            speak.handler(args)
        speak.handler({**args, "speech": "Fresh words about the Robber claim nobody has addressed yet."})
        self.assertEqual(box["action"], "speak")


if __name__ == "__main__":
    unittest.main(verbosity=2)
