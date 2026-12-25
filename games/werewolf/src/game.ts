/**
 * One Night Ultimate Werewolf on Endless Werewolf.
 *
 *  night     only role holders are asked, each with only its own role tool
 *  day       table.floor(): concurrent bids, right-of-reply bonus, info tools before speak
 *  vote      table.askAll(): simultaneous secret votes, then revealed
 *  postgame  interviews (+ optional lessons for long-term memory)
 *
 * The result object mirrors the legacy JSON files the replay site reads.
 */
import {
  ToolRejected, clockLabel, runLive, t, tool,
  type ActResult, type Utterance, type Game, type Outcome, type SeatId, type SeatSpec, type Table, type Tool,
} from "@endless-werewolf/core";
import * as R from "./rules.ts";
import { inlineTool, outcomeZh, roleZh, validZh } from './bilingual.ts';

export const STANCES = ["accuse", "defend", "question", "support"] as const;
const CJK = /[\u3400-\u9fff]/;

export interface WerewolfConfig {
  inlineBilingual: boolean;
  maxSpeeches: number;
  maxTurnsPerPlayer: number;
  minSpeechesBeforeQuietEnd: number;
  bidMaxSteps: number;
  floorMaxSteps: number;
  nightMaxSteps: number;
  voteMaxSteps: number;
  postgameMaxSteps: number;
  replyBonus: number;
  repeatSpeakerPenalty: number;
  duplicateThreshold: number;
  memory: "off" | "lessons";
  /** "live": real-time event-driven debate (default). "floor": round-based floor bidding. */
  debate: "live" | "floor";
  debateMs: number;
  /** Optional per-player speech cap in live debate (null = unlimited, bounded only by the clock). */
  maxSpeechesLive: number | null;
  maxActsPerPlayer: number;
  fixedThinkMs?: number;
  reviewDrafts: boolean;
  idleWakeMs: number | null;
  /** Ablation switches: disable private notebook or claims board to measure their impact. */
  notebook: boolean;
  claimsBoard: boolean;
}

export const DEFAULT_CONFIG: WerewolfConfig = {
  inlineBilingual: false, maxSpeeches: 14, maxTurnsPerPlayer: 3, minSpeechesBeforeQuietEnd: 6,
  bidMaxSteps: 2, floorMaxSteps: 5, nightMaxSteps: 4, voteMaxSteps: 4, postgameMaxSteps: 3,
  replyBonus: 3, repeatSpeakerPenalty: 2, duplicateThreshold: 0.85, memory: "off",
  debate: "live", debateMs: 240_000, maxSpeechesLive: null, maxActsPerPlayer: 16, reviewDrafts: true, idleWakeMs: 20_000,
  notebook: true, claimsBoard: true,
};

export interface WerewolfOptions {
  profiles: R.PlayerProfile[];
  roles: R.Role[];
  gameId?: string;
  /** Trusted host notification. Forward only to the named seat. */
  onNightMemory?: R.Remember;
  config?: Partial<WerewolfConfig>;
  /** Speeches from earlier games; near-duplicates are rejected. */
  priorSpeeches?: string[];
  /** Long-term lessons per player id (only used when config.memory = "lessons"). */
  lessons?: Record<string, string[]>;
}

export interface SpeechEvent {
  $zh?: { speech: string; thought: string; log_line: string };
  type: "speech";
  player_name: string;
  target: string | null;
  speech: string;
  log_line: string;
  timestamp: string;
  reply_to: string | null;
  stance: string | null;
  claimed_role: string | null;
  suspicions: Record<string, number> | null;
  thought: string;
  model: string;
  thinking: string;
  latency_ms: number;
  source: string;
  agent_steps: number;
  bid?: { urgency: number; intent: string };
  live?: { at_ms: number; think_ms: number; stale: number };
}

export interface WerewolfResult {
  inlineBilingual?: boolean;
  state: R.WerewolfState;
  day: { status: "completed"; game_id: string; config: Record<string, unknown>; player_stats: Record<string, { speak_count: number }>; day_trace: Record<string, unknown>[]; chat_history: string };
  vote: R.VoteResult;
  resolve: R.ResolveResult;
  postgame: { status: "completed"; game_id: string; generated_at: string; interviews: Record<"dead" | "winners" | "losers", Record<string, unknown>[]> };
  chatHistory: string;
  newLessons: Record<string, string>;
}

export function deckRules(deck: readonly string[]): string {
  const counts = new Map<string, number>();
  for (const role of deck) counts.set(role, (counts.get(role) ?? 0) + 1);
  return RULES([...counts].map(([role, n]) => `${role} ×${n}`).join(', '));
}

