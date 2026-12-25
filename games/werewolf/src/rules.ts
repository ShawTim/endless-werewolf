/**
 * One Night Ultimate Werewolf rules (port of the original night_phase.py /
 * resolve_phase.py). Pure state transitions; no I/O, no LLM. Memory strings are
 * kept identical to the legacy engine so translation and the replay UI agree.
 */
import { roleZh } from './bilingual.ts';
import type { Rng } from "@endless-werewolf/core";

export const ROLE = {
  Werewolf: "Werewolf", Seer: "Seer", Robber: "Robber", Troublemaker: "Troublemaker",
  Villager: "Villager", Tanner: "Tanner", Minion: "Minion", Insomniac: "Insomniac",
} as const;
export type Role = string;

export interface PlayerProfile {
  id: string;
  name: string;
  name_zh?: string;
  name_en?: string;
  persona: string;
  persona_zh?: string;
  model?: string;
  thinking?: string;
  [extra: string]: unknown;
}

export interface NightAction {
  role: Role;
  action: string;
  target?: string | number;
  targets?: (string | number)[];
  seen_role?: Role;
  seen?: { index: number; role: Role }[];
  new_role?: Role;
  source: string;
  [k: string]: unknown;
}

export interface PlayerState {
  $zh?: { persona: string; night_memory: string[] };
  id: string;
  name: string;
  name_zh: string;
  name_en: string;
  persona: string;
  model: string;
  thinking: string;
  seat: number;
  initial_role: Role;
  current_role: Role;
  night_memory: string[];
  night_actions: NightAction[];
}

export interface TraceEntry {
  actor: string;
  role: Role;
  action: string;
  target?: string | number;
  targets?: (string | number)[];
  source: string;
  [k: string]: unknown;
}

export interface WerewolfState {
  game_id: string;
  players: Record<string, PlayerState>;
  seating_order: string[];
  center_cards: Role[];
  night_trace: TraceEntry[];
}

export type Remember = (playerId: string, text: string, zh: string) => void;

export function deal(profiles: PlayerProfile[], roles: Role[], rng: Rng, gameId: string): WerewolfState {
  const deck = rng.shuffle(roles);
  const center = deck.slice(0, 3);
  const cards = deck.slice(3, 3 + profiles.length);
  const players: Record<string, PlayerState> = {};
  profiles.forEach((p, i) => {
    players[p.id] = {
      id: p.id, name: p.name, name_zh: p.name_zh ?? p.name, name_en: p.name_en ?? p.name, persona: p.persona,
      model: p.model ?? "", thinking: p.thinking ?? "off", seat: i,
      initial_role: cards[i], current_role: cards[i], night_memory: [], night_actions: [],
    };
  });
  return { game_id: gameId, players, seating_order: profiles.map((p) => p.id), center_cards: center, night_trace: [] };
}

export const holders = (s: WerewolfState, role: Role) =>
  s.seating_order.filter((id) => s.players[id].initial_role === role);

const byName = (s: WerewolfState, name: string) => Object.values(s.players).find((p) => p.name === name);
const otherNames = (s: WerewolfState, id: string) => s.seating_order.filter((x) => x !== id).map((x) => s.players[x].name);

/** Information nobody chooses: werewolves see each other, the minion sees the werewolves. */
export function applyPassiveInfo(s: WerewolfState, remember: Remember): void {
  const wolves = holders(s, ROLE.Werewolf);
  for (const wid of wolves) {
    if (wolves.length >= 2) {
      const others = wolves.filter((x) => x !== wid).map((x) => s.players[x].name);
      remember(wid, `You saw the other Werewolf is: ${others.join(", ")}.`, `你看見的狼人同伴是${wolves.filter(x => x !== wid).map(x => s.players[x].name_zh).join('、')}。`);
      s.night_trace.push({ actor: s.players[wid].name, role: ROLE.Werewolf, action: "peek_wolves", targets: others, source: "deterministic" });
    } else {
      remember(wid, "You are the only Werewolf in play. You may peek at one center card.", "你是場上唯一的狼人，可以查看一張中央牌。");
    }
  }
  for (const mid of holders(s, ROLE.Minion)) {
    if (wolves.length) {
      const names = wolves.map((x) => s.players[x].name);
      remember(mid, `You saw the Werewolves are: ${names.join(", ")}. The Werewolves do not know you are the Minion.`, `你看見的狼人是${wolves.map(x => s.players[x].name_zh).join('、')}。狼人不知道你是爪牙。`);
      s.night_trace.push({ actor: s.players[mid].name, role: ROLE.Minion, action: "identify_wolves", targets: names, source: "deterministic" });
    } else {
      remember(mid, "You woke up and saw no Werewolves, meaning both Werewolf cards may be in the center.", "醒來時你沒有看見狼人，兩張狼人牌可能都在中央。");
    }
  }
}

