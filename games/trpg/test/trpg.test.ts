import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { LLMPlayer, MockProvider, ScriptedPlayer, findLeaks, runGame, type SeatSpec } from "@endless-werewolf/core";
import { TrpgAdventure, rollD20, type AdventurerSpec } from "../src/index.ts";
import { createCommandImageHook } from "../src/image-hook.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");

interface CastRow {
  id: string;
  role: "gm" | "adventurer";
  name: string;
  name_en: string;
  name_zh: string;
  persona: string;
  maxHp?: number;
  stats?: AdventurerSpec["stats"];
  items?: string[];
  secret?: string;
}

it("data/trpg_cast.json and docs/trpg_cast.json match and define 1 GM + 3 adventurers", () => {
  const dataRaw = readFileSync(join(ROOT, "data/trpg_cast.json"), "utf8");
  const docsRaw = readFileSync(join(ROOT, "docs/trpg_cast.json"), "utf8");
  assert.equal(dataRaw, docsRaw);
  const cast = JSON.parse(dataRaw) as CastRow[];
  assert.equal(cast.length, 4);
  assert.equal(cast[0].role, "gm");
  assert.equal(new Set(cast.map((c) => c.name)).size, 4);
  assert.equal(new Set(cast.map((c) => c.name_zh)).size, 4);
  for (const adv of cast.slice(1)) {
    assert.equal(adv.role, "adventurer");
    assert.ok(typeof adv.maxHp === "number" && adv.maxHp > 0);
    assert.ok(adv.stats && typeof adv.stats.might === "number" && typeof adv.stats.mind === "number" && typeof adv.stats.shadow === "number");
    assert.ok(Array.isArray(adv.items) && adv.items.length >= 1);
    assert.ok(typeof adv.secret === "string" && adv.secret.length > 10);
  }
});

it("rollD20 handles nat 20, nat 1, and normal modifier + DC checks", () => {
  assert.deepEqual(rollD20(20, -2, 25), { total: 18, success: true, crit: "success" });
  assert.deepEqual(rollD20(1, 10, 5), { total: 11, success: false, crit: "fail" });
  assert.deepEqual(rollD20(11, 3, 14), { total: 14, success: true, crit: null });
  assert.deepEqual(rollD20(10, 3, 14), { total: 13, success: false, crit: null });
});