const RULES = (roles: string) => `\
Rules of One Night Ultimate Werewolf (this table):
- Cards in the game: ${roles}. Each player was dealt one card; 3 cards lie face-down in the center.
- Night (already in order): Werewolves see each other (a lone Werewolf may peek at one center card);
  the Minion sees the Werewolves; the Seer looks at one player's card or two center cards; the Robber
  swaps cards with another player and looks at the new card; the Troublemaker swaps two other players'
  cards without looking; the Insomniac checks their own card at the end.
- Your card may have been moved during the night. You do NOT know your current card unless your own
  night action told you. You win or lose with the card in front of you at the END of the night.
- Day: one discussion, then everyone votes at once. The player(s) with the most votes die.
- Village team wins if a Werewolf dies (or, with no Werewolf among the players, if nobody dies).
  Werewolf team (Werewolves + Minion) wins if a Werewolf is in play and no Werewolf dies.
  If no Werewolf is among the players and someone is executed, no team wins (unless a Tanner was executed).
  The Tanner wins only if the Tanner dies.
- Anyone may lie. Claims are not proof.`;

function bigrams(s: string): Map<string, number> {
  const m = new Map<string, number>();
  for (let i = 0; i < s.length - 1; i++) {
    const g = s.slice(i, i + 2);
    m.set(g, (m.get(g) ?? 0) + 1);
  }
  return m;
}

/** Sørensen–Dice similarity on character bigrams (0..1). */
export function similarity(a: string, b: string): number {
  if (a === b) return 1;
  if (a.length < 2 || b.length < 2) return 0;
  const A = bigrams(a);
  const B = bigrams(b);
  let overlap = 0;
  for (const [g, n] of A) overlap += Math.min(n, B.get(g) ?? 0);
  return (2 * overlap) / (a.length - 1 + b.length - 1);
}

export const normSpeech = (s: string) => s.replace(/[<>[\]]/g, "").replace(/\s+/g, " ").trim().toLowerCase();

export class Werewolf implements Game<WerewolfResult> {
  readonly id = "werewolf";
  readonly title = "One Night Ultimate Werewolf";
  readonly minSeats = 3;
  readonly maxSeats = 10;

  readonly cfg: WerewolfConfig;
  state!: R.WerewolfState;
  private readonly o: WerewolfOptions;
  private table!: Table;
  private readonly prior: string[];
  private readonly speeches: SpeechEvent[] = [];
  private readonly dayTrace: Record<string, unknown>[] = [];
  private readonly chat: string[] = [];
  private readonly speakCount: Record<string, number> = {};
  private readonly turns: Record<string, number> = {};

  constructor(o: WerewolfOptions) {
    this.o = o;
    this.cfg = { ...DEFAULT_CONFIG, ...o.config };
    this.prior = (o.priorSpeeches ?? []).map(normSpeech).filter(Boolean);
  }

  // -- helpers ------------------------------------------------------------------
  private p(id: SeatId): R.PlayerState { return this.state.players[id]; }
  private proseTool = (tool: Tool): Tool => this.cfg.inlineBilingual ? inlineTool(tool) : tool;
  private remember: R.Remember = (id, text, zh) => {
    this.p(id).night_memory.push(text);
    this.p(id).$zh?.night_memory.push(zh);
    this.o.onNightMemory?.(id, text, zh);
    this.table.tellPinned(id, `night-${this.p(id).night_memory.length}`, text);
  };
  private others(id: SeatId): string[] { return this.table.otherNames(id); }
  private get names(): string[] { return this.state.seating_order.map((id) => this.p(id).name); }

  // -- Game interface -------------------------------------------------------------
  setup(table: Table): void {
    this.table = table;
    if (this.cfg.inlineBilingual && this.o.roles.some(role => !Object.hasOwn(roleZh, role))) throw new Error('Inline bilingual mode requires localized role names');
    if (this.o.roles.length !== table.ids.length + 3 || this.o.profiles.length !== table.ids.length) throw new Error('One Night needs one card per player plus exactly three center cards');
    const profiles = this.o.profiles.map((pr) => ({ ...pr, model: (table.seat(pr.id).meta?.model as string) ?? table.seat(pr.id).player.model }));
    this.state = R.deal(profiles, this.o.roles, table.rng.fork("deal"), this.o.gameId ?? "game_local");
    table.record({ type: "deal", center: this.state.center_cards, cards: Object.fromEntries(this.state.seating_order.map((id) => [id, this.p(id).initial_role])) });
    for (const id of this.state.seating_order) {
      this.speakCount[id] = 0;
      this.turns[id] = 0;
      if (this.cfg.inlineBilingual) {
        const pr = this.o.profiles.find(p => p.id === id)!;
        if (!validZh(pr.persona_zh) || !validZh(pr.name_zh)) throw new Error(`Inline bilingual mode requires Chinese name and persona for seat ${id}`);
        this.p(id).$zh = { persona: pr.persona_zh, night_memory: [] };
      }
      const workspace = table.workspace(id);
      workspace.mount("rules.md", deckRules(this.o.roles));
      workspace.mount("character.md", `${this.p(id).name}\nYour starting card: ${this.p(id).initial_role}. This is not a live view of your card.`);
      table.tellPinned(id, "dealt", `You were dealt: ${this.p(id).initial_role}.`);
    }
    R.applyPassiveInfo(this.state, this.remember);
  }

