// Exercise the actual distributable, outside the workspace. Default CI mode is offline.
// --live uses the caller's LLM_BASE_URL / LLM_API_KEY / LLM_MODEL instead of the local protocol fixture.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const run = promisify(execFile);
const root = fileURLToPath(new URL('../', import.meta.url));
const cwd = mkdtempSync(join(tmpdir(), 'endless-werewolf-consumer-'));
let server;
try {
  await run('npm', ['pack', '--workspace=@endless-werewolf/core', '--pack-destination', cwd], {cwd:root});
  const { version } = JSON.parse(readFileSync(join(root, 'packages/core/package.json'), 'utf8'));
  const archive = `endless-werewolf-core-${version}.tgz`;
  const { stdout: listing } = await run('tar', ['-tzf', archive], {cwd});
  const entries = listing.trim().split('\n');
  assert.ok(entries.every(p => /^package\/(?:package\.json|README\.md|LICENSE|examples\/(?:read-brief|starter-board)\.mjs|dist\/(?:node\/)?[\w-]+\.(?:js|d\.ts)(?:\.map)?)$/.test(p)), 'unexpected file in public tarball');
  assert.ok(entries.includes('package/LICENSE'), 'missing license in public tarball');
  const sources = (await run('git', ['ls-files', 'packages/core/src'], {cwd:root})).stdout.trim().split('\n');
  const allowed = new Set(sources.flatMap(path => ['.js', '.js.map', '.d.ts', '.d.ts.map'].map(ext =>
    path.replace('packages/core/src/', 'package/dist/').replace(/\.ts$/, ext))));
  for (const path of entries.filter(p => p.startsWith('package/dist/'))) {
    assert.ok(allowed.delete(path), 'unexpected or stale build artifact: ' + path);
  }
  assert.equal(allowed.size, 0, 'missing build artifacts: ' + [...allowed].join(', '));
  writeFileSync(join(cwd, 'package.json'), JSON.stringify({private:true,type:'module'}));
  await run('npm', ['install','--offline','--ignore-scripts','--no-audit','--no-fund',`./${archive}`], {cwd});
  writeFileSync(join(cwd,'consumer.mts'), `import { SeatWorkspace, type Provider } from '@endless-werewolf/core';
import { gamesRoot } from '@endless-werewolf/core/node';
export const workspace: SeatWorkspace = new SeatWorkspace();
export const archive: string = gamesRoot('.');
export type Backend = Provider;`);
  await run(process.execPath, [join(root,'node_modules/typescript/bin/tsc'), '--module','NodeNext','--target','ES2022','--strict','--noEmit','consumer.mts'], {cwd});
  copyFileSync(join(cwd,'node_modules/@endless-werewolf/core/examples/read-brief.mjs'), join(cwd,'consumer.mjs'));
  copyFileSync(join(cwd,'node_modules/@endless-werewolf/core/examples/starter-board.mjs'), join(cwd,'board.mjs'));
  const example = await run(process.execPath, ['board.mjs'], {cwd});
  assert.match(example.stdout, /Both split: .*Ada: 3, Ben: 3/);
  let env = {...process.env};
  if (!process.argv.includes('--live')) {
    let i = 0;
    server = createServer(async (req, res) => {
      try {
        let raw=''; for await (const chunk of req) raw+=chunk;
        const m = JSON.parse(raw).messages.at(-1);
        let name='read_file', args={path:'brief.txt'};
        if (m.role==='tool') {
          const ref = JSON.parse(m.content).result.match(/^Release reference: (.+)$/)[1];
          name='submit'; args={reference:ref};
        }
        res.setHeader('content-type','application/json');
        res.end(JSON.stringify({choices:[{message:{role:'assistant',content:null,tool_calls:[{type:'function',id:`c${++i}`,function:{name,arguments:JSON.stringify(args)}}]}}]}));
      } catch { res.writeHead(400); res.end('invalid protocol'); }
    });
    await new Promise((resolve,reject)=>{server.once('error',reject); server.listen(0,'127.0.0.1',resolve);});
    env={...env,LLM_BASE_URL:`http://127.0.0.1:${server.address().port}/v1`,LLM_API_KEY:'local-test',LLM_MODEL:'protocol-fixture'};
  }
  const result = await run(process.execPath,['consumer.mjs'],{cwd,env,timeout:120000});
  assert.match(result.stdout,/read_file: ok[\s\S]*submit: ok[\s\S]*Sign-off verified/);
  console.log(result.stdout.trim());
  // Export the exact tarball installed and tested above, not a second build.
  if (process.env.EW_PACK_DIR) copyFileSync(join(cwd,archive), join(process.env.EW_PACK_DIR,archive));
} finally {
  if (server) server.close();
  rmSync(cwd,{force:true,recursive:true});
}