it("runs deterministic scripted TRPG with inventory validation, private whispers, and clamped HP", async () => {
  const makeSeats = (): SeatSpec[] => {
    let gmSceneCount = 0;
    let gmAdjudicateStep = 0;
    let wardenTriedFakeItem = false;
    return [
      {
        id: "p0",
        name: "The Chronicler",
        player: new ScriptedPlayer(({ tools }) => {
          if (tools.some((x) => x.name === "narrate_scene")) {
            gmSceneCount += 1;
            gmAdjudicateStep = 0;
            return {
              tool: "narrate_scene",
              args: {
                title: gmSceneCount === 1 ? "The Flooded Stair" : "The Tidal Vault",
                title_zh: gmSceneCount === 1 ? "淹水石階" : "潮汐密庫",
                location: gmSceneCount === 1 ? "Observatory Threshold" : "Inner Sanctum",
                location_zh: gmSceneCount === 1 ? "星象台入口" : "內層密室",
                narration: gmSceneCount === 1
                  ? "Cold tidewater slaps the stone steps beneath the rusted bronze gate."
                  : "Inside the sanctum, a sealed logbook rests beside a ticking lunar dial.",
                narration_zh: gmSceneCount === 1
                  ? "冰冷的海水拍打著鏽蝕青銅閘門下的石階。"
                  : "內層密室中，一本封印日誌靜靜放在滴答作響的月相盤旁。",
                image_prompt: "Flooded stone observatory stairwell with warm brass lantern light, no text",
              },
            };
          }
          // Adjudicate phase: scene 1 runs roll + whisper + adjust + continue; scene 2 concludes with victory
          gmAdjudicateStep += 1;
          if (gmSceneCount === 1 && gmAdjudicateStep === 1) {
            return {
              tool: "roll_check",
              args: {
                player: "The Warden",
                stat: "might",
                dc: 13,
                reason: "Pry the jammed tide-gate gear",
                reason_zh: "撬開卡死的潮閘齒輪",
              },
            };
          }
          if (gmSceneCount === 1 && gmAdjudicateStep === 2) {
            return {
              tool: "whisper_player",
              args: {
                player: "The Archivist",
                secret: "WHISPER-SECRET-LUNAR-DIAL-991",
              },
            };
          }
          if (gmSceneCount === 1 && gmAdjudicateStep === 3) {
            return {
              tool: "adjust_party",
              args: {
                player: "The Warden",
                hp_delta: -3,
                add_item: "Brass Astrolabe Key",
                remove_item: null,
                note: "A cold surge bruised the vanguard, revealing a brass key.",
                note_zh: "一股冰冷湧浪撞傷前鋒，同時露出黃銅星盤鑰匙。",
              },
            };
          }
          return {
            tool: "conclude_scene",
            args: {
              outcome: gmSceneCount === 1
                ? "The gate groans open, revealing the passage to the inner vault."
                : "The party disarms the lunar dial and escapes with the sealed ledger.",
              outcome_zh: gmSceneCount === 1
                ? "閘門緩緩開啟，露出通往內層密室的通道。"
                : "隊伍解開月相機關，帶著封印星象日誌脫困。",
              adventure_status: gmSceneCount === 1 ? "continue" : "victory",
            },
          };
        }),
      },
      {
        id: "p1",
        name: "The Warden",
        player: new ScriptedPlayer(() => {
          if (!wardenTriedFakeItem) {
            wardenTriedFakeItem = true;
            return {
              tool: "declare_action",
              args: {
                intent: "Cut the gate with a hallucinated weapon",
                stat: "might",
                use_item: "Dragon Sword",
                speech: "Stand back!",
                zh: "退後！",
              },
            };
          }
          return {
            tool: "declare_action",
            args: {
              intent: "Wedge the iron crowbar into the jammed tide-gate gear",
              stat: "might",
              use_item: "Iron Crowbar",
              speech: "Hold the lantern steady while I lever this open.",
              zh: "幫我穩住提燈，我把齒輪撬開。",
            },
          };
        }),
      },
      {
        id: "p2",
        name: "The Archivist",
        player: new ScriptedPlayer(() => ({
          tool: "declare_action",
          args: {
            intent: "Read the bronze lunar plaque beside the steps",
            stat: "mind",
            use_item: "Star Chart",
            speech: "The dial marks a waning gibbous tide.",
            zh: "星盤標示著虧凸月潮汐。",
          },
        })),
      },
      {
        id: "p3",
        name: "The Lockpick",
        player: new ScriptedPlayer(() => ({
          tool: "declare_action",
          args: {
            intent: "Listen for pressure traps behind the frame",
            stat: "shadow",
            use_item: null,
            speech: "Easy—something is hissing behind the masonry.",
            zh: "慢著，石牆後面有水流聲。",
          },
        })),
      },
    ];
  };

  const runOnce = () => runGame(new TrpgAdventure({ maxScenes: 2, bilingual: true }), makeSeats(), { seed: 77 });
  const { record, table } = await runOnce();
  const { record: record2 } = await runOnce();
  const rep = record.outcome.result;
  assert.deepEqual(rep, record2.outcome.result);

  assert.equal(rep.ending, "victory");
  assert.equal(rep.scenes.length, 2);
  assert.equal(rep.scenes[0].rolls.length, 1);
  const roll = rep.scenes[0].rolls[0];
  assert.equal(roll.total, roll.d20 + roll.modifier);
  assert.equal(roll.modifier, 3);

  // Hallucinated item was rejected and valid Iron Crowbar succeeded on retry
  const wardenAction = rep.scenes[0].actions.find((a) => a.speaker === "The Warden");
  assert.equal(wardenAction?.used_item, "Iron Crowbar");
  assert.ok(record.events.some((e) => e.kind === "tool_call" && JSON.stringify(e).includes("Dragon Sword") && e.data?.ok === false));

  // State change applied & reflected in party_end
  const wardenEnd = rep.party_end.find((m) => m.name === "The Warden")!;
  assert.equal(wardenEnd.hp, wardenEnd.maxHp - 3);
  assert.ok(wardenEnd.items.includes("Brass Astrolabe Key"));

  // Private whisper stayed isolated: Archivist sees it, Warden & Lockpick & public report do NOT
  assert.match(JSON.stringify(table.seat("p2").player.transcript()), /WHISPER-SECRET-LUNAR-DIAL-991/);
  assert.doesNotMatch(JSON.stringify(table.seat("p1").player.transcript()), /WHISPER-SECRET-LUNAR-DIAL-991/);
  assert.doesNotMatch(JSON.stringify(table.seat("p3").player.transcript()), /WHISPER-SECRET-LUNAR-DIAL-991/);
  assert.doesNotMatch(JSON.stringify(rep), /WHISPER-SECRET-LUNAR-DIAL-991|GM PRIVATE DOSSIER|Private Hook/);
  // Adventurers never see GM dossier
  for (const id of ["p1", "p2", "p3"]) {
    assert.doesNotMatch(JSON.stringify(table.seat(id).player.transcript()), /GM PRIVATE DOSSIER/);
  }
});