  systemPrompt(seat: SeatSpec): string {
    const pr = this.o.profiles.find((x) => x.id === seat.id)!;
    const lessons = this.cfg.memory === "lessons" ? (this.o.lessons?.[seat.id] ?? []).slice(-5) : [];
    // Personas normally travel on the seat and are appended by the harness (runGame). Profiles remain a
    // fallback so direct users of this class still get the character without double-injecting it.
    const perspective = seat.persona ? "" : `\n\nPerspective (what tends to catch your attention, not a script or a required move):\n${pr.persona}`;
    return `You are ${seat.name}, a player at a One Night Ultimate Werewolf table of ${this.table.seats.length} AI agents.${perspective}

${deckRules(this.o.roles)}

How you act:
- You act ONLY through tool calls. Plain-text replies are private scratch that nobody sees.
- Tools marked [ENDS TURN] finish your current action. Other tools (${[this.cfg.notebook && "notebook", "transcript", this.cfg.claimsBoard && "claims board"].filter(Boolean).join(", ")})
  are free to use first, but keep it brief.
- Everything you say out loud must be in English.${this.cfg.inlineBilingual ? `\n- This game produces a bilingual record at the point of action. On tools with zh_Hant, supply equivalent, concise Traditional Chinese for each English prose field, with identical claims and no extra information. Only the English speech is broadcast. Keep targets, enums and numbers canonical. Use these names in Chinese prose, never English words: ${this.o.profiles.map(p=>`${p.name}=${p.name_zh}`).join('; ')}. Roles: ${Object.entries(roleZh).map(([en,zh])=>`${en}=${zh}`).join('; ')}.` : ''}
- Play the hand you have. Choose what to reveal, challenge, hold back, or listen for based on what you know and what has actually been said.
- Day discussion is a conversation, not a report. If someone just asked you something, your answer can stand on its own. Once the table has something to respond to, leave room for the reply instead of arguing both sides yourself. If nothing changes what you want to say, listening is fine.
- Never invent private information you were not given. You may lie about it strategically.${lessons.length
      ? `\n\nLessons you wrote for yourself after earlier games (strategy only, every game is new):\n${lessons.map((l) => `- ${l}`).join("\n")}` : ""}`;
  }

  async play(table: Table): Promise<Outcome<WerewolfResult>> {
    await this.playNight();
    await this.day();
    const vote = await this.vote();
    const resolution = R.resolve(this.state, vote);
    const resolve = this.cfg.inlineBilingual ? { ...resolution, $zh: { reason: outcomeZh[resolution.outcome] } } : resolution;
    table.phase("resolve");
    table.broadcast(`GAME OVER: ${resolve.outcome} (${resolve.reason}) Executed: ${resolve.executed.join(", ") || "nobody"}.`, { type: "resolve", ...resolve });
    const { postgame, lessons } = await this.postgame(resolve);
    const chatHistory = this.chat.join("\n") + (this.chat.length ? "\n" : "");
    const day = {
      status: "completed" as const, game_id: this.state.game_id,
      config: {
        mode: "endless_werewolf", debate: this.cfg.debate, review_drafts: this.cfg.reviewDrafts, idle_wake_ms: this.cfg.idleWakeMs, max_live_acts: this.cfg.maxActsPerPlayer, notebook: this.cfg.notebook, claims_board: this.cfg.claimsBoard,
        max_speeches: this.cfg.maxSpeeches, max_speaks_per_player: this.cfg.maxTurnsPerPlayer,
      },
      player_stats: Object.fromEntries(this.state.seating_order.map((id) => [this.p(id).name, { speak_count: this.speakCount[id] }])),
      day_trace: this.dayTrace, chat_history: chatHistory,
      ...(this.cfg.inlineBilingual && { $zh: { chat_history: this.speeches.map(e=>e.$zh!.log_line + '\n').join('') } }),
    };
    return {
      winners: resolve.winners.map((n) => table.idOf(n)),
      summary: `${resolve.outcome}: ${resolve.reason}`,
      result: { ...(this.cfg.inlineBilingual && { inlineBilingual: true }), state: this.state, day, vote, resolve, postgame, chatHistory, newLessons: lessons },
    };
  }

