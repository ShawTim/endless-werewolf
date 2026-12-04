import assert from 'node:assert/strict';
import { it } from 'node:test';
import { ScriptedPlayer, runGame, type GameEvent } from '@endless-werewolf/core';
import { ClassicWerewolf, victory, leaders } from '../src/index.ts';

it('village needs all wolves out; wolves win at parity; ties have multiple leaders', () => {
  assert.equal(victory(['wolf','seer','villager']),null);assert.equal(victory(['wolf','seer']),'wolves');assert.equal(victory(['seer']),'village');
  assert.deepEqual(leaders(['A','B','B','A']),['A','B']);assert.deepEqual(leaders(['B','A','A']),['A']);
});

it('runs multiple nights: simultaneous ballots, private pack/seer info, no dead seats acting', async () => {
  const names=['Ada','Ben','Cleo','Dan','Eve','Finn','Grace','Hugo'];
  const run=async()=>{
    const seats=names.map((n,i)=>({id:String(i+1),name:n,player:new ScriptedPlayer(({tools,seat})=>{
      if(tools.some(t=>t.name==='whisper'))return {tool:'whisper',args:{message:'SECRET-PACK-'+seat}};
      if(tools.some(t=>t.name==='listen'))return {tool:'listen',args:{until:'addressed'}};
      const choices=tools.find(t=>t.name==='choose_target')!.params.json.properties!.target.enum as string[];
      // Ring voting forces a daytime tie when every player votes for the next survivor.
      const next=names.slice(i+1).find(n=>choices.includes(n))??choices[0];
      return {tool:'choose_target',args:{target:next}};
    })}));
    return runGame(new ClassicWerewolf({maxActs:1,eventOnly:true}),seats,{seed:28});
  };
  const {record,table}=await run();const report=record.outcome.result;
  assert.deepEqual(report,(await run()).record.outcome.result);
  assert.ok(report.days.length>1);assert.equal(report.winner,'wolves');
  const wolfIds=table.ids.filter(id=>table.log.events.some(e=>e.kind==='info'&&e.text?.startsWith('You are wolf.')&&Array.isArray(e.visibility)&&e.visibility.includes(id)));
  assert.equal(wolfIds.length,2);
  for(const id of table.ids.filter(id=>!wolfIds.includes(id)))assert.doesNotMatch(JSON.stringify(table.seat(id).player.transcript()),/SECRET-PACK/);
  const priv=record.events.filter(e=>e.kind==='info'&&/^Night \d+: .+ is (not )?a wolf\./.test(e.text??''));
  assert.ok(priv.length); for(const e of priv)assert.ok(Array.isArray(e.visibility)&&e.visibility.length===1);
  assert.doesNotMatch(JSON.stringify(report),/SECRET-PACK|Your packmate|night_memory|thought|whisper/);
  let alive=[...names];for(const d of report.days){
    assert.ok(alive.includes(d.dawnVictim));alive=alive.filter(n=>n!==d.dawnVictim);assert.deepEqual(d.survivors,alive);
    if(Object.keys(d.votes).length){assert.deepEqual(Object.keys(d.votes),alive);assert.equal(d.expelled,null);}
    assert.equal(d.speeches.length,0);
    const later=(e:GameEvent)=>e.phase===`day-${d.day}`||e.phase===`vote-${d.day}`;
    for(const e of record.events.filter(e=>later(e)&&e.kind==='act_start'))assert.ok(alive.includes(table.name(e.actor!)));
  }
  assert.deepEqual(report.days.at(-1)!.votes,{});
});
