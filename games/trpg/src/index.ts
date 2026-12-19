import { tool, t, ToolRejected, type Game, type Table, type SeatSpec } from "@endless-werewolf/core";
import type { SceneImageHook } from "./image-hook.ts";

export type StatName = "might" | "mind" | "shadow";
export type Ending = "victory" | "defeat" | "cliffhanger";

export interface AdventurerSpec {
  name: string;
  maxHp: number;
  stats: Record<StatName, number>;
  items: string[];
  secret: string;
}

export interface PartyMemberState {
  name: string;
  hp: number;
  maxHp: number;
  stats: Record<StatName, number>;
  items: string[];
}

export interface SceneAction {
  speaker: string;
  intent: string;
  stat: StatName;
  used_item?: string;
  speech: string;
  zh?: string;
}

export interface DiceRoll {
  player: string;
  stat: StatName;
  d20: number;
  modifier: number;
  total: number;
  dc: number;
  success: boolean;
  crit: "success" | "fail" | null;
  reason: string;
  reason_zh?: string;
}

export interface StateChange {
  player: string;
  hp_delta: number;
  hp_after: number;
  add_item?: string;
  remove_item?: string;
  note: string;
  note_zh?: string;
}

export interface TrpgScene {
  scene: number;
  title: string;
  title_zh?: string;
  location: string;
  location_zh?: string;
  narration: string;
  narration_zh?: string;
  image_prompt: string;
  image_path?: string;
  actions: SceneAction[];
  rolls: DiceRoll[];
  state_changes: StateChange[];
  outcome: string;
  outcome_zh?: string;
}

export interface TrpgReport {
  adventure: { title: string; title_zh: string; premise: string; premise_zh: string };
  gm: string;
  players: string[];
  models?: Record<string, string>;
  party_start: PartyMemberState[];
  party_end: PartyMemberState[];
  scenes: TrpgScene[];
  ending: Ending;
}

export interface TrpgScenario {
  title: string;
  title_zh: string;
  premise: string;
  premise_zh: string;
  gm_dossier: string;
  /** Optional per-adventurer private hook overrides keyed by seat name (e.g. "The Warden"). */
  hooks?: Partial<Record<string, string>>;
  /** Optional per-adventurer starting item overrides keyed by seat name. */
  items?: Partial<Record<string, string[]>>;
}

export interface TrpgOptions {
  maxScenes?: number;
  bilingual?: boolean;
  zhNames?: Record<string, string>;
  adventurers?: Partial<Record<string, Omit<AdventurerSpec, "name">>>;
  scenario?: "default" | "improvise" | TrpgScenario;
  theme?: string;
  onSceneImage?: SceneImageHook;
}

export const ADVENTURE = {
  title: "The Sunken Observatory",
  title_zh: "沉沒星象台",
  premise: "Three adventurers descend into a half-flooded tidal observatory to recover a vanished astronomer's sealed star ledger before high tide seals the dome.",
  premise_zh: "三位冒險者趁漲潮封頂前潛入半淹的潮汐星象台，尋找失蹤天文學家藏匿的封印星象日誌。",
};

export const RULES = `Tabletop RPG: Seat 1 is the Game Master (GM) who frames each scene, calls deterministic d20 skill checks (might, mind, or shadow vs DC 5-20), whispers private discoveries to individual players, adjusts HP/items, and concludes scenes. The other seats are adventurers with HP, three stat modifiers (might, mind, shadow), inventory items, and private personal hooks. Every dice roll is rolled by the table rules engine, never invented. Adventurers can only use items currently in their inventory. If all adventurers drop to 0 HP the expedition fails.`;

const GM_SECRET_DOSSIER = `GM PRIVATE DOSSIER (never read verbatim to players; reveal through play and whispers):
- Location 1: The Flooded Entry Stair. A loose bronze gear jams the tide-gate (might DC 13 to pry, or shadow DC 12 to pick the clutch).
- Location 2: The Orrery Hall. The chief astronomer hid the Brass Astrolabe Key inside the hollow brass moon-sphere (mind DC 13 to decode the star plaque; whispering the exact lunar phase "waning gibbous" to the checker).
- Location 3: The Tidal Vault. A saltwater pressure trap guards the Sealed Logbook (shadow DC 14 to disarm, or mind DC 13 to set the lunar dial to waning gibbous; failing costs 3-5 HP from a freezing surge).
- Climax: Escaping with the Sealed Logbook before the skylight slams shut counts as "victory".`;

export const DEFAULT_SCENARIO: TrpgScenario = {
  ...ADVENTURE,
  gm_dossier: GM_SECRET_DOSSIER,
};

