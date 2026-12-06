/** Pluggable external image-generation script runner for TRPG scene illustrations. */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, statSync } from "node:fs";
import { extname, join, relative, resolve, sep } from "node:path";

export interface SceneImageRequest {
  scene: number;
  title: string;
  location: string;
  prompt: string;
  aspect: "16:9";
}

export type SceneImageHook = (req: SceneImageRequest) => Promise<string | null>;

const ALLOWED_EXTS = new Set([".webp", ".png", ".jpg", ".jpeg", ".svg"]);

/**
 * Run an external user-supplied command to render a scene illustration.
 *
 * Protocol:
 *   stdin  <- JSON { scene, title, location, prompt, outPath, scenesDir, aspect }
 *   stdout -> optional JSON { path } or plain path string; otherwise outPath is checked.
 *
 * Security: output must reside inside `<gameDir>/scenes/` with an allowed image extension.
 * Failures never crash a live game; they return null and report via onError.
 */
export function createCommandImageHook(
  command: string,
  gameDir: string,
  options: { timeoutMs?: number; onError?: (err: string) => void } = {},
): SceneImageHook {
  const scenesDir = resolve(gameDir, "scenes");
  const timeoutMs = options.timeoutMs ?? 90_000;

  return async (req) => {
    mkdirSync(scenesDir, { recursive: true });
    const stem = `scene_${String(req.scene).padStart(2, "0")}`;
    const defaultOut = join(scenesDir, `${stem}.webp`);
    const payload = JSON.stringify({ ...req, outPath: defaultOut, scenesDir });

    const stdout = await new Promise<string | null>((resolveRun) => {
      const child = spawn(command, { shell: true, stdio: ["pipe", "pipe", "pipe"] });
      let out = "";
      let err = "";
      let settled = false;
      const done = (val: string | null) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolveRun(val);
      };
      const timer = setTimeout(() => {
        child.kill("SIGTERM");
        options.onError?.(`image-cmd timed out after ${timeoutMs}ms on scene ${req.scene}`);
        done(null);
      }, timeoutMs);

      child.stdout.on("data", (d) => { out += String(d); });
      child.stderr.on("data", (d) => { err += String(d); });
      child.on("error", (e) => {
        options.onError?.(`image-cmd spawn error on scene ${req.scene}: ${e.message}`);
        done(null);
      });
      child.on("close", (code) => {
        if (code !== 0) {
          options.onError?.(`image-cmd exited ${code} on scene ${req.scene}: ${err.trim().slice(0, 200)}`);
          done(null);
          return;
        }
        done(out.trim());
      });
      child.stdin.end(payload);
    });

    if (stdout === null) return null;

    // Resolve candidate path from stdout JSON, plain path, or default outPath (or any allowed ext of stem)
    const candidates: string[] = [];
    if (stdout) {
      try {
        const parsed = JSON.parse(stdout);
        if (typeof parsed?.path === "string") candidates.push(parsed.path);
      } catch {
        const firstLine = stdout.split(/\r?\n/)[0]?.trim();
        if (firstLine) candidates.push(firstLine);
      }
    }
    candidates.push(defaultOut);
    for (const ext of ALLOWED_EXTS) candidates.push(join(scenesDir, `${stem}${ext}`));

    for (const raw of candidates) {
      const abs = resolve(scenesDir, raw);
      if (abs !== scenesDir && !abs.startsWith(scenesDir + sep)) continue;
      if (!ALLOWED_EXTS.has(extname(abs).toLowerCase())) continue;
      if (existsSync(abs) && statSync(abs).isFile() && statSync(abs).size > 0) {
        return relative(resolve(gameDir), abs).split(sep).join("/");
      }
    }

    options.onError?.(`image-cmd produced no valid image under scenes/ for scene ${req.scene}`);
    return null;
  };
}