export class IllegalAction extends Error {}

export function werewolfPeek(s: WerewolfState, id: string, card: number, source: string, remember: Remember): void {
  if (![0, 1, 2].includes(card)) throw new IllegalAction("center card must be 0, 1 or 2");
  const p = s.players[id];
  const seen = s.center_cards[card];
  remember(id, `You peeked at center card ${card} and saw: ${seen}.`, `你查看了中央 ${card} 號牌，是${roleZh[seen]}。`);
  p.night_actions.push({ role: ROLE.Werewolf, action: "inspect_center", target: card, seen_role: seen, source });
  s.night_trace.push({ actor: p.name, role: ROLE.Werewolf, action: "inspect_center", target: card, source });
}

export function seerInspectPlayer(s: WerewolfState, id: string, targetName: string, source: string, remember: Remember): void {
  const p = s.players[id];
  const target = byName(s, targetName);
  if (!target || target.id === id) throw new IllegalAction("invalid seer target");
  const seen = target.initial_role;
  remember(id, `You inspected ${targetName} and their role is: ${seen}.`, `你查驗了${target.name_zh}的牌，是${roleZh[seen]}。`);
  p.night_actions.push({ role: ROLE.Seer, action: "inspect_player", target: targetName, seen_role: seen, source });
  s.night_trace.push({ actor: p.name, role: ROLE.Seer, action: "inspect_player", target: targetName, source });
}

export function seerInspectCenter(s: WerewolfState, id: string, cards: number[], source: string, remember: Remember): void {
  const sorted = [...cards].sort();
  if (sorted.length !== 2 || sorted[0] === sorted[1] || !sorted.every((c) => [0, 1, 2].includes(c))) throw new IllegalAction("pick two different center cards");
  const p = s.players[id];
  const seen = sorted.map((i) => ({ index: i, role: s.center_cards[i] }));
  remember(id, "You inspected two center cards: " + seen.map((x) => `card ${x.index} is ${x.role}`).join(", ") + ".", `你查看了兩張中央牌：${seen.map(x=>`${x.index} 號是${roleZh[x.role]}`).join('，')}。`);
  p.night_actions.push({ role: ROLE.Seer, action: "inspect_center", targets: sorted, seen, source });
  s.night_trace.push({ actor: p.name, role: ROLE.Seer, action: "inspect_center", targets: sorted, source });
}

export function robberRob(s: WerewolfState, id: string, targetName: string, source: string, remember: Remember): void {
  const p = s.players[id];
  const target = byName(s, targetName);
  if (!target || target.id === id) throw new IllegalAction("invalid robber target");
  [p.current_role, target.current_role] = [target.current_role, p.current_role];
  remember(id, `You robbed ${targetName}'s card. After swapping, you are now: ${p.current_role}.`, `你與${target.name_zh}交換了牌，現在你是${roleZh[p.current_role]}。`);
  p.night_actions.push({ role: ROLE.Robber, action: "rob", target: targetName, new_role: p.current_role, source });
  s.night_trace.push({ actor: p.name, role: ROLE.Robber, action: "rob", target: targetName, source });
}