  // -- shared tools ---------------------------------------------------------------
  private infoTools(id: SeatId, includePublic = true): Tool[] {
    const tools: Tool[] = [
      tool({
        name: "my_private_info", description: "Recall your dealt card and what you privately learned at night.",
        params: t.empty(),
        handler: () => ({ you_were_dealt: this.p(id).initial_role, night_knowledge: [...this.p(id).night_memory],
          note: "Your card may have moved since; you only know what is listed here." }),
      }),
    ];
    tools.push(...this.table.workspace(id).tools({ notebook: this.cfg.notebook }));
    if (!includePublic) return tools;
    tools.push(
      tool({
        name: "review_transcript", description: "Re-read the public discussion (optionally only the last N speeches).",
        params: t.object({ last_n: t.int(1, 40) }, { optional: ["last_n"] }),
        handler: (a) => {
          const list = this.speeches.slice(-(a.last_n ?? this.speeches.length));
          return list.length ? list.map((e) => `${e.player_name}${e.target ? ` @${e.target}` : ""}: ${e.speech}`) : "(nobody has spoken yet)";
        },
      }) as Tool,
    );
    if (this.cfg.claimsBoard) {
      tools.push(
        tool({
          name: "claims_board", description: "See every public role claim and who has been accused/defended so far.",
          params: t.empty(),
          handler: () => {
            const claims: Record<string, string> = {};
            const pressure: Record<string, { accused_by: number; defended_by: number }> = {};
            for (const e of this.speeches) {
              if (e.claimed_role) claims[e.player_name] = e.claimed_role;
              if (e.target && (e.stance === "accuse" || e.stance === "defend")) {
                const row = (pressure[e.target] ??= { accused_by: 0, defended_by: 0 });
                row[e.stance === "accuse" ? "accused_by" : "defended_by"]++;
              }
            }
            return { public_role_claims: Object.keys(claims).length ? claims : "(none yet)",
              pressure_on_players: Object.keys(pressure).length ? pressure : "(none yet)",
              speeches_so_far: Object.fromEntries(this.state.seating_order.map((x) => [this.p(x).name, this.speakCount[x]])) };
          },
        }) as Tool,
      );
    }
    return tools;
  }

  private suspicions(id: SeatId) {
    return t.record(this.others(id), t.int(0, 100),
      "Your private 0-100 probability that each OTHER player is on the werewolf team (Werewolf or Minion). Cover every other player.");
  }

  // -- night -------------------------------------------------------------------------
  private nightTools(id: SeatId, role: R.Role, chosen: { done: boolean }): Tool[] {
    const others = this.others(id);
    const thought = t.str({ max: 400, desc: "One or two sentences of private reasoning." });
    const wrap = (fn: () => void) => {
      try {
        fn();
      } catch (e) {
        if (e instanceof R.IllegalAction) throw new ToolRejected(`illegal night action: ${e.message}`);
        throw e;
      }
      chosen.done = true;
      return { ack: this.p(id).night_memory.at(-1) };
    };
    switch (role) {
      case R.ROLE.Werewolf:
        return [tool({
          name: "peek_center_card", description: "You are the lone Werewolf: look at one of the three center cards.", terminal: true,
          params: t.object({ card_index: t.oneOf([0, 1, 2]), thought }),
          handler: (a) => wrap(() => R.werewolfPeek(this.state, id, a.card_index, "agent", this.remember)),
        })];
      case R.ROLE.Seer:
        return [
          tool({
            name: "seer_inspect_player", description: "Look at another player's card.", terminal: true,
            params: t.object({ target: t.oneOf(others), thought }),
            handler: (a) => wrap(() => R.seerInspectPlayer(this.state, id, a.target, "agent", this.remember)),
          }),
          tool({
            name: "seer_inspect_center", description: "Look at two of the three center cards instead.", terminal: true,
            params: t.object({ cards: t.array(t.oneOf([0, 1, 2]), { min: 2, max: 2, unique: true }), thought }),
            handler: (a) => wrap(() => R.seerInspectCenter(this.state, id, a.cards, "agent", this.remember)),
          }),
        ];
      case R.ROLE.Robber:
        return [tool({
          name: "robber_rob", description: "Swap your card with another player's card and look at your new card.", terminal: true,
          params: t.object({ target: t.oneOf(others), thought }),
          handler: (a) => wrap(() => R.robberRob(this.state, id, a.target, "agent", this.remember)),
        })];
      case R.ROLE.Troublemaker:
        return [tool({
          name: "troublemaker_swap", description: "Swap the cards of two OTHER players (you do not see them).", terminal: true,
          params: t.object({ targets: t.array(t.oneOf(others), { min: 2, max: 2, unique: true }), thought }),
          handler: (a) => wrap(() => R.troublemakerSwap(this.state, id, a.targets, "agent", this.remember)),
        })];
      default:
        return [];
    }
  }