const IMPROVISE_SEEDS = [
  "A snowbound alpine clockwork express train halted on a stone viaduct at midnight after its diplomat courier vanishes from a locked sleeper car.",
  "A crumbling subterranean amber-and-glass archive beneath a desert citadel where a stolen treaty seal is ticking toward incineration.",
  "A fog-shrouded cliffside lighthouse powered by an ancient resonant bell whose keeper disappeared moments before a ghost fleet approaches the shoals.",
  "A sunken Venetian glassworks masquerade where the master alchemist's ledger was swapped inside a flooded canal vault before dawn.",
];

const DEFAULT_SPECS: Omit<AdventurerSpec, "name">[] = [
  { maxHp: 14, stats: { might: 3, mind: 0, shadow: 1 }, items: ["Brass Lantern", "Iron Crowbar"], secret: "You guarded the missing astronomer and know a brass key is hidden inside the dome." },
  { maxHp: 10, stats: { might: -1, mind: 3, shadow: 1 }, items: ["Star Chart", "Silver Chalk"], secret: "The tide-lock only reverses safely when set to waning gibbous; forcing it floods the vault." },
  { maxHp: 11, stats: { might: 0, mind: 1, shadow: 3 }, items: ["Brass Lockpicks", "Smoke Vial"], secret: "A collector offered twenty gold for the Sealed Logbook intact." },
];

const FALLBACK_SCENES = [
  { title: "The Flooded Stair", title_zh: "淹水石階", location: "Observatory Threshold", location_zh: "星象台入口", narration: "Cold seawater laps at the cracked marble steps beneath the rusted tide-gate. Above you, a brass lantern sways inside the darkened dome.", narration_zh: "冰冷的海水拍打著鏽蝕潮閘下龜裂的大理石階，頭頂幽暗穹頂內一盞黃銅提燈微微搖晃。", prompt: "Moody European tabletop board game illustration of a flooded stone observatory stairwell under moonlight, rusted brass tide-gate, warm lantern glow, dark emerald and antique brass palette, no text" },
  { title: "The Clockwork Orrery", title_zh: "發條星象廳", location: "Central Rotunda", location_zh: "中央圓廳", narration: "Suspended brass rings tick unevenly above a waist-deep pool. Etched star plaques glint beside a hollow lunar sphere.", narration_zh: "懸掛的黃銅星環在及腰積水上方不規律地滴答轉動，銘刻星圖的銅牌在空心月相球旁閃著微光。", prompt: "Moody European tabletop board game illustration of an ancient clockwork brass orrery inside a flooded gothic dome, glowing star plaques, warm candlelight on dark water, no text" },
  { title: "The Tidal Vault", title_zh: "潮汐密庫", location: "Inner Sanctum", location_zh: "內層密室", narration: "Behind the groaning iron iris sits the astronomer's desk and a wax-sealed logbook, while rising seawater hisses through the floor vents.", narration_zh: "在發出低鳴的鐵製光圈門後方，天文學家的書桌上放著火漆封印的星象日誌，漲潮海水正從地底氣孔嘶嘶湧入。", prompt: "Moody European tabletop board game illustration of a sunken stone vault with a brass lunar dial and a crimson wax-sealed leather logbook on an oak desk, rising mist and candlelight, no text" },
  { title: "The Rising Tide", title_zh: "漲潮突圍", location: "Dome Skylight", location_zh: "穹頂天窗", narration: "The tide-lock shudders as the sea surges up the spiral ramp; moonlight spills through the open brass skylight overhead.", narration_zh: "潮汐機關劇烈震動，海水沿螺旋坡道急速上湧，月光從頭頂敞開的黃銅天窗傾瀉而下。", prompt: "Moody European tabletop board game illustration of adventurers escaping up a spiral stone staircase inside a flooding brass observatory toward a moonlit skylight, dramatic amber and moonlight, no text" },
];

export function rollD20(d20: number, modifier: number, dc: number): { total: number; success: boolean; crit: "success" | "fail" | null } {
  const total = d20 + modifier;
  const crit = d20 === 20 ? "success" : d20 === 1 ? "fail" : null;
  const success = d20 === 20 || (d20 !== 1 && total >= dc);
  return { total, success, crit };
}

function hasCjk(s: unknown): s is string {
  return typeof s === "string" && /[\u3400-\u9fff]/u.test(s);
}

function cloneParty(map: Map<string, PartyMemberState>, ids: readonly string[]): PartyMemberState[] {
  return ids.map((id) => {
    const m = map.get(id)!;
    return { name: m.name, hp: m.hp, maxHp: m.maxHp, stats: { ...m.stats }, items: [...m.items] };
  });
}

export class TrpgAdventure implements Game<TrpgReport> {
  readonly id = "trpg";
  readonly title = "Tabletop RPG";
  readonly minSeats = 4;
  readonly maxSeats = 4;

