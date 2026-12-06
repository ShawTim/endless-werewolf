#!/usr/bin/env node
/**
 * Pluggable TRPG scene image generator script for `--image-cmd`.
 *
 * Protocol (stdin JSON -> writes image file -> stdout JSON { path }):
 *   stdin:  { scene, title, location, prompt, outPath, scenesDir, aspect }
 *   stdout: { "path": "scene_01.png" }  (relative to scenesDir or absolute inside scenesDir)
 *
 * Modes:
 *   1. OpenAI-compatible Images API (auto-enabled when IMAGE_API_URL & IMAGE_API_KEY are set in env):
 *      Calls `${IMAGE_API_URL}/images/generations` with `IMAGE_MODEL` (default `gpt-image-1`).
 *   2. Offline Tabletop Woodcut Plate fallback (default when IMAGE_API_URL is unset or `--plate`):
 *      Renders a crisp, deterministic antique-brass & emerald collector illustration SVG plate
 *      so you can verify `--image-cmd` end-to-end with zero API spend.
 */
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const chunks = [];
for await (const chunk of process.stdin) chunks.push(chunk);
const req = JSON.parse(Buffer.concat(chunks).toString("utf8"));
const plateOnly = process.argv.includes("--plate");

const scenesDir = req.scenesDir || dirname(req.outPath);
mkdirSync(scenesDir, { recursive: true });
const stem = `scene_${String(req.scene ?? 1).padStart(2, "0")}`;

async function tryApiImage() {
  const baseUrl = process.env.IMAGE_API_URL?.replace(/\/+$/, "");
  const apiKey = process.env.IMAGE_API_KEY;
  if (!baseUrl || !apiKey || plateOnly) return null;

  const model = process.env.IMAGE_MODEL || "gpt-image-1";
  const res = await fetch(`${baseUrl}/images/generations`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({ model, prompt: req.prompt, size: "1536x1024", response_format: "b64_json" }),
  });
  if (!res.ok) throw new Error(`Image API HTTP ${res.status}: ${(await res.text()).slice(0, 180)}`);
  const data = await res.json();
  const item = data?.data?.[0];
  let buf;
  if (item?.b64_json) buf = Buffer.from(item.b64_json, "base64");
  else if (item?.url) {
    const imgRes = await fetch(item.url);
    if (!imgRes.ok) throw new Error(`Image download HTTP ${imgRes.status}`);
    buf = Buffer.from(await imgRes.arrayBuffer());
  } else {
    throw new Error("Image API returned neither b64_json nor url");
  }
  const out = join(scenesDir, `${stem}.png`);
  writeFileSync(out, buf);
  return out;
}

function escapeXml(s) {
  return String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function writeTabletopSvgPlate() {
  const hash = createHash("sha256").update(`${req.scene}|${req.title}|${req.prompt}`).digest();
  const stars = Array.from({ length: 28 }, (_, i) => {
    const x = 60 + ((hash[i % hash.length] * (i + 7) * 37) % 1080);
    const y = 44 + ((hash[(i + 5) % hash.length] * (i + 11) * 29) % 320);
    const r = (i % 3 === 0 ? 1.8 : 1.1).toFixed(1);
    const op = (0.28 + (i % 5) * 0.14).toFixed(2);
    return `<circle cx="${x}" cy="${y}" r="${r}" fill="#dfc182" opacity="${op}"/>`;
  }).join("");

  const phaseOffset = 22 + (req.scene % 4) * 9;
  const roman = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII"][(req.scene ?? 1) - 1] || String(req.scene ?? 1);
  const title = escapeXml((req.title || "Scene").slice(0, 44));
  const loc = escapeXml((req.location || "Observatory").slice(0, 44).toUpperCase());

  const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 675" width="1200" height="675">
  <defs>
    <radialGradient id="glow" cx="50%" cy="40%" r="62%">
      <stop offset="0%" stop-color="#1d352a"/>
      <stop offset="55%" stop-color="#0f1c16"/>
      <stop offset="100%" stop-color="#090f0c"/>
    </radialGradient>
    <radialGradient id="lantern" cx="50%" cy="46%" r="36%">
      <stop offset="0%" stop-color="#dfc182" stop-opacity="0.22"/>
      <stop offset="100%" stop-color="#dfc182" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="1200" height="675" fill="url(#glow)"/>
  <rect width="1200" height="675" fill="url(#lantern)"/>
  ${stars}
  <!-- Collector double brass frame -->
  <rect x="28" y="28" width="1144" height="619" fill="none" stroke="#c9a662" stroke-opacity="0.52" stroke-width="1.5"/>
  <rect x="40" y="40" width="1120" height="595" fill="none" stroke="#c9a662" stroke-opacity="0.24" stroke-width="1"/>
  <!-- Architectural arch & astrolabe motif -->
  <path d="M 390 520 L 390 290 A 210 210 0 0 1 810 290 L 810 520" fill="none" stroke="#c9a662" stroke-opacity="0.34" stroke-width="1.5"/>
  <path d="M 418 520 L 418 292 A 182 182 0 0 1 782 292 L 782 520" fill="none" stroke="#c9a662" stroke-opacity="0.18" stroke-dasharray="4 6" stroke-width="1"/>
  <circle cx="600" cy="275" r="138" fill="none" stroke="#c9a662" stroke-opacity="0.38" stroke-width="1.2"/>
  <circle cx="600" cy="275" r="96" fill="none" stroke="#c9a662" stroke-opacity="0.22" stroke-dasharray="3 5" stroke-width="1"/>
  <line x1="430" y1="275" x2="770" y2="275" stroke="#c9a662" stroke-opacity="0.2" stroke-width="1"/>
  <line x1="600" y1="105" x2="600" y2="445" stroke="#c9a662" stroke-opacity="0.2" stroke-width="1"/>
  <!-- Lunar disc -->
  <circle cx="600" cy="275" r="46" fill="#dfc182" fill-opacity="0.9"/>
  <circle cx="${600 + phaseOffset}" cy="268" r="42" fill="#13241c"/>
  <!-- Tide ripples -->
  <path d="M 160 522 Q 380 502 600 522 T 1040 522" fill="none" stroke="#c9a662" stroke-opacity="0.4" stroke-width="1.3"/>
  <path d="M 240 544 Q 420 530 600 544 T 960 544" fill="none" stroke="#c9a662" stroke-opacity="0.22" stroke-width="1"/>
  <!-- Plate typography -->
  <text x="600" y="96" text-anchor="middle" fill="#c9a662" font-family="Georgia, serif" font-style="italic" font-size="22" letter-spacing="4">PLATE ${roman}</text>
  <text x="600" y="582" text-anchor="middle" fill="#f0e9dc" font-family="Georgia, serif" font-size="30" letter-spacing="2">${title}</text>
  <text x="600" y="612" text-anchor="middle" fill="#b4ada0" font-family="ui-monospace, Menlo, monospace" font-size="13" letter-spacing="4">${loc}</text>
</svg>
`;
  const out = join(scenesDir, `${stem}.svg`);
  writeFileSync(out, svg, "utf8");
  return out;
}

const outPath = (await tryApiImage()) ?? writeTabletopSvgPlate();
process.stdout.write(JSON.stringify({ path: outPath }) + "\n");
