import assert from 'node:assert/strict';
import { it } from 'node:test';
import type { GameRecord } from '@endless-werewolf/core';
import { needsChinese } from '../src/replay-export.ts';

it('localizes each live Werewolf replay by default, without spending on offline or scripted games', () => {
  const record = (profile: string, kind = 'llm'): GameRecord => ({
    game:'werewolf', seed:1, startedAt:'', finishedAt:'', events:[], outcome:{ winners:[], summary:'', result:null },
    seats:[{id:'1',name:'Ada',model:'example',meta:{profile},kind,stats:{calls:1,toolCalls:1,promptTokens:1,completionTokens:1,cachedTokens:0}}],
  });
  const real = record('my-gateway:some-model');
  assert.equal(needsChinese(real, {}), true);
  assert.equal(needsChinese(real, { 'english-only':true }), false);
  assert.equal(needsChinese(real, { mock:true }), false);
  assert.equal(needsChinese(real, { replay:'cassette.jsonl' }), false);
  assert.equal(needsChinese(record('mock:sample'), {}), false);
  assert.equal(needsChinese(record('random','scripted'), {}), false);
  assert.equal(needsChinese(real, {mock:true,post:true}), true);
});
