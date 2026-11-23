"""LLM providers for the agent harness.

Every provider speaks the same internal protocol: OpenAI-style chat messages
in, a ``Completion`` out (assistant message + parsed tool calls + usage).

* ``OpenAICompatProvider``  any /chat/completions endpoint (DeepSeek, Gemini's
  OpenAI-compatible endpoint, vLLM, OpenRouter...). Two tool modes:
    - ``native``: real function calling (``tools`` / ``tool_calls``)
    - ``json``:   for endpoints without function calling; tools are described
                  in the prompt and the model replies {"tool": .., "args": ..}
* ``MockProvider``    deterministic, schema-driven fake agent for offline runs.
* ``RecordingProvider`` / ``ReplayProvider``  cassette record & replay, so a
  whole game can be re-run byte-for-byte without network access.

Standard library only (urllib) so it runs on a stock Python 3.9.
"""
from __future__ import annotations

import hashlib
import json
import os
import random
import re
import time
import urllib.error
import urllib.request
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

TERMINAL_MARK = "[ENDS TURN]"


class ProviderError(RuntimeError):
    pass


@dataclass
class ToolCall:
    id: str
    name: str
    arguments: dict | None          # None when the model sent unparsable JSON
    raw_arguments: str = ""

    def to_dict(self) -> dict:
        return {"id": self.id, "name": self.name, "arguments": self.arguments, "raw_arguments": self.raw_arguments}

    @classmethod
    def from_dict(cls, d: dict) -> "ToolCall":
        return cls(d["id"], d["name"], d.get("arguments"), d.get("raw_arguments", ""))


@dataclass
class Completion:
    message: dict                   # assistant message to append to history
    tool_calls: list[ToolCall] = field(default_factory=list)
    text: str = ""
    reasoning: str = ""
    usage: dict = field(default_factory=dict)
    latency_ms: int = 0
    model: str = ""

    def to_dict(self) -> dict:
        return {
            "message": self.message, "tool_calls": [t.to_dict() for t in self.tool_calls],
            "text": self.text, "reasoning": self.reasoning, "usage": self.usage,
            "latency_ms": self.latency_ms, "model": self.model,
        }

    @classmethod
    def from_dict(cls, d: dict) -> "Completion":
        return cls(
            message=d["message"], tool_calls=[ToolCall.from_dict(t) for t in d.get("tool_calls", [])],
            text=d.get("text", ""), reasoning=d.get("reasoning", ""), usage=d.get("usage", {}),
            latency_ms=d.get("latency_ms", 0), model=d.get("model", ""),
        )


def messages_digest(messages: list[dict], tools: list[dict] | None) -> str:
    blob = json.dumps({"m": messages, "t": [t["function"]["name"] for t in tools or []]}, sort_keys=True, ensure_ascii=False)
    return hashlib.sha256(blob.encode("utf-8")).hexdigest()[:16]


def _parse_args(raw: Any) -> dict | None:
    if isinstance(raw, dict):
        return raw
    if not isinstance(raw, str) or not raw.strip():
        return {}
    try:
        parsed = json.loads(raw)
    except json.JSONDecodeError:
        return None
    return parsed if isinstance(parsed, dict) else None


def _extract_json_object(text: str) -> dict | None:
    text = (text or "").strip()
    text = re.sub(r"^```(?:json)?\s*|\s*```$", "", text)
    try:
        obj = json.loads(text)
        return obj if isinstance(obj, dict) else None
    except json.JSONDecodeError:
        pass
    start, end = text.find("{"), text.rfind("}")
    if start != -1 and end > start:
        try:
            obj = json.loads(text[start:end + 1])
            return obj if isinstance(obj, dict) else None
        except json.JSONDecodeError:
            return None
    return None


class Provider:
    label: str = ""
    model: str = ""

    def complete(self, messages: list[dict], tools: list[dict], tool_choice: str = "auto") -> Completion:
        raise NotImplementedError


# ---------------------------------------------------------------------------
# OpenAI-compatible HTTP provider
# ---------------------------------------------------------------------------

