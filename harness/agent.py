"""Tools, the agent loop, and the trace recorder.

An ``Agent`` owns a persistent chat session for the whole game, a private
notebook, and a provider. The game master hands it an observation plus the
exact set of tools it may use *for this act* (capabilities are granted per
act, so a Villager simply never sees ``seer_inspect_player``). The agent then
loops: model -> tool call -> validated result -> model ... until it calls a
terminal tool (marked ``[ENDS TURN]``) or runs out of steps, in which case the
game master's fallback is applied and recorded as such.
"""
from __future__ import annotations

import asyncio
import json
import time
from dataclasses import dataclass, field
from typing import Any, Callable

from .providers import TERMINAL_MARK, Completion, Provider, ProviderError
from .schema import validate


class ToolRejected(Exception):
    """Raised by a handler to bounce the call back to the model with a reason."""


@dataclass
class Tool:
    name: str
    description: str
    parameters: dict
    handler: Callable[[dict], Any]
    terminal: bool = False

    def schema(self) -> dict:
        desc = f"{TERMINAL_MARK} {self.description}" if self.terminal else self.description
        return {"type": "function", "function": {"name": self.name, "description": desc, "parameters": self.parameters}}


@dataclass
class ActResult:
    tool: str | None
    value: Any
    steps: int
    fallback: bool = False
    error: str = ""
    thought: str = ""
    latency_ms: int = 0
    usage: dict = field(default_factory=dict)


class Tracer:
    """Append-only event log for every model call and tool call in a game."""

    def __init__(self):
        self.events: list[dict] = []
        self.started = time.perf_counter()
        self.phase = "setup"

    def emit(self, kind: str, agent: str | None = None, **data) -> dict:
        event = {"seq": len(self.events), "t_ms": round((time.perf_counter() - self.started) * 1000),
                 "phase": self.phase, "kind": kind}
        if agent:
            event["agent"] = agent
        event.update({k: v for k, v in data.items() if v is not None})
        self.events.append(event)
        return event


def _short(value: Any, limit: int = 400) -> Any:
    text = value if isinstance(value, str) else json.dumps(value, ensure_ascii=False)
    return text if len(text) <= limit else text[:limit] + "…"


