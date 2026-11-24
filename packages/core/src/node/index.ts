/** Node-only helpers (fs, env). Kept out of the main entry so the core stays browser-safe. */
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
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