export function troublemakerSwap(s: WerewolfState, id: string, names: string[], source: string, remember: Remember): void {
  const p = s.players[id];
  const [a, b] = names.map((n) => byName(s, n));
  if (names.length !== 2 || !a || !b || a === b || a.id === id || b.id === id) throw new IllegalAction("pick two different other players");
  [a.current_role, b.current_role] = [b.current_role, a.current_role];
  remember(id, `You swapped ${a.name} and ${b.name}'s cards, but you don't know what they became.`, `你交換了${a.name_zh}和${b.name_zh}的牌，但不知道他們現在的身分。`);
  p.night_actions.push({ role: ROLE.Troublemaker, action: "swap", targets: [a.name, b.name], source });
  s.night_trace.push({ actor: p.name, role: ROLE.Troublemaker, action: "swap", targets: [a.name, b.name], source });
}

export function insomniacCheck(s: WerewolfState, id: string, remember: Remember): void {
  const p = s.players[id];
  remember(id, `At the end of night, you checked your card and you are now: ${p.current_role}.`, `夜末查看自己的牌時，你是${roleZh[p.current_role]}。`);
  p.night_actions.push({ role: ROLE.Insomniac, action: "inspect_self", seen_role: p.current_role, source: "deterministic" });
  s.night_trace.push({ actor: p.name, role: ROLE.Insomniac, action: "inspect_self", source: "deterministic" });
}

export { otherNames };

// ---------------------------------------------------------------------------
// Resolution
// ---------------------------------------------------------------------------

export const teamOf = (role: Role) =>
  role === ROLE.Werewolf || role === ROLE.Minion ? "werewolf_team" : role === ROLE.Tanner ? "tanner" : "village_team";

export interface VoteResult {
  status: "completed";
  game_id: string;
  votes: Record<string, string>;
  tally: Record<string, number>;
  executed: string[];
  vote_trace: Record<string, unknown>[];
}

export function countBallots(votes: Record<string, string>) {
  const tally: Record<string, number> = {};
  for (const v of Object.values(votes)) tally[v] = (tally[v] ?? 0) + 1;
  const top = Math.max(...Object.values(tally));
  const executed = Object.keys(tally).filter(name => tally[name] === top);
  return { tally, executed };
}

export function resolve(s: WerewolfState, vote: VoteResult) {
  const players = s.seating_order.map((id) => s.players[id]);
  const roleOf = (name: string) => players.find((p) => p.name === name)?.current_role ?? "";
  const executed = vote.executed;
  const tanners = executed.filter((n) => roleOf(n) === ROLE.Tanner);
  const wolves = players.filter((p) => p.current_role === ROLE.Werewolf).map((p) => p.name);
  const executedWolves = executed.filter((n) => wolves.includes(n));
  const team = (t: string) => players.filter((p) => teamOf(p.current_role) === t).map((p) => p.name);

  let outcome: string, winner_team: string, winners: string[], reason: string;
  if (tanners.length) {
    [outcome, winner_team, winners, reason] = ["tanner_win", "tanner", tanners, "Tanner was executed."];
  } else if (wolves.length) {
    if (executedWolves.length) [outcome, winner_team, winners, reason] = ["village_win", "village_team", team("village_team"), "At least one werewolf was executed."];
    else [outcome, winner_team, winners, reason] = ["werewolf_win", "werewolf_team", team("werewolf_team"), "No werewolf was executed."];
  } else if (!executed.length) {
    [outcome, winner_team, winners, reason] = ["village_win_no_wolf", "village_team", team("village_team"), "No werewolf in play and nobody was executed."];
  } else {
    [outcome, winner_team, winners, reason] = ["no_team_win", "none", [], "No werewolf in play, but someone was executed."];
  }
  const final_roles = Object.fromEntries(players.map((p) => [p.name, {
    initial_role: p.initial_role, current_role: p.current_role, team: teamOf(p.current_role),
  }]));
  return {
    status: "completed" as const, game_id: s.game_id, outcome, winner_team, winners, reason, executed,
    werewolves_in_play: wolves, executed_werewolves: executedWolves, votes: vote.votes, tally: vote.tally, final_roles,
  };
}
export type ResolveResult = ReturnType<typeof resolve>;
