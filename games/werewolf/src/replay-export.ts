/** Node-only orchestration: localization belongs to the replay export, never to the game loop. */
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import type { GameRecord } from '@endless-werewolf/core';
import { writeGame } from './export.ts';
import type { WerewolfResult } from './game.ts';

export function needsChinese(record: GameRecord, opts: { mock?: boolean; replay?: string; post?: boolean; 'english-only'?: boolean }): boolean {
  if (opts['english-only']) return false;
  if (opts.post) return true;
  return !opts.mock && !opts.replay && record.seats.some(s => s.kind === 'llm' && !/^mock(?::|$)/i.test(String(s.meta?.profile)));
}

export function exportReplay(record: GameRecord<WerewolfResult>, dir: string, translate: boolean, extra: { config?: unknown; roster?: unknown } = {}) {
  writeGame(record, dir, { ...extra, requireChinese: translate });
  if (record.outcome.result.inlineBilingual || !translate) return;
  console.log(`Game complete. Preparing Traditional Chinese replay: ${dir}`);
  try {
    execFileSync('python3', [fileURLToPath(new URL('../../../translate_zh_phase.py', import.meta.url)), '--game-dir', dir], { stdio: 'inherit' });
  } catch {
    throw new Error(`Game saved; bilingual replay not ready. Retry localization only: python3 translate_zh_phase.py --game-dir ${JSON.stringify(dir)}`);
  }
}
