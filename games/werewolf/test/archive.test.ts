import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { it } from 'node:test';

const exec = promisify(execFile);
const repo = fileURLToPath(new URL('../../../', import.meta.url));
const json = (file: string) => JSON.parse(readFileSync(file, 'utf8'));
const hashes = (dir: string) => Object.fromEntries(readdirSync(dir).sort().map(file => [file,
  createHash('sha256').update(readFileSync(join(dir, file))).digest('hex')]));

it('both run CLIs share an append-only archive with per-game counters, concurrent runs and a standalone viewer', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'endless-werewolf-storage-'));
  const root = join(tmp, 'game archive');
  const run = (mode: 'unified' | 'legacy' | 'classic', seed: number, out = root) => exec(process.execPath,
    ['--experimental-strip-types',
      ...(mode === 'unified' ? ['scripts/endless-werewolf.ts', 'run', 'werewolf', '--quiet']
        : mode === 'classic' ? ['scripts/endless-werewolf.ts', 'run', 'classic-werewolf', '--quiet']
        : ['games/werewolf/src/cli.ts']),
      '--mock', '--live-acts', '2', '--record', '--seed', String(seed), '--out', out], { cwd: repo });
  try {
    await run('unified', 41);
    const first = join(root, 'onenight_000001');
    const before = hashes(first);
    assert.ok(before['cassette.jsonl'] && before['events.jsonl']);
    await Promise.all([run('legacy', 42), run('unified', 43), run('classic', 44)]);
    assert.deepEqual(hashes(first), before);
    const onIds = ['onenight_000001', 'onenight_000002', 'onenight_000003'];
    const allIds = ['classic_000001', ...onIds];
    assert.deepEqual(readdirSync(root).sort(), allIds);
    for (const id of allIds) assert.equal(json(join(root, id, 'manifest.json')).game_id, id);
    await assert.rejects(run('unified', 45, first), /not a single-game directory/);
    assert.deepEqual(hashes(first), before);
    const site = join(tmp, 'public');
    await exec('python3', ['scripts/build_pages.py', '--games-dir', root, '--site-dir', site], { cwd: repo });
    assert.deepEqual(json(join(site, 'data/index.json')).games.map((g: {game_id: string}) => g.game_id), ['classic_000001', ...onIds.slice().reverse()]);
    assert.ok(existsSync(join(site, 'index.html')) && existsSync(join(site, '2d.html')) && existsSync(join(site, 'app.min.js')));
    for (const id of onIds) {
      const pub = join(site, 'data/games', id);
      assert.equal(json(join(pub, 'night_result.json')).game_id, id);
      assert.ok(!existsSync(join(pub, 'cassette.jsonl')) && !existsSync(join(pub, 'events.jsonl')));
    }
    assert.ok(existsSync(join(site, 'data/games/classic_000001/public_report.json')));
    assert.deepEqual(hashes(first), before);
  } finally { rmSync(tmp, { recursive: true, force: true }); }
});