it("passes generic findLeaks canary isolation with MockProvider (default and improvise)", async () => {
  const makeSeats = (baseSeed: number): SeatSpec[] =>
    ["The Chronicler", "The Warden", "The Archivist", "The Lockpick"].map((name, i) => ({
      id: `p${i}`,
      name,
      player: new LLMPlayer(new MockProvider(name, baseSeed + i, "mock")),
    }));
  assert.deepEqual(
    await findLeaks(new TrpgAdventure({ maxScenes: 2, bilingual: true }), makeSeats(42), 42),
    { leaks: [], undelivered: [] },
  );
  assert.deepEqual(
    await findLeaks(new TrpgAdventure({ maxScenes: 2, bilingual: true, scenario: "improvise" }), makeSeats(99), 99),
    { leaks: [], undelivered: [] },
  );
});

it("improvise mode lets GM draft a bespoke scenario and isolates dossier + per-seat hooks", async () => {
  const seats: SeatSpec[] = [
    {
      id: "p0",
      name: "The Chronicler",
      player: new ScriptedPlayer(({ tools }) => {
        if (tools.some((x) => x.name === "design_scenario")) {
          return {
            tool: "design_scenario",
            args: {
              title: "The Midnight Viaduct",
              title_zh: "午夜高架快車",
              premise: "Three travelers board a halted clockwork train.",
              premise_zh: "三位旅人登上受困高架橋的發條快車。",
              gm_dossier: "TOP-SECRET-GM-VIADUCT-DOSSIER-777",
              hook_1: "PRIVATE-HOOK-WARDEN-111",
              hook_2: "PRIVATE-HOOK-ARCHIVIST-222",
              hook_3: "PRIVATE-HOOK-LOCKPICK-333",
              items_1: ["Signal Lantern", "Coupling Wrench"],
              items_2: ["Railway Timetable", "Silver Chalk"],
              items_3: ["Skeleton Keys", "Smoke Vial"],
            },
          };
        }
        if (tools.some((x) => x.name === "narrate_scene")) {
          return {
            tool: "narrate_scene",
            args: {
              title: "The Frozen Dining Car",
              title_zh: "冰封餐車",
              location: "Car 1",
              location_zh: "第一節車廂",
              narration: "Snow lashes the frost-rimed windows as the brass lamps swing.",
              narration_zh: "大雪拍打結霜車窗，黃銅吊燈劇烈搖晃。",
              image_prompt: "Clockwork alpine train dining car in a blizzard, no text",
            },
          };
        }
        return {
          tool: "conclude_scene",
          args: {
            outcome: "The party secures the cipher case and restarts the engine.",
            outcome_zh: "隊伍取回密函箱並重啟列車引擎。",
            adventure_status: "victory",
          },
        };
      }),
    },
    {
      id: "p1",
      name: "The Warden",
      player: new ScriptedPlayer(() => ({
        tool: "declare_action",
        args: { intent: "Brace the bulkhead door", stat: "might", use_item: "Coupling Wrench", speech: "Hold steady.", zh: "站穩。" },
      })),
    },
    {
      id: "p2",
      name: "The Archivist",
      player: new ScriptedPlayer(() => ({
        tool: "declare_action",
        args: { intent: "Read the timetable markings", stat: "mind", use_item: "Railway Timetable", speech: "Check the valve.", zh: "看氣閥。" },
      })),
    },
    {
      id: "p3",
      name: "The Lockpick",
      player: new ScriptedPlayer(() => ({
        tool: "declare_action",
        args: { intent: "Test the mail car lock", stat: "shadow", use_item: "Skeleton Keys", speech: "Quiet now.", zh: "安靜。" },
      })),
    },
  ];
  const { record, table } = await runGame(new TrpgAdventure({ maxScenes: 2, bilingual: true, scenario: "improvise" }), seats, { seed: 55 });
  const rep = record.outcome.result;
  assert.equal(rep.adventure.title, "The Midnight Viaduct");
  assert.equal(rep.adventure.title_zh, "午夜高架快車");
  assert.deepEqual(rep.party_start[0].items, ["Signal Lantern", "Coupling Wrench"]);
  assert.deepEqual(rep.party_start[1].items, ["Railway Timetable", "Silver Chalk"]);
  assert.deepEqual(rep.party_start[2].items, ["Skeleton Keys", "Smoke Vial"]);

  const t1 = JSON.stringify(table.seat("p1").player.transcript());
  const t2 = JSON.stringify(table.seat("p2").player.transcript());
  const t3 = JSON.stringify(table.seat("p3").player.transcript());
  const pub = JSON.stringify(rep);
  assert.match(t1, /PRIVATE-HOOK-WARDEN-111/);
  assert.doesNotMatch(t1, /PRIVATE-HOOK-ARCHIVIST-222|PRIVATE-HOOK-LOCKPICK-333|TOP-SECRET-GM-VIADUCT-DOSSIER-777/);
  assert.match(t2, /PRIVATE-HOOK-ARCHIVIST-222/);
  assert.doesNotMatch(t2, /PRIVATE-HOOK-WARDEN-111|PRIVATE-HOOK-LOCKPICK-333|TOP-SECRET-GM-VIADUCT-DOSSIER-777/);
  assert.match(t3, /PRIVATE-HOOK-LOCKPICK-333/);
  assert.doesNotMatch(t3, /PRIVATE-HOOK-WARDEN-111|PRIVATE-HOOK-ARCHIVIST-222|TOP-SECRET-GM-VIADUCT-DOSSIER-777/);
  assert.doesNotMatch(pub, /PRIVATE-HOOK-|TOP-SECRET-GM-VIADUCT-DOSSIER-777/);
});

