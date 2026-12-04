import assert from 'node:assert/strict';
import {it} from 'node:test';
import {ScriptedPlayer,runGame} from '@endless-werewolf/core';
import {ClassicWerewolf,type HuntOrder} from '../src/index.ts';

it('changes only first-hunt presentation; even fallbacks, RNG and later choices are unchanged',async()=>{
  async function observe(firstHuntOrder:HuntOrder){
    const choices: {seat:string; prompt:string; options:string[]}[]=[];
    const seats=['Ada','Ben','Cleo','Dan','Eve','Finn','Grace','Hugo'].map((name,i)=>({name,id:String(i+1),player:new ScriptedPlayer(({tools,seat,observation})=>{
      const target=tools.find(x=>x.name==='choose_target');
      if(target){choices.push({seat,prompt:observation,options:[...target.params.json.properties!.target.enum!] as string[]});return null;} // force deterministic fallback
      if(tools.some(x=>x.name==='whisper'))return {tool:'whisper',args:{message:'Private pack note'}};
      return {tool:'listen',args:{until:'addressed'}};
    })}));
    const {record}=await runGame(new ClassicWerewolf({firstHuntOrder,maxActs:1,eventOnly:true}),seats,{seed:8001});
    return {choices,report:record.outcome.result};
  }
  const a=await observe('seat'), b=await observe('shuffled');assert.deepEqual(b,await observe('shuffled'));assert.deepEqual(a.report,b.report);
  assert.equal(a.choices.length,b.choices.length);let changes=0;
  for(const [i,x] of a.choices.entries()){
    const y=b.choices[i];assert.equal(x.seat,y.seat);assert.equal(x.prompt,y.prompt);
    assert.deepEqual([...x.options].sort(),[...y.options].sort());
    if(x.options.join()!==y.options.join()){assert.match(x.prompt,/Choose the pack victim/);assert.equal(x.options.length,6);changes++;}
  }
  assert.equal(changes,2);
});