class Agent:
    def __init__(self, player: dict, provider: Provider, tracer: Tracer, system_prompt: str,
                 max_context_chars: int = 60000):
        self.player = player
        self.name: str = player["name"]
        self.provider = provider
        self.tracer = tracer
        self.messages: list[dict] = [{"role": "system", "content": system_prompt}]
        self.notebook: list[str] = []
        self.suspicions: dict[str, int] = {}
        self.max_context_chars = max_context_chars
        self.usage = {"prompt_tokens": 0, "completion_tokens": 0, "cached_tokens": 0, "calls": 0, "tool_calls": 0}
        self.transcript: list[dict] = []   # every message ever sent to this agent (for leak tests)
        self._lock: asyncio.Lock | None = None   # created lazily inside the running loop (py3.9)

    # -- context management --------------------------------------------------
    def _compact(self) -> None:
        size = sum(len(json.dumps(m, ensure_ascii=False)) for m in self.messages)
        if size <= self.max_context_chars:
            return
        # Drop the oldest whole exchanges (cut only at user-message boundaries so
        # assistant tool_calls always keep their tool replies), then leave a note.
        user_idx = [i for i, m in enumerate(self.messages) if m["role"] == "user" and i > 1]
        keep_from = user_idx[len(user_idx) // 2] if len(user_idx) > 2 else None
        if keep_from is None:
            return
        dropped = keep_from - 1
        notes = "\n".join(f"- {n}" for n in self.notebook[-12:]) or "(empty)"
        self.messages = [self.messages[0], {"role": "user", "content":
                         f"[Context compacted: {dropped} older messages removed. Use review_transcript for the full "
                         f"public record.]\nYour notebook so far:\n{notes}"}] + self.messages[keep_from:]
        self.tracer.emit("context_compacted", self.name, dropped_messages=dropped)

    def _push(self, messages: list[dict], message: dict) -> None:
        self.transcript.append(message)
        # Merge consecutive user turns; some endpoints reject user,user sequences.
        if message["role"] == "user" and messages and messages[-1]["role"] == "user":
            messages[-1] = {"role": "user", "content": f"{messages[-1]['content']}\n\n{message['content']}"}
            return
        messages.append(message)

    # -- the loop ------------------------------------------------------------
    def observe(self, text: str) -> None:
        """Deliver information without asking for an action (no model call)."""
        self._push(self.messages, {"role": "user", "content": text})

    async def act(self, observation: str, tools: list[Tool], fallback: Callable[[], Any],
                  max_steps: int = 4, act_name: str = "act") -> ActResult:
        if self._lock is None:
            self._lock = asyncio.Lock()
        async with self._lock:
            return await self._act(observation, tools, fallback, max_steps, act_name)

    async def _act(self, observation, tools, fallback, max_steps, act_name) -> ActResult:
        self._compact()
        messages = self.messages
        self._push(messages, {"role": "user", "content": observation})
        by_name = {t.name: t for t in tools}
        terminal = [t for t in tools if t.terminal]
        total_latency, usage = 0, {"prompt_tokens": 0, "completion_tokens": 0, "cached_tokens": 0}
        reasoning = ""
        self.tracer.emit("act_start", self.name, act=act_name, tools=[t.name for t in tools])

        for step in range(max_steps):
            last = step == max_steps - 1
            offered = terminal if last and terminal else tools
            choice = "required" if last else "auto"
            try:
                completion: Completion = await asyncio.to_thread(
                    self.provider.complete, messages, [t.schema() for t in offered], choice)
            except ProviderError as e:
                self.tracer.emit("provider_error", self.name, act=act_name, error=_short(str(e)))
                return self._fallback(fallback, step, f"provider error: {e}", act_name, messages)
            total_latency += completion.latency_ms
            for k in usage:
                usage[k] += completion.usage.get(k, 0) or 0
                self.usage[k] += completion.usage.get(k, 0) or 0
            self.usage["calls"] += 1
            reasoning = completion.reasoning or reasoning
            self._push(messages, completion.message)
            self.tracer.emit("llm_call", self.name, act=act_name, step=step, model=completion.model,
                             latency_ms=completion.latency_ms, usage=completion.usage,
                             text=_short(completion.text, 300) if completion.text else None,
                             reasoning=_short(completion.reasoning, 600) if completion.reasoning else None,
                             tool_calls=[c.name for c in completion.tool_calls])

            if not completion.tool_calls:
                self._push(messages, {"role": "user", "content":
                           "Nobody can see plain-text replies. Act by calling exactly one of your tools."})
                continue

            done: ActResult | None = None
            for call in completion.tool_calls:
                if done is not None:
                    self._push(messages, {"role": "tool", "tool_call_id": call.id, "name": call.name,
                                          "content": json.dumps({"ok": False, "error": "ignored: your turn already ended"})})
                    continue
                ok, content, value = self._dispatch(call, by_name, offered)
                self.usage["tool_calls"] += 1
                self._push(messages, {"role": "tool", "tool_call_id": call.id, "name": call.name,
                                      "content": json.dumps(content, ensure_ascii=False)})
                self.tracer.emit("tool_call", self.name, act=act_name, step=step, tool=call.name,
                                 args=call.arguments if call.arguments is not None else _short(call.raw_arguments),
                                 ok=ok, result=_short(content.get("result", content.get("error", "")), 300))
                tool = by_name.get(call.name)
                if ok and tool is not None and tool.terminal:
                    thought = (call.arguments or {}).get("thought") or ""
                    done = ActResult(call.name, value, step + 1, thought=thought or reasoning,
                                     latency_ms=total_latency, usage=usage)
            if done is not None:
                self._finish(act_name, done)
                return done

        return self._fallback(fallback, max_steps, "step budget exhausted", act_name, messages,
                              total_latency, usage)

    def _dispatch(self, call, by_name: dict, offered: list[Tool]) -> tuple[bool, dict, Any]:
        tool = by_name.get(call.name)
        if tool is None or tool not in offered:
            names = ", ".join(t.name for t in offered)
            return False, {"ok": False, "error": f"tool '{call.name}' is not available right now. Available: {names}"}, None
        if call.arguments is None:
            return False, {"ok": False, "error": "arguments were not valid JSON"}, None
        problems = validate(call.arguments, tool.parameters)
        if problems:
            return False, {"ok": False, "error": "; ".join(problems[:5])}, None
        try:
            value = tool.handler(call.arguments)
        except ToolRejected as e:
            return False, {"ok": False, "error": str(e)}, None
        result = value if not tool.terminal else (value.get("ack") if isinstance(value, dict) and "ack" in value else "done")
        return True, {"ok": True, "result": result}, value

    def _finish(self, act_name: str, result: ActResult) -> None:
        self.tracer.emit("act_end", self.name, act=act_name, tool=result.tool, steps=result.steps,
                         latency_ms=result.latency_ms)

    def _fallback(self, fallback, steps, reason, act_name, messages, latency=0, usage=None) -> ActResult:
        value = fallback()
        self.tracer.emit("fallback", self.name, act=act_name, reason=_short(reason, 300), value=value)
        # Close any dangling tool_calls so the session stays API-valid.
        last = messages[-1] if messages else {}
        if last.get("role") == "assistant" and last.get("tool_calls"):
            for call in last["tool_calls"]:
                self._push(messages, {"role": "tool", "tool_call_id": call["id"], "name": call["function"]["name"],
                                      "content": json.dumps({"ok": False, "error": "turn ended by the moderator"})})
        self._push(messages, {"role": "user", "content": f"[{act_name}] The moderator ended your turn: {reason}."})
        return ActResult(None, value, steps, fallback=True, error=reason, latency_ms=latency, usage=usage or {})