it("createCommandImageHook runs plate script and rejects path traversal or failures safely", async () => {
  const tempDir = mkdtempSync(join(tmpdir(), "trpg-img-test-"));
  try {
    const scriptPath = join(ROOT, "scripts/trpg-image-script.mjs");
    const hook = createCommandImageHook(`node "${scriptPath}" --plate`, tempDir);
    const rel = await hook({
      scene: 1,
      title: "The Flooded Stair",
      location: "Observatory Threshold",
      prompt: "Lantern glow over flooded marble steps",
      aspect: "16:9",
    });
    assert.equal(rel, "scenes/scene_01.svg");
    const svg = readFileSync(join(tempDir, rel!), "utf8");
    assert.match(svg, /<svg /);
    assert.match(svg, /The Flooded Stair/);

    // Path traversal attempt: create a file outside scenes/ and have script echo ../escape.png
    const escapeFile = join(tempDir, "escape.png");
    writeFileSync(escapeFile, "fake-png-bytes");
    const errors: string[] = [];
    const badHook = createCommandImageHook(
      `node -e 'console.log(JSON.stringify({ path: "../escape.png" }))'`,
      tempDir,
      { onError: (m) => errors.push(m) },
    );
    const blocked = await badHook({
      scene: 2,
      title: "Escape Test",
      location: "Nowhere",
      prompt: "test",
      aspect: "16:9",
    });
    assert.equal(blocked, null);
    assert.ok(errors.length >= 1);

    // Non-zero exit should not throw
    const failHook = createCommandImageHook("node -e 'process.exit(1)'", tempDir);
    const failed = await failHook({
      scene: 3,
      title: "Fail Test",
      location: "Nowhere",
      prompt: "test",
      aspect: "16:9",
    });
    assert.equal(failed, null);
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});