  private gmId = "";
  private partyIds: string[] = [];
  private party = new Map<string, PartyMemberState>();
  private activeAdventure = { ...ADVENTURE };
  private readonly options: TrpgOptions;

  constructor(options: TrpgOptions = {}) {
    this.options = options;
  }

  private isImprovised(): boolean {
    return this.options.scenario === "improvise";
  }

  private resolvedScenario(): TrpgScenario {
    const sc = this.options.scenario;
    if (sc && typeof sc === "object") return sc;
    return DEFAULT_SCENARIO;
  }

  private formatCharacterCard(name: string, member: PartyMemberState, secret?: string): string {
    const lines = [
      `Character: ${name}`,
      `HP: ${member.hp}/${member.maxHp}`,
      `Stats: might ${member.stats.might >= 0 ? "+" : ""}${member.stats.might}, mind ${member.stats.mind >= 0 ? "+" : ""}${member.stats.mind}, shadow ${member.stats.shadow >= 0 ? "+" : ""}${member.stats.shadow}`,
      `Inventory: ${member.items.join(", ")}`,
    ];
    if (secret) lines.push(`Private Hook (keep secret unless you choose to reveal it): ${secret}`);
    return lines.join("\n");
  }

  private zhNameGuide(): string {
    const pairs = Object.entries(this.options.zhNames ?? {});
    return pairs.length
      ? ` In Traditional Chinese fields refer to characters by these names, never English: ${pairs.map(([en, zh]) => `${en}=${zh}`).join("; ")}.`
      : "";
  }

  setup(table: Table): void {
    if (new Set(table.seats.map((s) => s.name)).size !== table.seats.length) {
      throw new Error("TRPG needs unique seat names");
    }
    this.gmId = table.ids[0];
    this.partyIds = table.ids.slice(1);
    this.party.clear();
    table.workspace(this.gmId).mount("rules.md", RULES);

    if (this.isImprovised()) {
      this.activeAdventure = { ...ADVENTURE };
      this.partyIds.forEach((id, idx) => {
        const name = table.name(id);
        const spec = this.options.adventurers?.[name] ?? DEFAULT_SPECS[idx % DEFAULT_SPECS.length];
        const member: PartyMemberState = {
          name,
          hp: spec.maxHp,
          maxHp: spec.maxHp,
          stats: { ...spec.stats },
          items: [...spec.items],
        };
        this.party.set(id, member);
        table.workspace(id).mount("rules.md", RULES);
      });
      table.tell(this.gmId, `You are the Game Master (${table.name(this.gmId)}). In the opening prep step you will invent an original tabletop mystery scenario, secret dossier, and seat-private personal hooks for the party.`);
      return;
    }

    const sc = this.resolvedScenario();
    this.activeAdventure = {
      title: sc.title,
      title_zh: sc.title_zh,
      premise: sc.premise,
      premise_zh: sc.premise_zh,
    };
    table.workspace(this.gmId).mount("scenario.md", sc.gm_dossier);
    table.tellPinned(this.gmId, "dossier", `You are the Game Master (${table.name(this.gmId)}). ${sc.gm_dossier}`);

    this.partyIds.forEach((id, idx) => {
      const name = table.name(id);
      const spec = this.options.adventurers?.[name] ?? DEFAULT_SPECS[idx % DEFAULT_SPECS.length];
      const overrideItems = sc.items?.[name];
      const member: PartyMemberState = {
        name,
        hp: spec.maxHp,
        maxHp: spec.maxHp,
        stats: { ...spec.stats },
        items: overrideItems?.length ? [...overrideItems] : [...spec.items],
      };
      this.party.set(id, member);
      const secret = sc.hooks?.[name] ?? spec.secret;
      const card = this.formatCharacterCard(name, member, secret);
      table.workspace(id).mount("rules.md", RULES);
      table.workspace(id).mount("character.md", card);
      table.tellPinned(id, "initial-character", card);
    });
  }

  systemPrompt(seat: SeatSpec): string {
    const isGm = seat.id === this.gmId;
    const bilingualNote = this.options.bilingual
      ? ` Provide paired English and written Traditional Chinese for public narration/dialogue in the same tool call; only English is relayed to other seats.${this.zhNameGuide()}`
      : " Use concise, vivid English for public narration and dialogue.";
    const settingNote = this.isImprovised() ? "an original tabletop RPG mystery" : `"${this.activeAdventure.title}"`;
    if (isGm) {
      return `You are ${seat.name}, the Game Master for ${settingNote}. ${RULES} Frame scenes crisply, call fair d20 checks via roll_check (never invent dice numbers), whisper private discoveries to specific players when earned, and advance the mystery toward a decisive conclusion.${bilingualNote}`;
    }
    return `You are ${seat.name}, an adventurer exploring ${settingNote}. ${RULES} Stay in character, cooperate or pursue your private hook tactfully, only use items you actually carry, and declare concrete actions so the GM can adjudicate them.${bilingualNote}`;
  }

