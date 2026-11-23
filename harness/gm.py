"""Game master: runs a full One Night Ultimate Werewolf game with tool-using agents.

The GM owns the hidden state and the rules (re-using ``night_phase`` and
``resolve_phase``) and is the only thing that can mutate them. Agents only see:

* their own system prompt (persona + rules),
* observations the GM addresses to them, and
* results of tools the GM granted them for that act.

Phases
  night    each acting role gets its role tools (seer_inspect_player, robber_rob ...)
  day      floor-bidding debate: every round all agents bid (raise_hand / stay_quiet)
           concurrently; the GM gives the floor to the most urgent bidder, with a
           right-of-reply bonus for anyone just accused; the speaker may use info
           tools before calling speak / pass_turn
  vote     simultaneous secret votes (cast_vote)
  resolve  deterministic
  postgame interviews (+ optional lessons for long-term memory)

Output files keep the schema the replay UI already reads, plus
``agent_trace.json`` with every model call and tool call.
"""
from __future__ import annotations

import asyncio
import difflib
import json
import random
import re
import sys
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

import bridge_agent  # noqa: E402  (normalisers + role whitelist)
import night_phase  # noqa: E402  (rules)
import resolve_phase  # noqa: E402  (win conditions)

from .agent import ActResult, Agent, Tool, ToolRejected, Tracer  # noqa: E402
from .providers import Provider  # noqa: E402

HARNESS_VERSION = "1.0.0"
CJK_RE = re.compile(r"[\u3400-\u9fff]")
TAG_RE = re.compile(r"[<>\[\]]")


@dataclass
class GameConfig:
    max_speeches: int = 14
    max_speeches_per_player: int = 3
    min_speeches_before_quiet_end: int = 6
    bid_max_steps: int = 2
    floor_max_steps: int = 5
    night_max_steps: int = 4
    vote_max_steps: int = 4
    postgame_max_steps: int = 3
    reply_bonus: int = 3
    repeat_speaker_penalty: int = 2
    max_concurrency: int = 6
    duplicate_threshold: float = 0.85
    memory: str = "off"              # "off" | "lessons"

    def to_dict(self) -> dict:
        return dict(self.__dict__)


def _utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _norm_speech(text: str) -> str:
    return re.sub(r"\s+", " ", TAG_RE.sub("", text or "")).strip().lower()


ROLE_RULES = """\
Rules of One Night Ultimate Werewolf (this table):
- Cards in the game: {roles}. Each player was dealt one card; 3 cards lie face-down in the center.
- Night (already in order): Werewolves see each other (a lone Werewolf may peek at one center card);
  the Minion sees the Werewolves; the Seer looks at one player's card or two center cards; the Robber
  swaps cards with another player and looks at the new card; the Troublemaker swaps two other players'
  cards without looking.
- Your card may have been moved during the night. You do NOT know your current card unless your own
  night action told you. You win or lose with the card in front of you at the END of the night.
- Day: one discussion, then everyone votes at once. The player(s) with the most votes die.
- Village team wins if a Werewolf dies (or, with no Werewolf among the players, if nobody dies).
  Werewolf team (Werewolves + Minion) wins if no Werewolf dies. The Tanner wins only if the Tanner dies.
- Anyone may lie. Claims are not proof."""

SYSTEM_PROMPT = """\
You are {name}, a player at a One Night Ultimate Werewolf table of six AI agents.

Persona (stay in character, it shapes how you talk and decide):
{persona}

{rules}

How you act:
- You act ONLY through tool calls. Plain-text replies are private scratch that nobody sees.
- Tools marked [ENDS TURN] finish your current action. Other tools (notebook, transcript, claims board)
  are free to use first, but keep it brief.
- Everything you say out loud must be in English.
- Speak like a person at a table: react to specific people and specific claims, do not monologue.
- Never invent private information you were not given. You may lie about it strategically.
{lessons}"""


