/**
 * Test helpers for game authors.
 *
 * `findLeaks` works for ANY game: after setup it privately tells every seat a
 * unique canary token, plays the game to the end, then checks that each
 * player's transcript contains its own canary and nobody else's. Because all
 * information reaches players through the visibility-scoped event log, a leak
 * of the canary means a leak path exists for real secrets too.
 */
import type { Game } from "./game.ts";
import { runGame } from "./game.ts";
import { hashHex } from "./rng.ts";
import type { SeatSpec, Table } from "./table.ts";

export interface LeakReport {
  leaks: string[];
  undelivered: string[];
}

export async function findLeaks<R>(game: Game<R>, seats: SeatSpec[], seed: number | string = 0): Promise<LeakReport> {
  const canary = (id: string) => `CANARY-${hashHex(`${seed}:${id}`)}`;
  const wrapped: Game<R> = {
    id: game.id, title: game.title, minSeats: game.minSeats, maxSeats: game.maxSeats,
    setup: async (table: Table) => {
      await game.setup(table);
      for (const id of table.ids) table.tell(id, `Secret token ${canary(id)}.`);
    },
    systemPrompt: (s, table) => game.systemPrompt(s, table),
    play: (table) => game.play(table),
  };
  await runGame(wrapped, seats, { seed });
  const report: LeakReport = { leaks: [], undelivered: [] };
  for (const s of seats) {
    const seen = JSON.stringify(s.player.transcript());
    if (!seen.includes(canary(s.id))) report.undelivered.push(s.id);
    for (const other of seats) {
      if (other.id !== s.id && seen.includes(canary(other.id))) report.leaks.push(`${other.id} -> ${s.id}`);
    }
  }
  return report;
}
