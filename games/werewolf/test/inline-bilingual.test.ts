import assert from 'node:assert/strict';
import { it } from 'node:test';
import { t, tool, ToolRejected, validate } from '@endless-werewolf/core';
import { inlineTool, projectTrack } from '../src/bilingual.ts';

it('requires bilingual prose in one tool call before executing a game action', () => {
  let executed = 0;
  const vote = inlineTool(tool({ name:'cast_vote', description:'Vote', terminal:true,
    params:t.object({target:t.oneOf(['Ada','Ben']), thought:t.str()}), handler:() => ++executed }));
  const args = { target:'Ada', thought:'I saw Ada.' };
  assert.ok(validate(args, vote.params.json).length);
  assert.ok(validate({...args, zh_Hant:{thought:'我見到了她。',target:'Ben'}}, vote.params.json).length);
  for (const invalid of ['I saw Ada.', '我见到这人。', '', '我見到了 Ada。']) {
    assert.throws(() => vote.handler({...args,zh_Hant:{thought:invalid}}), ToolRejected);
  }
  assert.equal(executed,0);
  assert.equal(vote.handler({...args, zh_Hant:{thought:'我見到了她。'}}), 1);
});

it('projects each event independently, keeping structural values canonical and failing closed on missing prose', () => {
  const trace = [{speech:'Really?',target:'Ada',$zh:{speech:'真的嗎？',target:'Ben'}},
    {speech:'Really?',target:'Ben',$zh:{speech:'當真？'}}];
  assert.deepEqual(projectTrack(trace,true), [{speech:'真的嗎？',target:'Ada'},{speech:'當真？',target:'Ben'}]);
  assert.deepEqual(projectTrack(trace,false),[{speech:'Really?',target:'Ada'},{speech:'Really?',target:'Ben'}]);
  assert.throws(()=>projectTrack({quote:'Unpaired English'},true), /Incomplete inline/);
});