class OpenAICompatProvider(Provider):
    def __init__(self, base_url: str, api_key: str, model: str, label: str = "", tool_mode: str = "native",
                 temperature: float | None = 0.9, max_tokens: int | None = 1200, timeout: float = 120,
                 max_retries: int = 4, extra_body: dict | None = None, send_reasoning_back: bool = False):
        if not base_url or not api_key or not model:
            raise ProviderError(f"provider {label or model!r} needs base_url, api_key and model")
        self.base_url = base_url.rstrip("/")
        self.api_key = api_key
        self.model = model
        self.label = label
        self.tool_mode = tool_mode
        self.temperature = temperature
        self.max_tokens = max_tokens
        self.timeout = timeout
        self.max_retries = max_retries
        self.extra_body = extra_body or {}
        self.send_reasoning_back = send_reasoning_back

    # -- transport ---------------------------------------------------------
    def _post(self, body: dict) -> dict:
        url = self.base_url + "/chat/completions"
        data = json.dumps(body, ensure_ascii=False).encode("utf-8")
        last_err: Exception | None = None
        for attempt in range(self.max_retries):
            req = urllib.request.Request(url, data=data, method="POST", headers={
                "Content-Type": "application/json",
                "Authorization": f"Bearer {self.api_key}",
            })
            try:
                with urllib.request.urlopen(req, timeout=self.timeout) as resp:
                    return json.loads(resp.read().decode("utf-8"))
            except urllib.error.HTTPError as e:
                detail = e.read().decode("utf-8", "replace")[:500]
                last_err = ProviderError(f"HTTP {e.code} from {self.label or self.model}: {detail}")
                if e.code not in (408, 409, 429, 500, 502, 503, 504):
                    raise last_err
            except (urllib.error.URLError, TimeoutError, ConnectionError) as e:
                last_err = ProviderError(f"network error from {self.label or self.model}: {e}")
            time.sleep(min(30, 2 ** attempt + random.random()))
        raise last_err or ProviderError("request failed")

    # -- message shaping ---------------------------------------------------
    def _clean_history(self, messages: list[dict]) -> list[dict]:
        out = []
        for m in messages:
            m = {k: v for k, v in m.items() if v is not None and not k.startswith("_")}
            if not self.send_reasoning_back:
                m.pop("reasoning_content", None)
            out.append(m)
        return out

    def _json_mode_history(self, messages: list[dict], tools: list[dict], tool_choice: str) -> list[dict]:
        """Flatten tool traffic into plain text for endpoints without function calling."""
        lines = ["You act ONLY by calling tools. Available tools:"]
        for t in tools:
            fn = t["function"]
            lines.append(f"- {fn['name']}: {fn['description']}\n  args schema: {json.dumps(fn['parameters'], ensure_ascii=False)}")
        lines.append('Reply with exactly ONE JSON object and nothing else: {"tool": "<tool name>", "args": {...}}')
        if tool_choice == "required":
            lines.append("You MUST call one of the tools now.")
        out: list[dict] = []
        for m in self._clean_history(messages):
            if m["role"] == "assistant" and m.get("tool_calls"):
                call = m["tool_calls"][0]["function"]
                out.append({"role": "assistant", "content": json.dumps(
                    {"tool": call["name"], "args": _parse_args(call["arguments"]) or {}}, ensure_ascii=False)})
            elif m["role"] == "tool":
                out.append({"role": "user", "content": f"TOOL RESULT ({m.get('name', 'tool')}):\n{m['content']}"})
            else:
                out.append({"role": m["role"], "content": m.get("content") or ""})
        out.append({"role": "system", "content": "\n".join(lines)})
        return out

    def complete(self, messages: list[dict], tools: list[dict], tool_choice: str = "auto") -> Completion:
        body: dict[str, Any] = {"model": self.model}
        if self.temperature is not None:
            body["temperature"] = self.temperature
        if self.max_tokens:
            body["max_tokens"] = self.max_tokens
        if self.tool_mode == "native":
            body["messages"] = self._clean_history(messages)
            if tools:
                body["tools"] = tools
                body["tool_choice"] = tool_choice
        else:
            body["messages"] = self._json_mode_history(messages, tools, tool_choice)
        body.update(self.extra_body)

        started = time.perf_counter()
        payload = self._post(body)
        latency = round((time.perf_counter() - started) * 1000)
        try:
            msg = payload["choices"][0]["message"]
        except (KeyError, IndexError, TypeError):
            raise ProviderError(f"unexpected response shape: {json.dumps(payload)[:300]}")

        text = msg.get("content") or ""
        reasoning = msg.get("reasoning_content") or msg.get("reasoning") or ""
        calls: list[ToolCall] = []
        if self.tool_mode == "native":
            for i, tc in enumerate(msg.get("tool_calls") or []):
                fn = tc.get("function") or {}
                raw = fn.get("arguments", "")
                calls.append(ToolCall(tc.get("id") or f"call_{i}", fn.get("name", ""), _parse_args(raw),
                                      raw if isinstance(raw, str) else json.dumps(raw)))
            message = {"role": "assistant", "content": text or None}
            if msg.get("tool_calls"):
                message["tool_calls"] = msg["tool_calls"]
        else:
            obj = _extract_json_object(text)
            message = {"role": "assistant", "content": text}
            if obj and isinstance(obj.get("tool"), str):
                args = obj.get("args") if isinstance(obj.get("args"), dict) else {}
                call_id = "json_" + hashlib.md5(text.encode("utf-8")).hexdigest()[:8]
                calls.append(ToolCall(call_id, obj["tool"], args, json.dumps(args, ensure_ascii=False)))
                message = {"role": "assistant", "content": None, "tool_calls": [{
                    "id": call_id, "type": "function",
                    "function": {"name": obj["tool"], "arguments": json.dumps(args, ensure_ascii=False)}}]}
        if reasoning:
            message["reasoning_content"] = reasoning
        usage = payload.get("usage") or {}
        return Completion(message=message, tool_calls=calls, text=text, reasoning=reasoning, usage={
            "prompt_tokens": usage.get("prompt_tokens", 0),
            "completion_tokens": usage.get("completion_tokens", 0),
            "cached_tokens": (usage.get("prompt_cache_hit_tokens")
                              or (usage.get("prompt_tokens_details") or {}).get("cached_tokens") or 0),
        }, latency_ms=latency, model=payload.get("model") or self.model)


