/** Node-only helpers (fs, env). Kept out of the main entry so the core stays browser-safe. */
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { randomUUID } from 'node:crypto';
import type { AgentSession } from '../agent.ts';

/** Host-only files. Use a private directory outside public archives. */
export function saveSession(path: string, session: AgentSession): void {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const temp = path + '.' + randomUUID() + '.tmp';
  try {
    writeFileSync(temp, JSON.stringify(session), { flag: 'wx', mode: 0o600 });
    renameSync(temp, path);
  } catch (error) {
    if (existsSync(temp)) unlinkSync(temp);
    throw error;
  }
}

export function loadSession(path: string): AgentSession {
  return JSON.parse(readFileSync(path, 'utf8'));
}
import { dirname, join, resolve } from "node:path";

/** --out always names an archive, never a single run. Relative overrides resolve from the caller's cwd. */
export function gamesRoot(projectRoot: string, out?: string): string {
  return resolve(out ?? join(projectRoot, "data", "games"));
}

/** mkdir (not recursive) is the reservation: concurrent writers cannot acquire the same id.
 * Failed/incomplete runs retain their number and are never silently reused.
 * Pass a per-game prefix (e.g. "classic", "onenight") so each game plugin maintains its own counter. */
export function reserveGame(root: string, prefix = "game"): { gameId: string; gameDir: string } {
  if (!/^[a-z][a-z0-9-]*$/.test(prefix)) {
    throw new Error(`Invalid game archive prefix: ${prefix}`);
  }
  if (["manifest.json", "events.jsonl", "cassette.jsonl", "record.json"].some(f => existsSync(join(root, f)))) {
    throw new Error(`Expected an archive root, not a single-game directory: ${root}`);
  }
  mkdirSync(root, { recursive: true });
  const rx = new RegExp(`^${prefix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}_(\\d+)$`);
  let last = readdirSync(root).reduce((n, f) => Math.max(n, Number(rx.exec(f)?.[1] ?? 0)), 0);
  while (Number.isSafeInteger(last + 1)) {
    const gameId = `${prefix}_${String(++last).padStart(6, "0")}`;
    const gameDir = join(root, gameId);
    try { mkdirSync(gameDir); return { gameId, gameDir }; }
    catch (e) { if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e; }
  }
  throw new Error(`Game ID range exhausted: ${root}`);
}
import type { CassetteEntry } from "../providers.ts";

/** Tiny .env loader (KEY=VALUE, # comments, optional `export`). Never overrides real env vars. */
export function loadDotenv(path: string, env: Record<string, string | undefined> = process.env): void {
  if (!existsSync(path)) return;
  for (const raw of readFileSync(path, "utf8").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#") || !line.includes("=")) continue;
    let [key, ...rest] = line.split("=");
    key = key.trim().replace(/^export\s+/, "");
    if (env[key] === undefined) env[key] = rest.join("=").trim().replace(/^['"]|['"]$/g, "");
  }
}

export function cassetteWriter(path: string): (e: CassetteEntry) => void {
  mkdirSync(dirname(path), { recursive: true });
  return (e) => appendFileSync(path, JSON.stringify(e) + "\n");
}

export function readCassette(path: string): CassetteEntry[] {
  return readFileSync(path, "utf8").split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l));
}
