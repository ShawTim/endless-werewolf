import assert from 'node:assert/strict';
import { it } from 'node:test';
import { ScriptedPlayer, runGame } from '@endless-werewolf/core';
import { ClassicWerewolf } from '../src/index.ts';

for (const correct of [true, false]) {
  it(`overlong pack notes get one correction: ${correct ? 'only the corrected note is delivered' : 'two rejections leave no note'}`, async () => {
    const seats = Array.from({length:8}, (_, i) => ({ id:String(i+1), name:`P${i+1}`,
      player:new ScriptedPlayer(({seat,tools,lastError})=>{
        if (tools.some(x=>x.name==='whisper')) return {tool:'whisper',args:{message:correct && lastError ? `PACK-OK-${seat}` : 'X'.repeat(301)}};
        if (tools.some(x=>x.name==='listen')) return {tool:'listen',args:{until:'addressed'}};
        const target=tools.find(x=>x.name==='choose_target')!.params.json.properties!.target.enum![0];
        return {tool:'choose_target',args:{target}};
      }) }));
    const {record}=await runGame(new ClassicWerewolf({maxActs:1,eventOnly:true}),seats,{seed:43});
    const first=record.events.filter(e=>e.phase==='night-1');
    const calls=first.filter(e=>e.kind==='tool_call' && e.data?.tool==='whisper');
    const senders=new Set(calls.map(e=>e.actor!)); assert.equal(senders.size,2);
    for (const sender of senders) assert.deepEqual(calls.filter(e=>e.actor===sender).map(e=>e.data?.ok),[false,correct]);
    const delivered=first.filter(e=>e.kind==='info' && e.text?.includes('says: «'));
    assert.equal(delivered.length,correct?2:0);
    for (const e of delivered) {
      const sender=[...senders].find(s=>e.text!.includes(`PACK-OK-${s}»`));assert.ok(sender);
      assert.deepEqual(e.visibility,[...senders].filter(s=>s!==sender));
    }
    assert.equal(first.filter(e=>e.kind==='fallback'&&e.data?.act==='pack-talk-1').length,correct?0:2);
    assert.doesNotMatch(JSON.stringify(record.outcome.result),/PACK-OK|X{301}/);
  });
}