class GameMaster:
    def __init__(self, players: list[dict], providers: dict[str, Provider], roles: list[str],
                 config: GameConfig | None = None, seed: int = 0, game_id: str = "game_local",
                 memory_dir: Path | None = None, prior_speeches: list[str] | None = None,
                 roster_meta: dict | None = None):
        self.config = config or GameConfig()
        self.seed = seed
        self.rng = random.Random(seed)
        self.game_id = game_id
        self.roles = roles
        self.memory_dir = memory_dir
        self.roster_meta = roster_meta or {}
        self.tracer = Tracer()
        self._semaphore: asyncio.Semaphore | None = None   # created lazily inside the running loop (py3.9)
        self.prior_speeches = [_norm_speech(s) for s in (prior_speeches or []) if s]

        # Deal with a private RNG so a seed fully reproduces the game.
        state = random.getstate()
        random.seed(seed)
        self.game = night_phase.setup_game(players, roles)
        random.setstate(state)
        self.game["game_id"] = game_id
        night_phase.apply_non_decision_info(self.game)

        self.by_name = {p["name"]: p for p in self.game["players"].values()}
        self.names = [self.game["players"][pid]["name"] for pid in self.game["seating_order"]]
        self.agents: dict[str, Agent] = {}
        for pid in self.game["seating_order"]:
            p = self.game["players"][pid]
            provider = providers[p["name"]]
            p["model"] = p.get("model") or provider.model
            self.agents[p["name"]] = Agent(p, provider, self.tracer, self._system_prompt(p))

        self.public: list[dict] = []          # speeches, in order
        self.cursor: dict[str, int] = {n: 0 for n in self.names}
        self.speak_count: dict[str, int] = {n: 0 for n in self.names}   # speeches actually made
        self.turns: dict[str, int] = {n: 0 for n in self.names}         # floor turns used (speech or pass)
        self.day_trace: list[dict] = []
        self.chat_lines: list[str] = []
        self.last_suspicions: dict[str, dict[str, int]] = {}
        self.night_provenance: dict[str, dict] = {}

    # ------------------------------------------------------------------ prompts
    def _lessons(self, player: dict) -> list[str]:
        if self.config.memory != "lessons" or not self.memory_dir:
            return []
        path = self.memory_dir / f"player_{player['id']}.json"
        if not path.exists():
            return []
        data = json.loads(path.read_text(encoding="utf-8"))
        return [x["lesson"] for x in data.get("lessons", [])][-5:]

    def _system_prompt(self, player: dict) -> str:
        lessons = self._lessons(player)
        lesson_text = ("\nLessons you wrote for yourself after earlier games (strategy only, every game is new):\n"
                       + "\n".join(f"- {x}" for x in lessons)) if lessons else ""
        roles = ", ".join(sorted(set(self.roles), key=self.roles.index))
        return SYSTEM_PROMPT.format(name=player["name"], persona=player["persona"],
                                    rules=ROLE_RULES.format(roles=roles), lessons=lesson_text)

    def others(self, name: str) -> list[str]:
        return [n for n in self.names if n != name]

    # ------------------------------------------------------------ shared tools
    def _info_tools(self, name: str, include_public: bool = True) -> list[Tool]:
        agent = self.agents[name]
        player = self.by_name[name]

        def my_private_info(_args):
            return {"you_were_dealt": player["initial_role"], "night_knowledge": list(player["night_memory"]),
                    "note": "Your card may have moved since; you only know what is listed here."}

        def notebook_write(args):
            agent.notebook.append(args["note"].strip())
            return f"saved ({len(agent.notebook)} notes)"

        def notebook_read(_args):
            return agent.notebook[-20:] or "(empty)"

        def review_transcript(args):
            n = args.get("last_n") or len(self.public)
            return [f"{e['player_name']}{' @' + e['target'] if e.get('target') else ''}: {e['speech']}"
                    for e in self.public[-n:]] or "(nobody has spoken yet)"

        def claims_board(_args):
            claims: dict[str, str] = {}
            pressure: dict[str, dict[str, int]] = {}
            for e in self.public:
                if e.get("claimed_role"):
                    claims[e["player_name"]] = e["claimed_role"]
                if e.get("target") and e.get("stance") in ("accuse", "defend"):
                    row = pressure.setdefault(e["target"], {"accused_by": 0, "defended_by": 0})
                    row["accused_by" if e["stance"] == "accuse" else "defended_by"] += 1
            return {"public_role_claims": claims or "(none yet)", "pressure_on_players": pressure or "(none yet)",
                    "speeches_so_far": {n: self.speak_count[n] for n in self.names}}

        tools = [
            Tool("my_private_info", "Recall your dealt card and what you privately learned at night.",
                 {"type": "object", "properties": {}, "additionalProperties": False}, my_private_info),
            Tool("notebook_write", "Write a short private note to yourself (nobody else can read it).",
                 {"type": "object", "properties": {"note": {"type": "string", "maxLength": 300}},
                  "required": ["note"], "additionalProperties": False}, notebook_write),
            Tool("notebook_read", "Read your private notes.",
                 {"type": "object", "properties": {}, "additionalProperties": False}, notebook_read),
        ]
        if include_public:
            tools += [
                Tool("review_transcript", "Re-read the public discussion (optionally only the last N speeches).",
                     {"type": "object", "properties": {"last_n": {"type": "integer", "minimum": 1, "maximum": 40}},
                      "additionalProperties": False}, review_transcript),
                Tool("claims_board", "See every public role claim and who has been accused/defended so far.",
                     {"type": "object", "properties": {}, "additionalProperties": False}, claims_board),
            ]
        return tools

    def _suspicion_schema(self, name: str) -> dict:
        return {"type": "object", "description": "Your private 0-100 probability that each OTHER player is on the "
                "werewolf team (Werewolf or Minion). Cover every other player.",
                "properties": {n: {"type": "integer", "minimum": 0, "maximum": 100} for n in self.others(name)},
                "required": self.others(name), "additionalProperties": False}

    async def _act(self, name: str, observation: str, tools: list[Tool], fallback: Callable[[], Any],
                   max_steps: int, act_name: str) -> ActResult:
        if self._semaphore is None:
            self._semaphore = asyncio.Semaphore(self.config.max_concurrency)
        async with self._semaphore:
            return await self.agents[name].act(observation, tools, fallback, max_steps=max_steps, act_name=act_name)

    # -------------------------------------------------------------------- night
    def _night_tools(self, name: str, role: str, record: dict) -> list[Tool]:
        pid = self.by_name[name]["id"]
        others = self.others(name)
        thought = {"type": "string", "maxLength": 400, "description": "One or two sentences of private reasoning."}

        def apply(fn, decision):
            def handler(args):
                try:
                    fn(self.game, pid, decision(args), source="agent")
                except ValueError as e:
                    raise ToolRejected(f"illegal night action: {e}")
                record["decision"] = decision(args)
                record["thought"] = args.get("thought", "")
                return {"ack": self.by_name[name]["night_memory"][-1]}
            return handler

        if role == night_phase.ROLE_WEREWOLF:
            return [Tool("peek_center_card", "You are the lone Werewolf: look at one of the three center cards.",
                         {"type": "object", "properties": {"card_index": {"type": "integer", "enum": [0, 1, 2]},
                                                           "thought": thought},
                          "required": ["card_index", "thought"], "additionalProperties": False},
                         apply(night_phase.apply_single_werewolf_peek,
                               lambda a: {"action": "inspect_center", "target": a["card_index"]}), terminal=True)]
        if role == night_phase.ROLE_SEER:
            return [
                Tool("seer_inspect_player", "Look at another player's card.",
                     {"type": "object", "properties": {"target": {"type": "string", "enum": others}, "thought": thought},
                      "required": ["target", "thought"], "additionalProperties": False},
                     apply(night_phase.apply_seer_action, lambda a: {"action": "inspect_player", "target": a["target"]}),
                     terminal=True),
                Tool("seer_inspect_center", "Look at two of the three center cards instead.",
                     {"type": "object", "properties": {
                         "cards": {"type": "array", "items": {"type": "integer", "enum": [0, 1, 2]},
                                   "minItems": 2, "maxItems": 2, "uniqueItems": True}, "thought": thought},
                      "required": ["cards", "thought"], "additionalProperties": False},
                     apply(night_phase.apply_seer_action, lambda a: {"action": "inspect_center", "targets": sorted(a["cards"])}),
                     terminal=True),
            ]
        if role == night_phase.ROLE_ROBBER:
            return [Tool("robber_rob", "Swap your card with another player's card and look at your new card.",
                         {"type": "object", "properties": {"target": {"type": "string", "enum": others}, "thought": thought},
                          "required": ["target", "thought"], "additionalProperties": False},
                         apply(night_phase.apply_robber_action, lambda a: {"action": "rob", "target": a["target"]}),
                         terminal=True)]
        if role == night_phase.ROLE_TROUBLEMAKER:
            return [Tool("troublemaker_swap", "Swap the cards of two OTHER players (you do not see them).",
                         {"type": "object", "properties": {
                             "targets": {"type": "array", "items": {"type": "string", "enum": others},
                                         "minItems": 2, "maxItems": 2, "uniqueItems": True}, "thought": thought},
                          "required": ["targets", "thought"], "additionalProperties": False},
                         apply(night_phase.apply_troublemaker_action, lambda a: {"action": "swap", "targets": a["targets"]}),
                         terminal=True)]
        return []

    def _night_fallback(self, name: str, role: str, record: dict) -> Callable[[], dict]:
        pid = self.by_name[name]["id"]
        others = self.others(name)

        def fallback():
            if role == night_phase.ROLE_WEREWOLF:
                d, fn = {"action": "inspect_center", "target": self.rng.choice([0, 1, 2])}, night_phase.apply_single_werewolf_peek
            elif role == night_phase.ROLE_SEER:
                d, fn = {"action": "inspect_player", "target": self.rng.choice(others)}, night_phase.apply_seer_action
            elif role == night_phase.ROLE_ROBBER:
                d, fn = {"action": "rob", "target": self.rng.choice(others)}, night_phase.apply_robber_action
            else:
                d, fn = {"action": "swap", "targets": self.rng.sample(others, 2)}, night_phase.apply_troublemaker_action
            fn(self.game, pid, d, source="fallback")
            record["decision"] = d
            return d
        return fallback

    async def run_night(self) -> None:
        self.tracer.phase = "night"
        players = self.game["players"]
        order: list[tuple[str, str]] = []
        wolves = night_phase.role_holders(self.game, night_phase.ROLE_WEREWOLF)
        if len(wolves) == 1:
            order.append((players[wolves[0]]["name"], night_phase.ROLE_WEREWOLF))
        for role in (night_phase.ROLE_SEER, night_phase.ROLE_ROBBER, night_phase.ROLE_TROUBLEMAKER):
            order += [(players[pid]["name"], role) for pid in night_phase.role_holders(self.game, role)]

        for name, role in order:   # sequential: night order matters
            record: dict = {}
            known = "\n".join(f"- {m}" for m in self.by_name[name]["night_memory"]) or "- (nothing yet)"
            obs = (f"NIGHT. Everyone else is asleep. You wake up as the {role}.\nWhat you know:\n{known}\n"
                   f"Use your night ability now. Other players: {', '.join(self.others(name))}.")
            tools = self._night_tools(name, role, record) + self._info_tools(name, include_public=False)
            result = await self._act(name, obs, tools, self._night_fallback(name, role, record),
                                     self.config.night_max_steps, f"night:{role}")
            self.night_provenance[name] = {"model": self.by_name[name]["model"], "thinking": "off",
                                           "thought": result.thought, "latency_ms": result.latency_ms,
                                           "agent_steps": result.steps, "fallback": result.fallback}

        for pid in night_phase.role_holders(self.game, night_phase.ROLE_INSOMNIAC):
            night_phase.resolve_insomniac(self.game, pid)

        for trace in self.game["night_trace"]:
            prov = self.night_provenance.get(trace["actor"], {})
            trace["model"] = self.by_name[trace["actor"]]["model"]
            trace["thinking"] = "off"
            trace["thought"] = prov.get("thought", "")
            trace["latency_ms"] = prov.get("latency_ms")
            if prov.get("agent_steps"):
                trace["agent_steps"] = prov["agent_steps"]
            for action in self.by_name[trace["actor"]]["night_actions"]:
                if action.get("action") == trace.get("action"):
                    action.update({k: trace[k] for k in ("model", "thinking", "thought", "latency_ms")})

    # ---------------------------------------------------------------------- day
    def _updates_for(self, name: str) -> str:
        new = self.public[self.cursor[name]:]
        self.cursor[name] = len(self.public)
        if not new:
            return "No new speeches since your last turn."
        return "New speeches since your last turn:\n" + "\n".join(
            f"- {e['player_name']}{' @' + e['target'] if e.get('target') else ''}"
            f"{' (' + e['stance'] + ')' if e.get('stance') else ''}: {e['speech']}" for e in new)

    def _addressed_since_last_speech(self, name: str) -> list[str]:
        last_own = max((i for i, e in enumerate(self.public) if e["player_name"] == name), default=-1)
        return [e["player_name"] for e in self.public[last_own + 1:]
                if e["player_name"] != name and (e.get("target") == name or e.get("reply_to") == name)]

    def _bid_tools(self, name: str, box: dict) -> list[Tool]:
        def raise_hand(args):
            box.update(urgency=args["urgency"], intent=args.get("intent", ""), wants=True)
            return {"ack": "hand raised", "summary": f"urgency {args['urgency']}"}

        def stay_quiet(args):
            box.update(wants=False, intent=args.get("thought", ""))
            return {"ack": "you stay quiet this round"}

        return [
            Tool("raise_hand", "Ask for the floor. urgency 1-10 (10 = you must answer an accusation or reveal "
                 "something now). intent = what you plan to say (private, only the moderator sees it).",
                 {"type": "object", "properties": {"urgency": {"type": "integer", "minimum": 1, "maximum": 10},
                                                   "intent": {"type": "string", "maxLength": 200}},
                  "required": ["urgency", "intent"], "additionalProperties": False}, raise_hand, terminal=True),
            Tool("stay_quiet", "Let others talk this round.",
                 {"type": "object", "properties": {"thought": {"type": "string", "maxLength": 200}},
                  "additionalProperties": False}, stay_quiet, terminal=True),
        ]

    def _speak_tools(self, name: str, box: dict) -> list[Tool]:
        others = self.others(name)
        roles = list(bridge_agent.ROLE_WHITELIST)

        def speak(args):
            speech = args["speech"].strip()
            if not speech:
                raise ToolRejected("speech is empty")
            if CJK_RE.search(speech) or CJK_RE.search(args.get("thought", "")):
                raise ToolRejected("speech and thought must be written entirely in English")
            norm = _norm_speech(speech)
            for prev in [_norm_speech(e["speech"]) for e in self.public] + self.prior_speeches:
                if difflib.SequenceMatcher(None, norm, prev).quick_ratio() >= self.config.duplicate_threshold and \
                        difflib.SequenceMatcher(None, norm, prev).ratio() >= self.config.duplicate_threshold:
                    raise ToolRejected("that is nearly identical to something already said (this game or a past "
                                       "game). Say something new in your own words.")
            v = bridge_agent.validate_decision({**args, "action": "speak"}, player_name=name,
                                               player_names=self.names,
                                               spoken_players=[e["player_name"] for e in self.public])
            box.update(action="speak", speech=speech, target=v["target"], reply_to=v["reply_to"],
                       stance=v["stance"], claimed_role=v["claimed_role"], suspicions=v["suspicions"],
                       thought=v["thought"])
            return {"ack": "said aloud to the table"}

        def pass_turn(args):
            v = bridge_agent.normalize_suspicions(args.get("suspicions"), name, self.names)
            box.update(action="pass", thought=args.get("thought", ""), suspicions=v)
            return {"ack": "you passed"}

        nullable_name = {"type": ["string", "null"], "enum": others + [None]}
        return [
            Tool("speak", "Say something out loud to the whole table.",
                 {"type": "object", "properties": {
                     "speech": {"type": "string", "maxLength": 900, "description": "What you say, in character, English."},
                     "target": {**nullable_name, "description": "Player your speech is aimed at, or null."},
                     "reply_to": {**nullable_name, "description": "Player whose earlier speech you are answering, or null."},
                     "stance": {"type": ["string", "null"], "enum": list(bridge_agent.STANCES) + [None],
                                "description": "Your attitude toward target (null if no target)."},
                     "claimed_role": {"type": ["string", "null"], "enum": roles + [None],
                                      "description": "Role you publicly claim as your STARTING card in this speech, or null."},
                     "suspicions": self._suspicion_schema(name),
                     "thought": {"type": "string", "maxLength": 500, "description": "Private reasoning (not shown to players)."},
                 }, "required": ["speech", "target", "reply_to", "stance", "claimed_role", "suspicions", "thought"],
                  "additionalProperties": False}, speak, terminal=True),
            Tool("pass_turn", "Give up the floor without speaking.",
                 {"type": "object", "properties": {"suspicions": self._suspicion_schema(name),
                                                   "thought": {"type": "string", "maxLength": 300}},
                  "required": ["suspicions"], "additionalProperties": False}, pass_turn, terminal=True),
        ]

    def _record_speech(self, name: str, box: dict, bid: dict, result: ActResult) -> None:
        ts = datetime.now(timezone.utc).astimezone().strftime("%Y-%m-%d %H:%M:%S %Z")
        target = box.get("target")
        line = f"[{ts}] {name}{' @' + target if target else ''}: {box['speech']}"
        self.chat_lines.append(line)
        self.speak_count[name] += 1
        self.turns[name] += 1
        event = {"type": "speech", "player_name": name, "target": target, "speech": box["speech"],
                 "log_line": line, "timestamp": ts, "reply_to": box.get("reply_to"), "stance": box.get("stance"),
                 "claimed_role": box.get("claimed_role"), "suspicions": box.get("suspicions"),
                 "thought": box.get("thought", ""), "model": self.by_name[name]["model"], "thinking": "off",
                 "latency_ms": result.latency_ms, "source": "agent", "agent_steps": result.steps,
                 "bid": {"urgency": bid.get("urgency"), "intent": bid.get("intent", "")}}
        self.public.append(event)
        self.day_trace.append(event)

    async def run_day(self) -> None:
        self.tracer.phase = "day"
        for name in self.names:
            player = self.by_name[name]
            knowledge = "\n".join(f"- {m}" for m in player["night_memory"]) or "- (you slept through the night)"
            self.agents[name].observe(
                f"DAY BREAKS. You were dealt: {player['initial_role']}.\nYour private night knowledge:\n{knowledge}\n"
                f"Players at the table (seating order): {', '.join(self.names)}.\n"
                f"The discussion is about to start. Each round you bid for the floor.")

        quiet_rounds = 0
        last_speaker: str | None = None
        round_no = 0
        while len(self.public) < self.config.max_speeches:
            round_no += 1
            eligible = [n for n in self.names if self.turns[n] < self.config.max_speeches_per_player]
            if not eligible:
                break
            boxes = {n: {} for n in eligible}

            def make_obs(n: str) -> str:
                addressed = self._addressed_since_last_speech(n)
                return (f"ROUND {round_no} — bidding for the floor.\n{self._updates_for(n)}\n"
                        f"Addressed you since you last spoke: {', '.join(addressed) if addressed else 'nobody'}.\n"
                        f"You have used {self.turns[n]}/{self.config.max_speeches_per_player} of your turns; "
                        f"{len(self.public)}/{self.config.max_speeches} speeches used at this table.\n"
                        "Call raise_hand or stay_quiet.")

            results = await asyncio.gather(*[
                self._act(n, make_obs(n), self._bid_tools(n, boxes[n]), lambda: {"wants": False},
                          self.config.bid_max_steps, f"bid:r{round_no}") for n in eligible])
            bids = {}
            for n, res in zip(eligible, results):
                if boxes[n].get("wants"):
                    score = boxes[n]["urgency"]
                    if self._addressed_since_last_speech(n):
                        score += self.config.reply_bonus
                    if n == last_speaker:
                        score -= self.config.repeat_speaker_penalty
                    bids[n] = score + self.rng.random() * 0.01   # seeded tie-break
            self.tracer.emit("floor_bids", None, round=round_no,
                             bids={n: boxes[n].get("urgency") for n in eligible if boxes[n].get("wants")},
                             quiet=[n for n in eligible if not boxes[n].get("wants")])

            if not bids:
                quiet_rounds += 1
                if quiet_rounds >= 2 or len(self.public) >= self.config.min_speeches_before_quiet_end:
                    break
                continue
            quiet_rounds = 0
            speaker = max(bids, key=bids.get)
            self.tracer.emit("floor_granted", speaker, round=round_no, score=round(bids[speaker], 2))

            box: dict = {}
            intent = boxes[speaker].get("intent", "")
            obs = (f"You have the floor (round {round_no}). Your plan was: {intent or '(none)'}\n"
                   f"{self._updates_for(speaker)}\nCall speak (or pass_turn).")
            res = await self._act(speaker, obs, self._speak_tools(speaker, box) + self._info_tools(speaker),
                                  lambda: {"action": "pass"}, self.config.floor_max_steps, f"floor:r{round_no}")
            if box.get("suspicions"):
                self.last_suspicions[speaker] = {**self.last_suspicions.get(speaker, {}), **box["suspicions"]}
            if box.get("action") == "speak":
                self._record_speech(speaker, box, boxes[speaker], res)
                last_speaker = speaker
            else:
                self.day_trace.append({"type": "pass", "player_name": speaker, "mentioned_recently":
                                       bool(self._addressed_since_last_speech(speaker)), "thought": box.get("thought", ""),
                                       "model": self.by_name[speaker]["model"], "thinking": "off",
                                       "latency_ms": res.latency_ms, "source": "fallback" if res.fallback else "agent",
                                       "suspicions": box.get("suspicions")})
                # A pass still consumes a turn so a stuck agent cannot stall the day.
                self.turns[speaker] += 1

    # --------------------------------------------------------------------- vote
    async def run_vote(self) -> dict:
        self.tracer.phase = "vote"
        boxes = {n: {} for n in self.names}

        def tools_for(n: str) -> list[Tool]:
            box = boxes[n]

            def cast_vote(args):
                if CJK_RE.search(args.get("thought", "")):
                    raise ToolRejected("thought must be in English")
                v = bridge_agent.validate_vote({**args, "vote_target": args["target"]}, player_name=n,
                                               valid_targets=self.others(n), player_names=self.names)
                box.update(target=v["vote_target"], thought=v["thought"], suspicions=v["suspicions"])
                return {"ack": f"vote locked for {v['vote_target']}"}

            return [Tool("cast_vote", "Cast your secret, final vote. Everyone votes at the same time.",
                         {"type": "object", "properties": {
                             "target": {"type": "string", "enum": self.others(n)},
                             "suspicions": self._suspicion_schema(n),
                             "thought": {"type": "string", "maxLength": 500}},
                          "required": ["target", "suspicions", "thought"], "additionalProperties": False},
                         cast_vote, terminal=True)] + self._info_tools(n)

        def obs(n: str) -> str:
            return (f"THE DISCUSSION IS OVER. {self._updates_for(n)}\nVote now: the player(s) with the most votes die. "
                    "Remember your win condition depends on the card you hold NOW, which may differ from the one you were dealt.")

        results = await asyncio.gather(*[
            self._act(n, obs(n), tools_for(n), lambda n=n: {"target": self.rng.choice(self.others(n))},
                      self.config.vote_max_steps, "vote") for n in self.names])
        votes, trace = {}, []
        for n, res in zip(self.names, results):
            target = boxes[n].get("target") or (res.value or {}).get("target")
            votes[n] = target
            entry = {"type": "vote", "player": n, "target": target, "suspicions": boxes[n].get("suspicions"),
                     "thought": boxes[n].get("thought", ""), "model": self.by_name[n]["model"], "thinking": "off",
                     "latency_ms": res.latency_ms, "source": "fallback" if res.fallback else "agent",
                     "agent_steps": res.steps}
            if res.fallback:
                entry.update(error=res.error, fallback=target)
            trace.append(entry)
        tally: dict[str, int] = {}
        for t in votes.values():
            tally[t] = tally.get(t, 0) + 1
        top = max(tally.values())
        executed = [n for n, c in tally.items() if c == top]
        return {"status": "completed", "game_id": self.game_id, "votes": votes, "tally": tally,
                "executed": executed, "vote_trace": trace}

    # ----------------------------------------------------------------- postgame
    async def run_postgame(self, resolve: dict) -> dict:
        self.tracer.phase = "postgame"
        executed, winners = set(resolve["executed"]), set(resolve["winners"])
        boxes = {n: {} for n in self.names}
        reveal = "\n".join(f"- {n}: dealt {r['initial_role']}, ended as {r['current_role']}"
                           for n, r in resolve["final_roles"].items())

        def tools_for(n: str) -> list[Tool]:
            box = boxes[n]

            def give_interview(args):
                if CJK_RE.search(args["quote"]):
                    raise ToolRejected("quote must be in English")
                box["quote"] = args["quote"].strip()
                return {"ack": "thanks!"}

            def write_lesson(args):
                box["lesson"] = args["lesson"].strip()
                return "lesson saved for future games"

            tools = [Tool("give_interview", "Give the reporter a 1-2 sentence in-character reaction to the result.",
                          {"type": "object", "properties": {"quote": {"type": "string", "maxLength": 400},
                                                            "thought": {"type": "string", "maxLength": 300}},
                           "required": ["quote"], "additionalProperties": False}, give_interview, terminal=True)]
            if self.config.memory == "lessons":
                tools.append(Tool("write_lesson", "Write ONE short strategic lesson to remember in future games "
                                  "(general strategy, not this game's roles).",
                                  {"type": "object", "properties": {"lesson": {"type": "string", "maxLength": 240}},
                                   "required": ["lesson"], "additionalProperties": False}, write_lesson))
            return tools

        def obs(n: str) -> str:
            status = "WON" if n in winners else "LOST"
            return (f"GAME OVER — {resolve['outcome']} ({resolve['reason']}). Executed: "
                    f"{', '.join(resolve['executed']) or 'nobody'}. You {status}"
                    f"{' and were voted out' if n in executed else ''}.\nCards revealed:\n{reveal}\n"
                    + ("Write a lesson for yourself, then " if self.config.memory == "lessons" else "")
                    + "give the reporter your reaction.")

        await asyncio.gather(*[self._act(n, obs(n), tools_for(n), lambda: {}, self.config.postgame_max_steps,
                                         "postgame") for n in self.names])
        interviews: dict[str, list] = {"dead": [], "winners": [], "losers": []}
        for n, role in resolve["final_roles"].items():
            p = self.by_name[n]
            status = "winner" if n in winners else "loser"
            row = {"player_name": n, "player_name_zh": p.get("name_zh", n), "player_name_en": p.get("name_en", n),
                   "role": role["current_role"], "team": role["team"], "status": status, "executed": n in executed,
                   "mood": _mood(status, n in executed), "quote": boxes[n].get("quote", "")}
            interviews["dead" if n in executed else ("winners" if status == "winner" else "losers")].append(row)
        self._save_lessons(boxes)
        return {"status": "completed", "game_id": self.game_id, "generated_at": _utc_now(), "interviews": interviews}

    def _save_lessons(self, boxes: dict) -> None:
        if self.config.memory != "lessons" or not self.memory_dir:
            return
        self.memory_dir.mkdir(parents=True, exist_ok=True)
        for n, box in boxes.items():
            if not box.get("lesson"):
                continue
            path = self.memory_dir / f"player_{self.by_name[n]['id']}.json"
            data = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {"lessons": []}
            data["lessons"] = (data["lessons"] + [{"game_id": self.game_id, "lesson": box["lesson"]}])[-10:]
            path.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")

    # ---------------------------------------------------------------------- run
    async def run(self) -> dict:
        started = _utc_now()
        await self.run_night()
        night = night_phase.serialize_for_output(self.game)
        await self.run_day()
        chat_history = "\n".join(self.chat_lines) + ("\n" if self.chat_lines else "")
        day = {"status": "completed", "game_id": self.game_id, "config": {
                   "mode": "agent_harness", "harness_version": HARNESS_VERSION,
                   "max_speeches": self.config.max_speeches,
                   "max_speaks_per_player": self.config.max_speeches_per_player},
               "player_stats": {n: {"speak_count": self.speak_count[n]} for n in self.names},
               "day_trace": self.day_trace, "chat_history": chat_history}
        vote = await self.run_vote()
        resolve = resolve_phase.resolve_game(night, vote)
        resolve["game_id"] = self.game_id
        postgame = await self.run_postgame(resolve)
        self.tracer.phase = "done"
        usage = {n: a.usage for n, a in self.agents.items()}
        manifest = {"game_id": self.game_id, "status": "completed", "created_at": started, "updated_at": _utc_now(),
                    "completed_at": _utc_now(), "outcome": resolve["outcome"],
                    "phases": {k: {"file": f"{k}_result.json", "updated_at": _utc_now()}
                               for k in ("night", "day", "vote", "resolve", "postgame")},
                    "harness": {"version": HARNESS_VERSION, "seed": self.seed, "config": self.config.to_dict(),
                                "agents": {n: {"model": self.by_name[n]["model"],
                                               "provider_model": a.provider.model,
                                               "profile": self.roster_meta.get(n, {}).get("profile")}
                                           for n, a in self.agents.items()},
                                "usage": usage}}
        return {"manifest": manifest, "night": night, "day": day, "vote": vote, "resolve": resolve,
                "postgame": postgame, "chat_history": chat_history,
                "agent_trace": {"game_id": self.game_id, "harness_version": HARNESS_VERSION,
                                "events": self.tracer.events}}


def _mood(status: str, executed: bool) -> str:
    if status == "winner":
        return "defiant" if executed else "relieved"
    return "frustrated" if executed else "bitter"


def write_game(result: dict, game_dir: Path) -> None:
    game_dir.mkdir(parents=True, exist_ok=True)

    def dump(name: str, payload: Any) -> None:
        (game_dir / name).write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")

    dump("manifest.json", result["manifest"])
    dump("night_result.json", result["night"])
    dump("day_result.json", result["day"])
    dump("vote_result.json", result["vote"])
    dump("resolve_result.json", result["resolve"])
    dump("postgame_result.json", result["postgame"])
    dump("agent_trace.json", result["agent_trace"])
    (game_dir / "chat_history.md").write_text(result["chat_history"], encoding="utf-8")
    for p in result["night"]["players"].values():
        dump(f"player_{p['id']}.json", night_phase.build_player_private_state(p))