  private partyStatusSummary(table: Table): string {
    return this.partyIds.map((id) => {
      const m = this.party.get(id)!;
      const items = m.items.length ? m.items.join(", ") : "none";
      return `${table.name(id)} (HP ${m.hp}/${m.maxHp}, might ${m.stats.might >= 0 ? "+" : ""}${m.stats.might}, mind ${m.stats.mind >= 0 ? "+" : ""}${m.stats.mind}, shadow ${m.stats.shadow >= 0 ? "+" : ""}${m.stats.shadow}, items: [${items}])`;
    }).join(" | ");
  }

  async play(table: Table) {
    const maxScenes = Math.max(1, Math.min(8, this.options.maxScenes ?? 4));
    const scenes: TrpgScene[] = [];
    let ending: Ending = "cliffhanger";
    const bi = Boolean(this.options.bilingual);

    if (this.isImprovised()) {
      table.phase("prep", "GM drafts an original scenario.");
      const themeHint = this.options.theme?.trim() || table.rng.pick(IMPROVISE_SEEDS);
      const pNames = this.partyIds.map((id) => table.name(id));
      const drafted = await table.ask(this.gmId, {
        name: "gm-draft-scenario",
        prompt: `Before Scene 1 begins, invent a completely original, atmospheric ${maxScenes}-scene tabletop mystery inspired by this seed: "${themeHint}". Do NOT reuse The Sunken Observatory. Party seats: ${pNames.map((n, i) => `seat ${i + 1} = ${n}`).join(", ")}. Call design_scenario with a crisp title, public 1-2 sentence premise, a private GM dossier (3-4 locations, puzzles/hazards with DCs 11-15, hidden twists, and clear victory condition), plus one private personal hook and 2 thematic starting items for each adventurer.`,
        maxSteps: 3,
        fallback: () => ({
          title: "The Midnight Viaduct",
          premise: "Three travelers board a halted alpine clockwork express to recover a stolen diplomatic cipher before the bridge collapses at dawn.",
          ...(bi ? {
            title_zh: "午夜高架快車",
            premise_zh: "三位旅人登上受困雪山石橋的發條快車，必須在黎明橋塌前找回失竊的外交密函。",
          } : {}),
          gm_dossier: "GM PRIVATE DOSSIER: Car 1 (Dining Car) has a locked bulkhead (might DC 13 or shadow DC 12). Car 2 (Clockwork Engine) hides the Conductor's Brass Key inside the pressure gauge (mind DC 13). Car 3 (Mail Vault) has a steam-release trap guarding the Diplomatic Cipher (shadow DC 14 or mind DC 13). Escaping with the Diplomatic Cipher counts as victory.",
          hook_1: "You once escorted the vanished courier and recognize the brass seal on the cipher case.",
          hook_2: "You know the steam vault vents safely only when the firebox damper is set to quarter-draw.",
          hook_3: "A rival envoy promised thirty silver if the cipher reaches them unbroken.",
          items_1: ["Signal Lantern", "Coupling Wrench"],
          items_2: ["Railway Timetable", "Silver Chalk"],
          items_3: ["Skeleton Keys", "Smoke Vial"],
        }),
        tools: [
          tool({
            name: "design_scenario",
            description: "Establish the original adventure premise, GM-only secret dossier, and seat-private adventurer hooks & gear.",
            terminal: true,
            params: t.object({
              title: t.str({ max: 90 }),
              premise: t.str({ max: 360 }),
              ...(bi ? {
                title_zh: t.str({ max: 90, desc: "Traditional Chinese adventure title." }),
                premise_zh: t.str({ max: 360, desc: "Traditional Chinese public premise." }),
              } : {}),
              gm_dossier: t.str({ max: 1400, desc: "GM-only secret mystery dossier with locations, hazards, DCs, and win condition." }),
              hook_1: t.str({ max: 260, desc: `Private secret hook for ${pNames[0]} only.` }),
              hook_2: t.str({ max: 260, desc: `Private secret hook for ${pNames[1]} only.` }),
              hook_3: t.str({ max: 260, desc: `Private secret hook for ${pNames[2]} only.` }),
              items_1: t.array(t.str({ max: 48 }), { min: 2, max: 3, desc: `2-3 starting items for ${pNames[0]}.` }),
              items_2: t.array(t.str({ max: 48 }), { min: 2, max: 3, desc: `2-3 starting items for ${pNames[1]}.` }),
              items_3: t.array(t.str({ max: 48 }), { min: 2, max: 3, desc: `2-3 starting items for ${pNames[2]}.` }),
            }),
            handler: (a) => {
              const title = a.title.trim();
              const premise = a.premise.trim();
              const dossier = a.gm_dossier.trim();
              if (!title || !premise || !dossier) throw new ToolRejected("title, premise, and gm_dossier must be non-empty.");
              if (bi && (!hasCjk(a.title_zh) || !hasCjk(a.premise_zh))) {
                throw new ToolRejected("Provide written Traditional Chinese for title_zh and premise_zh.");
              }
              return {
                title,
                premise,
                ...(bi ? { title_zh: String(a.title_zh).trim(), premise_zh: String(a.premise_zh).trim() } : {}),
                gm_dossier: dossier,
                hook_1: a.hook_1.trim(),
                hook_2: a.hook_2.trim(),
                hook_3: a.hook_3.trim(),
                items_1: a.items_1.map((x) => x.trim()).filter(Boolean),
                items_2: a.items_2.map((x) => x.trim()).filter(Boolean),
                items_3: a.items_3.map((x) => x.trim()).filter(Boolean),
              };
            },
          }),
        ],
      });

      const d = drafted.value as {
        title: string; title_zh?: string; premise: string; premise_zh?: string;
        gm_dossier: string; hook_1: string; hook_2: string; hook_3: string;
        items_1?: string[]; items_2?: string[]; items_3?: string[];
      };
      this.activeAdventure = {
        title: d.title,
        title_zh: d.title_zh || d.title,
        premise: d.premise,
        premise_zh: d.premise_zh || d.premise,
      };
      const dossierDoc = `GM PRIVATE DOSSIER (never read verbatim to players; reveal through play and whispers):\n${d.gm_dossier}`;
      table.workspace(this.gmId).mount("scenario.md", dossierDoc);
      table.tellPinned(this.gmId, "dossier", dossierDoc);

      const hooks = [d.hook_1, d.hook_2, d.hook_3];
      const kits = [d.items_1, d.items_2, d.items_3];
      this.partyIds.forEach((id, idx) => {
        const m = this.party.get(id)!;
        const kit = kits[idx];
        if (kit && kit.length >= 1) m.items = [...new Set(kit)];
        const card = this.formatCharacterCard(m.name, m, hooks[idx]);
        table.workspace(id).mount("character.md", card);
        table.tellPinned(id, "initial-character", card);
      });
    }

    const partyStart = cloneParty(this.party, this.partyIds);
    table.broadcast(`Adventure begins: ${this.activeAdventure.title}. ${this.activeAdventure.premise}`);

    for (let sceneNum = 1; sceneNum <= maxScenes; sceneNum++) {
      const livingParty = this.partyIds.filter((id) => this.party.get(id)!.hp > 0);
      if (!livingParty.length) {
        ending = "defeat";
        break;
      }

      table.phase(`scene-${sceneNum}`, `Scene ${sceneNum}.`);

      // 1. GM frames the scene + emits image_prompt for optional external image script
      const fb = FALLBACK_SCENES[(sceneNum - 1) % FALLBACK_SCENES.length];
      const gmFrame = await table.ask(this.gmId, {
        name: `gm-scene-${sceneNum}`,
        prompt: `Frame Scene ${sceneNum} of ${maxScenes}. Current party status: ${this.partyStatusSummary(table)}. Call narrate_scene with a concise title, location, 2-4 sentences of narration, and a rich visual image_prompt (painterly board game illustration, no text).`,
        maxSteps: 3,
        fallback: () => ({
          title: fb.title,
          location: fb.location,
          narration: fb.narration,
          image_prompt: fb.prompt,
          ...(bi ? { title_zh: fb.title_zh, location_zh: fb.location_zh, narration_zh: fb.narration_zh } : {}),
        }),
        tools: [
          ...table.workspace(this.gmId).tools({ notebook: true }),
          tool({
            name: "narrate_scene",
            description: "Set the scene for the party and provide an illustration prompt.",
            terminal: true,
            params: t.object({
              title: t.str({ max: 100 }),
              location: t.str({ max: 100 }),
              narration: t.str({ max: 800 }),
              image_prompt: t.str({ max: 450, desc: "Painterly tabletop illustration prompt (English, no text in image)." }),
              ...(bi ? {
                title_zh: t.str({ max: 100, desc: "Traditional Chinese scene title." }),
                location_zh: t.str({ max: 100, desc: "Traditional Chinese location name." }),
                narration_zh: t.str({ max: 800, desc: "Traditional Chinese narration." }),
              } : {}),
            }),
            handler: (a) => {
              const title = a.title.trim();
              const location = a.location.trim();
              const narration = a.narration.trim();
              const image_prompt = a.image_prompt.trim();
              if (!title || !location || !narration || !image_prompt) {
                throw new ToolRejected("Provide non-empty title, location, narration, and image_prompt.");
              }
              if (bi && (!hasCjk(a.title_zh) || !hasCjk(a.location_zh) || !hasCjk(a.narration_zh))) {
                throw new ToolRejected("Provide written Traditional Chinese for title_zh, location_zh, and narration_zh.");
              }
              return {
                title, location, narration, image_prompt,
                ...(bi ? {
                  title_zh: String(a.title_zh).trim(),
                  location_zh: String(a.location_zh).trim(),
                  narration_zh: String(a.narration_zh).trim(),
                } : {}),
              };
            },
          }),
        ],
      });

      const framed = gmFrame.value as {
        title: string; location: string; narration: string; image_prompt: string;
        title_zh?: string; location_zh?: string; narration_zh?: string;
      };

      const imagePath = this.options.onSceneImage
        ? await this.options.onSceneImage({
          scene: sceneNum,
          title: framed.title,
          location: framed.location,
          prompt: framed.image_prompt,
          aspect: "16:9",
        })
        : null;

      const sceneRec: TrpgScene = {
        scene: sceneNum,
        title: framed.title,
        ...(framed.title_zh ? { title_zh: framed.title_zh } : {}),
        location: framed.location,
        ...(framed.location_zh ? { location_zh: framed.location_zh } : {}),
        narration: framed.narration,
        ...(framed.narration_zh ? { narration_zh: framed.narration_zh } : {}),
        image_prompt: framed.image_prompt,
        ...(imagePath ? { image_path: imagePath } : {}),
        actions: [],
        rolls: [],
        state_changes: [],
        outcome: "",
      };
      scenes.push(sceneRec);

      table.broadcast(`[Scene ${sceneNum}: ${sceneRec.title} — ${sceneRec.location}] ${sceneRec.narration}`);

      // 2. Each living adventurer speaks and declares a concrete action
      for (const id of livingParty) {
        const member = this.party.get(id)!;
        const bestStat = (["might", "mind", "shadow"] as const).reduce((a, b) => member.stats[b] > member.stats[a] ? b : a);
        const res = await table.ask(id, {
          name: `action-${sceneNum}-${id}`,
          prompt: `Scene ${sceneNum} (${sceneRec.title}). Your HP: ${member.hp}/${member.maxHp}. Your items: [${member.items.join(", ") || "none"}]. Speak to your party and declare one concrete action via declare_action.`,
          maxSteps: 3,
          fallback: () => ({
            speech: `I inspect the ${sceneRec.location.toLowerCase()} carefully and stay ready.`,
            intent: `Investigate ${sceneRec.location} using ${bestStat}`,
            stat: bestStat,
            ...(bi ? { zh: `我仔細觀察${sceneRec.location_zh ?? "眼前環境"}並保持戒備。` } : {}),
          }),
          tools: [
            ...table.workspace(id).tools({ notebook: true }),
            tool({
              name: "declare_action",
              description: "Speak in character and declare your action for the GM to resolve.",
              terminal: true,
              params: t.object({
                speech: t.str({ max: 600, desc: "What you say aloud to the party." }),
                intent: t.str({ max: 220, desc: "Concrete physical or investigative action you attempt." }),
                stat: t.oneOf(["might", "mind", "shadow"] as const),
                use_item: t.nullable(t.str({ max: 80, desc: "Optional item from your inventory to use." })),
                ...(bi ? { zh: t.str({ max: 600, desc: "Equivalent written Traditional Chinese speech." }) } : {}),
              }),
              handler: (a) => {
                const speech = a.speech.trim();
                const intent = a.intent.trim();
                const useItem = typeof a.use_item === "string" && a.use_item.trim() ? a.use_item.trim() : undefined;
                if (!speech || !intent) throw new ToolRejected("Provide both speech and intent.");
                if (useItem && !member.items.includes(useItem)) {
                  throw new ToolRejected(`You do not carry "${useItem}". Current inventory: ${member.items.join(", ") || "empty"}.`);
                }
                if (bi && !hasCjk(a.zh)) throw new ToolRejected("Provide written Traditional Chinese in zh.");
                return {
                  speech, intent, stat: a.stat as StatName,
                  ...(useItem ? { use_item: useItem } : {}),
                  ...(bi ? { zh: String(a.zh).trim() } : {}),
                };
              },
            }),
          ],
        });

        const act = res.value as { speech: string; intent: string; stat: StatName; use_item?: string; zh?: string };
        sceneRec.actions.push({
          speaker: member.name,
          intent: act.intent,
          stat: act.stat,
          ...(act.use_item ? { used_item: act.use_item } : {}),
          speech: act.speech,
          ...(act.zh ? { zh: act.zh } : {}),
        });
        const itemNote = act.use_item ? ` [uses ${act.use_item}]` : "";
        table.say(id, `${act.speech} (Action: ${act.intent}${itemNote})`);
      }

      // 3. GM adjudicates via deterministic d20 roll_check, private whisper_player, adjust_party, and conclude_scene
      const partyNames = livingParty.map((id) => table.name(id));
      const rollRng = table.rng.fork(`scene-${sceneNum}-rolls`);
      let rollCount = 0;
      const isFinalScene = sceneNum === maxScenes;

      const gmResolve = await table.ask(this.gmId, {
        name: `gm-resolve-${sceneNum}`,
        prompt: `Adjudicate Scene ${sceneNum} (${sceneRec.title}). Call roll_check for risky actions (at least one check per scene), optionally whisper_player for private discoveries or adjust_party for HP/items, then finish with conclude_scene.${isFinalScene ? " This is the final scene: choose adventure_status 'victory' or 'defeat'." : ""}`,
        maxSteps: 9,
        fallback: () => {
          // Ensure at least one deterministic d20 roll even under fallback/mock
          if (rollCount === 0 && livingParty.length) {
            const targetId = livingParty[(sceneNum - 1) % livingParty.length];
            const m = this.party.get(targetId)!;
            const act = sceneRec.actions.find((a) => a.speaker === m.name);
            const stat: StatName = act?.stat ?? "mind";
            const d20 = rollRng.int(1, 20);
            const dc = 12;
            const { total, success, crit } = rollD20(d20, m.stats[stat], dc);
            sceneRec.rolls.push({
              player: m.name, stat, d20, modifier: m.stats[stat], total, dc, success, crit,
              reason: act?.intent ?? "Navigate the chamber's hazard",
              ...(bi ? { reason_zh: "應對現場危機考驗" } : {}),
            });
            table.broadcast(`Check: ${m.name} (${stat}) rolled d20(${d20}) ${m.stats[stat] >= 0 ? "+" : ""}${m.stats[stat]} = ${total} vs DC ${dc} → ${success ? "SUCCESS" : "FAIL"}.`);
          }
          return {
            outcome: isFinalScene ? "The final gamble settles as the party breaks free into the night with hard-won answers." : "The dust settles after a tense exchange, revealing the path deeper into the mystery.",
            ...(bi ? {
              outcome_zh: isFinalScene ? "最後的豪賭塵埃落定，隊伍帶著得來不易的真相衝入夜色。" : "緊張的交鋒暫告段落，通往謎團更深處的道路就此敞開。",
            } : {}),
            adventure_status: (isFinalScene ? "victory" : "continue") as "continue" | "victory" | "defeat",
          };
        },
        tools: [
          ...table.workspace(this.gmId).tools({ notebook: true }),
          tool({
            name: "roll_check",
            description: "Roll a deterministic d20 skill check for an adventurer against a DC (5-20).",
            params: t.object({
              player: t.oneOf(partyNames),
              stat: t.oneOf(["might", "mind", "shadow"] as const),
              dc: t.int(5, 20),
              reason: t.str({ max: 180 }),
              ...(bi ? { reason_zh: t.str({ max: 180, desc: "Traditional Chinese reason for the check." }) } : {}),
            }),
            handler: (a) => {
              if (bi && !hasCjk(a.reason_zh)) throw new ToolRejected("Provide Traditional Chinese in reason_zh.");
              const targetId = table.idOf(a.player);
              const m = this.party.get(targetId)!;
              const stat = a.stat as StatName;
              const mod = m.stats[stat];
              const d20 = rollRng.int(1, 20);
              rollCount += 1;
              const { total, success, crit } = rollD20(d20, mod, a.dc);
              const roll: DiceRoll = {
                player: m.name, stat, d20, modifier: mod, total, dc: a.dc, success, crit,
                reason: a.reason.trim(),
                ...(bi ? { reason_zh: String(a.reason_zh).trim() } : {}),
              };
              sceneRec.rolls.push(roll);
              table.broadcast(`Check: ${m.name} (${stat} — ${roll.reason}) rolled d20(${d20}) ${mod >= 0 ? "+" : ""}${mod} = ${total} vs DC ${a.dc} → ${success ? "SUCCESS" : "FAIL"}.`);
              return roll;
            },
          }),
          tool({
            name: "whisper_player",
            description: "Send a seat-private clue or secret perception result to one adventurer only.",
            params: t.object({
              player: t.oneOf(partyNames),
              secret: t.str({ max: 320 }),
            }),
            handler: (a) => {
              const targetId = table.idOf(a.player);
              table.tell(targetId, `[GM whisper] ${a.secret.trim()}`);
              return { delivered_to: a.player };
            },
          }),
          tool({
            name: "adjust_party",
            description: "Adjust an adventurer's HP (-6 to +6) or add/remove an inventory item.",
            params: t.object({
              player: t.oneOf(partyNames),
              hp_delta: t.int(-6, 6),
              add_item: t.nullable(t.str({ max: 80 })),
              remove_item: t.nullable(t.str({ max: 80 })),
              note: t.str({ max: 180 }),
              ...(bi ? { note_zh: t.str({ max: 180, desc: "Traditional Chinese state change note." }) } : {}),
            }),
            handler: (a) => {
              if (bi && !hasCjk(a.note_zh)) throw new ToolRejected("Provide Traditional Chinese in note_zh.");
              const targetId = table.idOf(a.player);
              const m = this.party.get(targetId)!;
              const nextHp = Math.max(0, Math.min(m.maxHp, m.hp + a.hp_delta));
              const appliedDelta = nextHp - m.hp;
              m.hp = nextHp;
              const cleanItem = (v: unknown) => {
                if (typeof v !== "string") return undefined;
                const s = v.trim();
                return !s || /^(null|none|n\/a)$/i.test(s) ? undefined : s;
              };
              const addItem = cleanItem(a.add_item);
              const removeItem = cleanItem(a.remove_item);
              if (addItem && !m.items.includes(addItem)) m.items.push(addItem);
              if (removeItem) m.items = m.items.filter((x) => x !== removeItem);
              const change: StateChange = {
                player: m.name,
                hp_delta: appliedDelta,
                hp_after: m.hp,
                ...(addItem ? { add_item: addItem } : {}),
                ...(removeItem ? { remove_item: removeItem } : {}),
                note: a.note.trim(),
                ...(bi ? { note_zh: String(a.note_zh).trim() } : {}),
              };
              sceneRec.state_changes.push(change);
              table.broadcast(`Status: ${m.name} HP ${m.hp}/${m.maxHp} (${change.note}).`);
              return { hp: m.hp, maxHp: m.maxHp, items: [...m.items] };
            },
          }),
          tool({
            name: "conclude_scene",
            description: "Conclude the current scene and decide whether the adventure continues or ends.",
            terminal: true,
            params: t.object({
              outcome: t.str({ max: 600 }),
              adventure_status: t.oneOf(["continue", "victory", "defeat"] as const),
              ...(bi ? { outcome_zh: t.str({ max: 600, desc: "Traditional Chinese scene conclusion." }) } : {}),
            }),
            handler: (a) => {
              const outcome = a.outcome.trim();
              if (!outcome) throw new ToolRejected("Provide a non-empty outcome.");
              if (bi && !hasCjk(a.outcome_zh)) throw new ToolRejected("Provide Traditional Chinese in outcome_zh.");
              return {
                outcome,
                adventure_status: a.adventure_status as "continue" | "victory" | "defeat",
                ...(bi ? { outcome_zh: String(a.outcome_zh).trim() } : {}),
              };
            },
          }),
        ],
      });

      const resolved = gmResolve.value as { outcome: string; outcome_zh?: string; adventure_status: "continue" | "victory" | "defeat" };
      sceneRec.outcome = resolved.outcome;
      if (resolved.outcome_zh) sceneRec.outcome_zh = resolved.outcome_zh;
      table.broadcast(`[Scene ${sceneNum} Resolution] ${sceneRec.outcome}`);

      const stillAlive = this.partyIds.some((id) => this.party.get(id)!.hp > 0);
      if (!stillAlive || resolved.adventure_status === "defeat") {
        ending = "defeat";
        break;
      }
      if (resolved.adventure_status === "victory") {
        ending = "victory";
        break;
      }
    }

    const partyEnd = cloneParty(this.party, this.partyIds);
    const winners = ending === "victory" ? [...this.partyIds] : ending === "defeat" ? [this.gmId] : [];
    const models: Record<string, string> = {};
    for (const s of table.seats) {
      const m = typeof s.meta?.model === "string" && s.meta.model.trim() ? s.meta.model.trim() : s.player.model;
      if (m && m !== "scripted" && m !== "mock" && !m.startsWith("mock-")) models[s.name] = m;
    }
    const report: TrpgReport = {
      adventure: { ...this.activeAdventure },
      gm: table.name(this.gmId),
      players: table.ids.map((id) => table.name(id)),
      ...(Object.keys(models).length ? { models } : {}),
      party_start: partyStart,
      party_end: partyEnd,
      scenes,
      ending,
    };

    return {
      winners,
      summary: `${this.activeAdventure.title}: ${ending} after ${scenes.length} scene(s)`,
      result: report,
    };
  }
}