  private nightFallback(id: SeatId, role: R.Role): () => unknown {
    const rng = this.table.rng;
    const others = this.others(id);
    return () => {
      if (role === R.ROLE.Werewolf) R.werewolfPeek(this.state, id, rng.int(0, 2), "fallback", this.remember);
      else if (role === R.ROLE.Seer) R.seerInspectPlayer(this.state, id, rng.pick(others), "fallback", this.remember);
      else if (role === R.ROLE.Robber) R.robberRob(this.state, id, rng.pick(others), "fallback", this.remember);
      else R.troublemakerSwap(this.state, id, rng.sample(others, 2), "fallback", this.remember);
      return { fallback: role };
    };
  }

  /** After setup, a human host can use the same ordered night before its wall-clock discussion. */
  async playNight(): Promise<void> {
    const table = this.table;
    table.phase("night", "Night falls. Everyone closes their eyes.");
    const order: [SeatId, R.Role][] = [];
    const wolves = R.holders(this.state, R.ROLE.Werewolf);
    if (wolves.length === 1) order.push([wolves[0], R.ROLE.Werewolf]);
    for (const role of [R.ROLE.Seer, R.ROLE.Robber, R.ROLE.Troublemaker]) for (const id of R.holders(this.state, role)) order.push([id, role]);

    const provenance: Record<string, ActResult> = {};
    for (const [id, role] of order) {           // sequential: night order matters
      const chosen = { done: false };
      const res = await table.ask(id, {
        name: `night:${role}`,
        prompt: `NIGHT. Everyone else is asleep. You wake up as the ${role}. Use your night ability now. Other players: ${this.others(id).join(", ")}.`,
        tools: [...this.nightTools(id, role, chosen).map(this.proseTool), ...this.infoTools(id, false)],
        maxSteps: this.cfg.nightMaxSteps,
        fallback: this.nightFallback(id, role),
      });
      provenance[this.p(id).name] = res;
      const last = this.p(id).night_actions.at(-1);
      table.record({ type: "night_action", role, action: last?.action, target: last?.target, targets: last?.targets, source: res.fallback ? "fallback" : "agent" }, { actor: id });
    }
    for (const id of R.holders(this.state, R.ROLE.Insomniac)) R.insomniacCheck(this.state, id, this.remember);

    for (const tr of this.state.night_trace) {
      const actorId = this.table.idOf(tr.actor);
      const res = provenance[tr.actor];
      Object.assign(tr, { model: this.p(actorId).model, thinking: "off", thought: res?.thought ?? "", latency_ms: res ? res.latencyMs : null });
      if (this.cfg.inlineBilingual && res?.args?.zh_Hant) tr.$zh = res.args.zh_Hant;
      if (res) tr.agent_steps = res.steps;
      for (const a of this.p(actorId).night_actions) {
        if (a.action === tr.action) Object.assign(a, { model: tr.model, thinking: "off", thought: tr.thought, ...(tr.$zh ? { $zh: tr.$zh } : {}), latency_ms: tr.latency_ms });
      }
    }
  }

  // -- day ---------------------------------------------------------------------------
  private addressedSinceLastSpeech(id: SeatId): string[] {
    const name = this.p(id).name;
    let last = -1;
    this.speeches.forEach((e, i) => { if (e.player_name === name) last = i; });
    return this.speeches.slice(last + 1)
      .filter((e) => e.player_name !== name && (e.target === name || e.reply_to === name)).map((e) => e.player_name);
  }

