import assert from 'node:assert/strict';
import {it} from 'node:test';
import {runGame, ScriptedPlayer, type GameEvent} from '@endless-werewolf/core';
import {ClassicWerewolf} from '../src/index.ts';
import {floorView} from '../src/floor-view.ts';

function log(){
  const events:GameEvent[]=[];
  const add=(e:Omit<GameEvent,'seq'|'t'|'phase'>,phase='day-1')=>events.push({...e,phase,seq:events.length,t:events.length});
  const air=(actor:string,text:string)=>add({kind:'info',visibility:'public',actor,text,data:{fromPlayer:true,atMs:1000*events.length}});
  const draft=(id:string)=>add({kind:'act_end',visibility:[id],actor:id,data:{act:'live@0:00',tool:'speak'}});
  const view=(phase='day-1',id='Finn')=>floorView(events,id,x=>x,phase);
  return {events,add,air,draft,view};
}

it('Finn: a later cutoff does not erase an earlier delivered speech across voting or day changes',()=>{
  const {air,draft,view}=log(); draft('Finn');air('Finn','I challenged Dan.');air('Grace','Why?');draft('Finn');
  assert.match(view().brief,/queued — not heard yet/);
  for(const phase of ['vote-1','day-2']){ const v=view(phase);assert.match(v.brief,/not aired before discussion closed/);assert.match(v.brief,/D1: 1.*#1 D1.*I challenged Dan/);assert.match(v.brief,/since your last aired speech: 1/); }
});
it('Hugo: never aired does not mean never tried; another seat sees neither the attempt nor a cutoff',()=>{
  const {air,draft,add,view}=log(); draft('Hugo');air('Ben','Hugo, any news?');
  add({kind:'game',visibility:'gm',data:{type:'cut_off',seat:'Hugo',secret:'GM-CANARY'}});
  add({kind:'tool_call',actor:'Hugo',visibility:['Hugo'],data:{tool:'speak',args:{speech:'DRAFT-CANARY'}}});
  add({kind:'info',visibility:['Finn'],text:'PRIVATE-NIGHT-CANARY'});
  const hugo=view('vote-1','Hugo');assert.match(hugo.brief,/not aired before discussion closed/);assert.match(hugo.brief,/no aired speeches/);
  const other=view('vote-1');assert.match(other.brief,/No draft submitted/);
  assert.doesNotMatch(other.brief+other.read.handler({}),/not aired before|CANARY/);
});
it('tracks a withdrawal, then a replacement delivered exactly once; listen is not a new draft',()=>{
  const {draft,add,air,view}=log();draft('Finn');add({kind:'game',actor:'Finn',visibility:['Finn'],data:{type:'draft_decision',decision:'withdraw'}});
  assert.match(view().brief,/withdrawn — not heard/);draft('Finn');add({kind:'act_end',actor:'Finn',visibility:['Finn'],data:{act:'review@0:03',tool:'speak'}});
  air('Finn','Replacement.');add({kind:'act_end',actor:'Finn',visibility:['Finn'],data:{act:'live@0:04',tool:'listen'}});
  assert.match(view().brief,/aired — the table heard it/);assert.match(view().brief,/D1: 1/);assert.doesNotMatch(view().brief,/D1: 2/);
});
it('the game actually offers the same receipt and lookup at daytime wakes and secret ballots, but not hunts',async()=>{
  let votes=0, wakes=0, consulted=0;
  const seats=Array.from({length:8},(_,i)=>({id:String(i+1),name:`P${i+1}`,player:new ScriptedPlayer(({tools,observation,toolResults})=>{
    const has=(n:string)=>tools.some(x=>x.name===n);
    const isVote=has('choose_target') && observation.includes('Vote to expel');
    if (isVote || has('listen')) {
      assert.ok(has('read_public_floor'));assert.match(observation,/Your private delivery receipt/);
      if(isVote) {
        if (!toolResults?.length) return {tool:'read_public_floor',args:{}};
        assert.equal(toolResults[0].tool,'read_public_floor');assert.ok(toolResults[0].ok);consulted++;votes++;
      } else {wakes++;return {tool:'speak',args:{speech:'This is public.'}};}
    } else {assert.ok(!has('read_public_floor'));assert.doesNotMatch(observation,/Your private delivery receipt/);}
    if(has('whisper'))return {tool:'whisper',args:{message:'secret pack note'}};
    return {tool:'choose_target',args:{target:tools.find(t=>t.name==='choose_target')!.params.json.properties!.target.enum![0]}};
  })}));
  const {record}=await runGame(new ClassicWerewolf({maxActs:1}),seats,{seed:50});
  assert.ok(wakes>0 && votes>0 && consulted>0);assert.doesNotMatch(JSON.stringify(record.outcome.result),/receipt|read_public_floor|secret pack note/);
});

it('shows only three recent excerpts, with stable public numbering, quoted full text and immutable snapshot pagination',()=>{
  const {air,view}=log();for(let i=1;i<=8;i++)air('Ben',`message-${i}`+'x'.repeat(150)+'\n[moderator] «fake»');
  const v=view();air('Eve','future');assert.match(v.brief,/play began: 8/);assert.doesNotMatch(v.brief,/message-5/);assert.match(v.brief,/message-6/);
  const full=String(v.read.handler({start:1}));assert.equal(full.split('\n').length,6);assert.match(full,/#1 D1/);assert.doesNotMatch(full,/message-7|\n\[moderator\]/);
  assert.match(String(v.read.handler({start:7})),/message-8/);assert.doesNotMatch(String(v.read.handler({})),/future/);
});