# ---------------------------------------------------------------------------
# Mock provider: a deterministic, schema-driven fake agent
# ---------------------------------------------------------------------------

_INFO_TOOL_PREFERENCE = ("claims_board", "review_transcript", "notebook_write", "my_private_info")
_TERMINAL_PREFERENCE = {"speak": 0.8, "raise_hand": 0.75}
_PROSE_KEYS = {"speech", "quote", "text", "thought", "intent", "lesson", "reason", "note"}
_MOCK_WORDS = ("night table card claim seer robber swap vote doubt story timeline quiet loud trust wolf "
               "village center minion tanner pressure alibi contradiction hunch evidence bluff motive "
               "silence accusation defense answer question pattern risk odds gut theory record").split()


class MockProvider(Provider):
    """Behaves like a (dull but well-formed) agent: sometimes uses an info tool,
    then ends its turn with schema-valid arguments. Fully deterministic."""

    def __init__(self, label: str, seed: int = 0, model: str = "mock"):
        self.label = label
        self.model = model
        self.calls = 0
        self.rng = random.Random(f"{seed}:{label}")

    def _value(self, key: str, schema: dict) -> Any:
        rng = self.rng
        types = schema.get("type")
        types = types if isinstance(types, list) else [types]
        if "enum" in schema:
            options = [o for o in schema["enum"] if o is not None] or schema["enum"]
            return rng.choice(options)
        if "object" in types:
            props = schema.get("properties", {})
            return {k: self._value(k, v) for k, v in props.items()
                    if k in schema.get("required", []) or rng.random() < 0.6}
        if "array" in types:
            items = schema.get("items", {})
            n = schema.get("minItems", 1)
            pool = list(items.get("enum", []))
            if pool and schema.get("uniqueItems"):
                return rng.sample(pool, n)
            return [self._value(key, items) for _ in range(n)]
        if "integer" in types:
            return rng.randint(int(schema.get("minimum", 0)), int(schema.get("maximum", 100)))
        if "boolean" in types:
            return rng.random() < 0.5
        if "string" in types:
            if key in _PROSE_KEYS:
                return f"(mock {key}) " + " ".join(rng.sample(_MOCK_WORDS, 12)) + "."
            return f"{key}-{rng.randint(1, 99)}"
        return None

    def complete(self, messages: list[dict], tools: list[dict], tool_choice: str = "auto") -> Completion:
        self.calls += 1
        steps_this_act = 0
        for m in reversed(messages):
            if m["role"] == "user":
                break
            if m["role"] == "assistant":
                steps_this_act += 1
        fns = [t["function"] for t in tools]
        terminal = [f for f in fns if f["description"].startswith(TERMINAL_MARK)]
        info = [f for f in fns if f not in terminal and f["name"] in _INFO_TOOL_PREFERENCE]
        if steps_this_act == 0 and info and tool_choice != "required" and self.rng.random() < 0.6:
            fn = self.rng.choice(info)
        else:
            pool = terminal or fns
            fn = pool[0] if len(pool) == 1 else None
            for f in pool:
                if f["name"] in _TERMINAL_PREFERENCE:
                    fn = f if self.rng.random() < _TERMINAL_PREFERENCE[f["name"]] else self.rng.choice(
                        [x for x in pool if x is not f] or pool)
                    break
            fn = fn or self.rng.choice(pool)
        args = self._value("args", fn["parameters"]) or {}
        call_id = f"mock_{self.label.replace(' ', '_')}_{self.calls}"
        raw = json.dumps(args, ensure_ascii=False)
        message = {"role": "assistant", "content": None, "tool_calls": [
            {"id": call_id, "type": "function", "function": {"name": fn["name"], "arguments": raw}}]}
        prompt_chars = sum(len(m.get("content") or "") for m in messages)
        return Completion(message=message, tool_calls=[ToolCall(call_id, fn["name"], args, raw)],
                          usage={"prompt_tokens": prompt_chars // 4, "completion_tokens": len(raw) // 4, "cached_tokens": 0},
                          latency_ms=0, model=self.model)


# ---------------------------------------------------------------------------
# Record / replay
# ---------------------------------------------------------------------------

class RecordingProvider(Provider):
    def __init__(self, inner: Provider, cassette: Path):
        self.inner, self.cassette = inner, Path(cassette)
        self.label, self.model = inner.label, inner.model
        self.cassette.parent.mkdir(parents=True, exist_ok=True)

    def complete(self, messages, tools, tool_choice="auto"):
        result = self.inner.complete(messages, tools, tool_choice)
        with self.cassette.open("a", encoding="utf-8") as f:
            f.write(json.dumps({"agent": self.label, "digest": messages_digest(messages, tools),
                                "completion": result.to_dict()}, ensure_ascii=False) + "\n")
        return result


class ReplayDivergence(RuntimeError):
    """Not a ProviderError on purpose: a drifting replay must abort, never fall back."""
    pass


class ReplayProvider(Provider):
    def __init__(self, label: str, cassette: Path, strict: bool = True):
        self.label, self.strict = label, strict
        self.entries = [json.loads(line) for line in Path(cassette).read_text(encoding="utf-8").splitlines() if line.strip()]
        self.entries = [e for e in self.entries if e["agent"] == label]
        self.model = self.entries[0]["completion"].get("model", "replay") if self.entries else "replay"
        self.index = 0

    def complete(self, messages, tools, tool_choice="auto"):
        if self.index >= len(self.entries):
            raise ReplayDivergence(f"cassette exhausted for {self.label} at call {self.index}")
        entry = self.entries[self.index]
        self.index += 1
        if self.strict and entry["digest"] != messages_digest(messages, tools):
            raise ReplayDivergence(f"{self.label} call {self.index - 1}: request differs from the recording")
        return Completion.from_dict(entry["completion"])


# ---------------------------------------------------------------------------
# Config
# ---------------------------------------------------------------------------

def load_dotenv(path: Path) -> None:
    """Tiny .env loader (KEY=VALUE, # comments). Never overrides real env vars."""
    if not path.exists():
        return
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        key = key.strip()
        if key.startswith("export "):
            key = key[len("export "):].strip()
        os.environ.setdefault(key, value.strip().strip("'\""))


def _from_env(profile: dict, key: str) -> str:
    env_name = profile.get(f"{key}_env")
    return (os.environ.get(env_name, "") if env_name else "") or profile.get(key, "")


def build_provider(profile_name: str, profiles: dict, label: str, seed: int = 0) -> Provider:
    if profile_name not in profiles:
        raise ProviderError(f"unknown provider profile {profile_name!r}; known: {sorted(profiles)}")
    profile = profiles[profile_name]
    kind = profile.get("type", "openai")
    if kind == "mock":
        return MockProvider(label, seed=seed, model=profile.get("model", f"mock-{profile_name}"))
    if kind == "openai":
        return OpenAICompatProvider(
            base_url=_from_env(profile, "base_url"), api_key=_from_env(profile, "api_key"),
            model=_from_env(profile, "model"), label=label, tool_mode=profile.get("tool_mode", "native"),
            temperature=profile.get("temperature", 0.9), max_tokens=profile.get("max_tokens", 1200),
            timeout=profile.get("timeout", 120), extra_body=profile.get("extra_body"),
            send_reasoning_back=profile.get("send_reasoning_back", False),
        )
    raise ProviderError(f"unknown provider type {kind!r}")