  private speakTools(id: SeatId, box: Record<string, any>, utter?: (u: Utterance) => void): Tool[] {
    const name = this.p(id).name;
    const others = this.others(id);
    const roles = [...new Set(this.o.roles)];
    const nullableName = (desc: string) => t.nullable(t.oneOf(others), desc);
    return [
      tool({
        name: "speak", description: "Say something out loud to the whole table.", terminal: true,
        params: t.object({
          speech: t.str({ max: 1500, desc: "Your words to the table, in English." }),
          target: nullableName("Player your speech is aimed at, or null."),
          reply_to: nullableName("Player whose earlier speech you are answering, or null."),
          stance: t.nullable(t.oneOf(STANCES), "Your attitude toward target (null if no target)."),
          claimed_role: t.nullable(t.oneOf(roles), "Role you publicly claim as your STARTING card in this speech, or null."),
          suspicions: this.suspicions(id),
          thought: t.str({ max: 800, desc: "Private reasoning (not shown to players)." }),
        }),
        handler: (a) => {
          const speech = a.speech.trim();
          if (!speech) throw new ToolRejected("speech is empty");
          if (CJK.test(speech) || CJK.test(a.thought)) throw new ToolRejected("speech and thought must be written entirely in English");
          const norm = normSpeech(speech);
          for (const prev of [...this.speeches.map((e) => normSpeech(e.speech)), ...this.prior]) {
            if (similarity(norm, prev) >= this.cfg.duplicateThreshold) {
              throw new ToolRejected("that is nearly identical to something already said (this game or a past game). Say something new in your own words.");
            }
          }
          const spoken = new Set(this.speeches.map((e) => e.player_name));
          let { target, stance } = a;
          const reply_to = a.reply_to && spoken.has(a.reply_to) ? a.reply_to : null;
          if (stance && !target) target = reply_to;
          if (!target) stance = null;
          Object.assign(box, { ...('zh_Hant' in a && { $zh: a.zh_Hant }), action: "speak", speech, target, reply_to, stance, claimed_role: a.claimed_role, suspicions: a.suspicions, thought: a.thought });
          if (utter) {
            const snapshot = { ...box };
            utter({
              text: speech, to: target, tag: stance, replyToSeat: reply_to ? this.table.idOf(reply_to) : undefined, data: this.speechData({ target, reply_to, stance, claimed_role: a.claimed_role }),
              onAir: (info) => this.recordSpeech(id, snapshot, { live: { at_ms: info.atMs, think_ms: info.thinkMs, stale: info.stale } },
                { latencyMs: info.thinkMs, steps: 0 }, false),
            });
            return { ack: "you start speaking (others hear it once you finish thinking and the floor is free)" };
          }
          return { ack: "said aloud to the table" };
        },
      }),
      tool({
        name: "pass_turn", description: "Give up the floor without speaking.", terminal: true,
        params: t.object({ suspicions: this.suspicions(id), thought: t.str({ max: 300 }) }, { optional: ["thought"] }),
        handler: (a) => { Object.assign(box, { ...('zh_Hant' in a && { $zh: a.zh_Hant }), action: "pass", suspicions: a.suspicions, thought: a.thought ?? "" }); return { ack: "you passed" }; },
      }),
    ].filter((x) => !utter || x.name !== "pass_turn").map(this.proseTool);
  }

  private recordSpeech(id: SeatId, box: Record<string, any>, extra: Pick<SpeechEvent, "bid" | "live">,
    res: { latencyMs: number; steps: number }, announce = true): void {
    const name = this.p(id).name;
    const ts = new Date().toISOString().replace("T", " ").replace(/\.\d+Z$/, " UTC");
    const line = `[${ts}] ${name}${box.target ? ` @${box.target}` : ""}: ${box.speech}`;
    this.chat.push(line);
    this.speakCount[id]++;
    this.turns[id]++;
    const event: SpeechEvent = {
      ...(box.$zh && { $zh: { ...box.$zh, log_line: `[${ts.replace('UTC','世界協調時間')}] ${this.p(id).name_zh}${box.target ? ' @' + this.p(this.table.idOf(box.target)).name_zh : ''}: ${box.$zh.speech}` } }),
      type: "speech", player_name: name, target: box.target ?? null, speech: box.speech, log_line: line, timestamp: ts,
      reply_to: box.reply_to ?? null, stance: box.stance ?? null, claimed_role: box.claimed_role ?? null,
      suspicions: box.suspicions ?? null, thought: box.thought ?? "", model: this.p(id).model, thinking: "off",
      latency_ms: res.latencyMs, source: "agent", agent_steps: res.steps, ...extra,
    };
    this.speeches.push(event);
    this.dayTrace.push(event as unknown as Record<string, unknown>);
    if (announce) this.table.say(id, event.speech, { to: event.target, tag: event.stance, data: this.speechData(event) });
    this.table.record({ type: "speech_meta", suspicions: event.suspicions, thought: event.thought, ...extra }, { actor: id, visibility: [id] });
  }

  private speechData(e: { target: string | null; reply_to: string | null; stance: string | null; claimed_role: string | null }) {
    return { type: "speech", target: e.target, reply_to: e.reply_to, stance: e.stance, claimed_role: e.claimed_role };
  }

  private async day(): Promise<void> {
    const table = this.table;
    table.phase("day", "Day breaks. The discussion begins.");
    if (this.cfg.debate === "live") return this.liveDay();
    table.broadcast(`Players at the table (seating order): ${this.names.join(", ")}. Each round you bid for the floor.`);
    let lastSpeaker: SeatId | null = null;
    await table.floor({
      maxTurns: this.cfg.maxSpeeches,
      minTurnsBeforeQuietEnd: this.cfg.minSpeechesBeforeQuietEnd,
      bidMaxSteps: this.cfg.bidMaxSteps,
      eligible: () => this.state.seating_order.filter((id) => this.turns[id] < this.cfg.maxTurnsPerPlayer),
      bidPrompt: (id, round) => {
        const addressed = this.addressedSinceLastSpeech(id);
        return `ROUND ${round}: bidding for the floor.\n` +
          `Addressed you since you last spoke: ${addressed.length ? addressed.join(", ") : "nobody"}.\n` +
          `You have used ${this.turns[id]}/${this.cfg.maxTurnsPerPlayer} of your turns; ` +
          `${this.speeches.length}/${this.cfg.maxSpeeches} speeches used at this table.\nCall raise_hand or stay_quiet.`;
      },
      bonus: (id) => (this.addressedSinceLastSpeech(id).length ? this.cfg.replyBonus : 0) - (id === lastSpeaker ? this.cfg.repeatSpeakerPenalty : 0),
      take: async (id, bid, round) => {
        const box: Record<string, any> = {};
        const res = await table.ask(id, {
          name: `floor:r${round}`,
          prompt: `You have the floor (round ${round}). Your plan was: ${bid.intent || "(none)"}\nCall speak (or pass_turn).`,
          tools: [...this.speakTools(id, box), ...this.infoTools(id)],
          maxSteps: this.cfg.floorMaxSteps,
          fallback: () => ({ action: "pass" }),
        });
        if (box.action === "speak") {
          this.recordSpeech(id, box, { bid }, res);
          lastSpeaker = id;
          return true;
        }
        this.turns[id]++;          // a pass still uses a turn, so a stuck agent cannot stall the day
        this.dayTrace.push({
          type: "pass", player_name: this.p(id).name, mentioned_recently: this.addressedSinceLastSpeech(id).length > 0,
          ...(box.$zh && { $zh: box.$zh }), thought: box.thought ?? "", model: this.p(id).model, thinking: "off", latency_ms: res.latencyMs,
          source: res.fallback ? "fallback" : "agent", suspicions: box.suspicions ?? null,
        });
        table.broadcast(`${this.p(id).name} passes.`, { type: "pass" }, id);
        return false;
      },
    });
  }

  private async liveDay(): Promise<void> {
    const table = this.table;
    table.broadcast(`Players at the table (seating order): ${this.names.join(", ")}. This is a LIVE discussion lasting ` +
      `${clockLabel(this.cfg.debateMs)}: nobody gives you turns and there is no speech limit — only the clock. ` +
      `Speak whenever you have something to add, or listen and jump in at the right moment. ` +
      `Speaking takes time and others may talk before your words land.`);
    await runLive(table, {
      durationMs: this.cfg.debateMs,
      maxSpeechesPerSeat: this.cfg.maxSpeechesLive,
      maxActsPerSeat: this.cfg.maxActsPerPlayer,
      fixedThinkMs: this.cfg.fixedThinkMs,
      reviewDrafts: this.cfg.reviewDrafts,
      idleWakeMs: this.cfg.idleWakeMs,
      maxSteps: this.cfg.floorMaxSteps,
      prompt: (id, c) => {
        const addressed = this.addressedSinceLastSpeech(id);
        const left = clockLabel(Math.max(0, c.durationMs - c.nowMs));
        return `LIVE DISCUSSION ${clockLabel(c.nowMs)} / ${clockLabel(c.durationMs)} (${left} left). ${c.speeches} speeches so far.\n` +
          `Addressed you since you last spoke: ${addressed.length ? addressed.join(", ") : "nobody"}.\n` +
          "Decide for yourself: speak now, or listen (until any_speech, until you are addressed, or for some seconds).";
      },
      speakTools: (id, utter) => this.speakTools(id, {}, utter),
      infoTools: (id) => this.infoTools(id),
    });
  }

  // -- vote --------------------------------------------------------------------------
  private async vote(): Promise<R.VoteResult> {
    const table = this.table;
    table.phase("vote", "The discussion is over. Everyone votes at once.");
    const boxes: Record<SeatId, Record<string, any>> = {};
    const ids = this.state.seating_order;
    const results = await table.askAll(ids, (id) => {
      const box = (boxes[id] = {});
      return {
        name: "vote",
        prompt: "THE DISCUSSION IS OVER. Vote now: the player(s) with the most votes die. " +
          "Remember your win condition depends on the card you hold NOW, which may differ from the one you were dealt.",
        maxSteps: this.cfg.voteMaxSteps,
        // Declare a missing ballot now; draw replacements in seat order only
        // after the simultaneous decision closes, not in network arrival order.
        fallback: () => null,
        tools: [tool({
          name: "cast_vote", description: "Cast your secret, final vote. Everyone votes at the same time.", terminal: true,
          params: t.object({ target: t.oneOf(this.others(id)), suspicions: this.suspicions(id), thought: t.str({ max: 800 }) }),
          handler: (a) => {
            if (CJK.test(a.thought)) throw new ToolRejected("thought must be in English");
            Object.assign(box, a);
            return { ack: `vote locked for ${a.target}` };
          },
        }) as Tool].map(this.proseTool).concat(this.infoTools(id)),
      };
    });
    const votes: Record<string, string> = {};
    const trace: Record<string, unknown>[] = [];
    ids.forEach((id, i) => {
      const res = results[i];
      const name = this.p(id).name;
      const target = boxes[id].target ?? table.rng.pick(this.others(id));
      votes[name] = target;
      trace.push({
        ...(this.cfg.inlineBilingual && { $zh: { ...boxes[id].zh_Hant, ...(res.fallback && { error: '未收到有效選票，已由系統代投。' }) } }),
        type: "vote", player: name, target, suspicions: boxes[id].suspicions ?? null, thought: boxes[id].thought ?? "",
        model: this.p(id).model, thinking: "off", latency_ms: res.latencyMs, source: res.fallback ? "fallback" : "agent",
        agent_steps: res.steps, ...(res.fallback ? { error: res.error, fallback: target } : {}),
      });
    });
    const { tally, executed } = R.countBallots(votes);
    table.broadcast(`Votes revealed: ${Object.entries(votes).map(([a, b]) => `${a} -> ${b}`).join("; ")}. Executed: ${executed.join(", ")}.`, { type: "vote_reveal", votes, tally, executed });
    return { status: "completed", game_id: this.state.game_id, votes, tally, executed, vote_trace: trace };
  }

  // -- postgame ----------------------------------------------------------------------
  private async postgame(resolve: R.ResolveResult) {
    const table = this.table;
    table.phase("postgame");
    const reveal = Object.entries(resolve.final_roles).map(([n, r]) => `${n}: dealt ${r.initial_role}, ended as ${r.current_role}`).join("; ");
    table.broadcast(`Cards revealed: ${reveal}.`, { type: "reveal" });
    const executed = new Set(resolve.executed);
    const winners = new Set(resolve.winners);
    const boxes: Record<SeatId, Record<string, string>> = {};
    const memory = this.cfg.memory === "lessons";
    await table.askAll(this.state.seating_order, (id) => {
      const box: Record<string, string> = (boxes[id] = {});
      const name = this.p(id).name;
      const tools: Tool[] = [tool({
        name: "give_interview", description: "Give the reporter a 1-2 sentence in-character reaction to the result.", terminal: true,
        params: t.object({ quote: t.str({ max: 600 }), thought: t.str({ max: 400 }) }, { optional: ["thought"] }),
        handler: (a) => {
          if (CJK.test(a.quote)) throw new ToolRejected("quote must be in English");
          box.quote = a.quote.trim();
          if ('zh_Hant' in a) box.quoteZh = (a.zh_Hant as {quote:string}).quote;
          return { ack: "thanks!" };
        },
      }) as Tool];
      if (memory) {
        tools.push(tool({
          name: "write_lesson", description: "Write ONE short strategic lesson to remember in future games (general strategy, not this game's roles).",
          params: t.object({ lesson: t.str({ max: 240 }) }),
          handler: (a) => { box.lesson = a.lesson.trim(); return "lesson saved for future games"; },
        }) as Tool);
      }
      return {
        name: "postgame", maxSteps: this.cfg.postgameMaxSteps, fallback: () => ({}), tools: tools.map(this.proseTool),
        prompt: `You ${winners.has(name) ? "WON" : "LOST"}${executed.has(name) ? " and were voted out" : ""}. ` +
          (memory ? "Write a lesson for yourself, then " : "") + "give the reporter your reaction.",
      };
    });
    const interviews: Record<"dead" | "winners" | "losers", Record<string, unknown>[]> = { dead: [], winners: [], losers: [] };
    const lessons: Record<string, string> = {};
    for (const [name, role] of Object.entries(resolve.final_roles)) {
      const id = table.idOf(name);
      const p = this.p(id);
      const status = winners.has(name) ? "winner" : "loser";
      const dead = executed.has(name);
      interviews[dead ? "dead" : status === "winner" ? "winners" : "losers"].push({
        player_name: name, player_name_zh: p.name_zh, player_name_en: p.name_en, role: role.current_role, team: role.team,
        status, executed: dead, mood: status === "winner" ? (dead ? "defiant" : "relieved") : dead ? "frustrated" : "bitter",
        quote: boxes[id].quote ?? "", ...(boxes[id].quoteZh && { $zh: { quote: boxes[id].quoteZh } }),
        ...(this.cfg.inlineBilingual && !boxes[id].quote && { source: 'fallback', quote: 'No interview was recorded.', $zh: { quote: '系統未收到有效的賽後訪問。' } }),
      });
      if (boxes[id].lesson) lessons[id] = boxes[id].lesson;
    }
    return { postgame: { status: "completed" as const, game_id: this.state.game_id, generated_at: new Date().toISOString(), interviews }, lessons };
  }
}
