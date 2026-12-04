/** Paid, first-night-only paired trial on existing private bilingual Classic recordings.
 * node --experimental-strip-types games/classic-werewolf/compare-first-hunt.ts ARCHIVE NEW_OUTPUT --live
 * Keeps the ORIGINAL whispers and seer action by strict replay. Only wolves' hunt-1
 * requests go to real endpoints. Compare a fresh canonical arm with a fresh shuffled arm.
 */
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdirSync,readdirSync,readFileSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {LLMPlayer,ReplayProvider,buildProvider,runGame,type GameRecord,type Provider,type ToolSchema} from '@endless-werewolf/core';
import {loadDotenv,readCassette} from '@endless-werewolf/core/node';
import {ClassicWerewolf,type ClassicReport,type HuntOrder} from './src/index.ts';

const [archive,output,flag]=process.argv.slice(2);
if(!archive||!output||flag!=='--live')throw Error('Usage: compare-first-hunt.ts ARCHIVE NEW_OUTPUT --live (paid requests)');
loadDotenv(fileURLToPath(new URL('../../.env',import.meta.url))); const out=resolve(output);mkdirSync(out,{mode:0o700});
const ids=readdirSync(archive).filter(x=>/^game_\d+$/.test(x)).sort(); assert.ok(ids.length);
const digest=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const json=(f:string)=>JSON.parse(readFileSync(f,'utf8'));
const save=(f:string,x:unknown)=>writeFileSync(join(out,f),JSON.stringify(x,null,2)+'\n',{mode:0o600,flag:'wx'});
interface Ballot {name:string;options:string[];evidence:string;target:string}
async function paired(id:string){
  const dir=join(archive,id), record:GameRecord<ClassicReport>=json(join(dir,'record.json')), tape=readCassette(join(dir,'cassette.jsonl'));assert.equal(record.game,'classic-werewolf');
  async function arm(order:HuntOrder,paid:boolean){
    const g=new ClassicWerewolf({bilingual:true,firstHuntOrder:order}); const ballots=new Map<string,Ballot>(); let calls=0,tokens=0;
    const seats=record.seats.map(s=>{
      const replay=new ReplayProvider(s.name,tape,true);const real=paid?buildProvider(String(s.meta!.profile),{},s.name,process.env):undefined;
      if(real)assert.equal(real.model,s.model,'configured model changed');let hunt=false;
      const provider:Provider={model:s.model,label:s.name,async complete(msgs,tools,choice){
        if(!hunt||!real)return replay.complete(msgs,tools);
        const res=await real.complete(msgs,tools,choice);calls++; tokens+=res.usage.promptTokens+res.usage.completionTokens;return res;
      }};
      const player=new LLMPlayer(provider,{hooks:{beforeModel:({act,step,messages,tools})=>{
        hunt=act==='hunt-1';if(!hunt||step!==0)return;
        const normalized:ToolSchema[]=structuredClone(tools);const schema=normalized.find(t=>t.function.name==='choose_target')!.function.parameters.properties!.target;
        const options=[...schema.enum!] as string[];schema.enum=[...options].sort();
        ballots.set(s.id,{name:s.name,options,evidence:digest([messages,normalized]),target:''});
      }}});return {id:s.id,name:s.name,meta:s.meta,player};
    });
    const {record:r}=await runGame({id:g.id,title:g.title,minSeats:8,maxSeats:8,setup:t=>g.setup(t),systemPrompt:s=>g.systemPrompt(s),async play(t){const victim=t.name(await g.playNight(t,1));return {winners:[],summary:'First night only',result:victim};}},seats,{seed:record.seed});
    for(const e of r.events){if(e.kind==='provider_error'||e.kind==='fallback')throw Error(`${id} ${order}: provider failure or fallback; trial invalid`);
      if(e.kind==='tool_call'&&e.data?.act==='hunt-1'&&e.data.tool==='choose_target'&&e.data.ok)ballots.get(e.actor!)!.target=(e.data.args as {target:string}).target;
    }
    assert.equal(ballots.size,2);for(const b of ballots.values())assert.ok(b.options.length===6 && b.options.includes(b.target));
    return {victim:r.outcome.result,ballots:[...ballots].sort(([a],[b])=>a.localeCompare(b)).map(([,v])=>v),calls,tokens};
  }
  // Prove we reconstructed the archived hook/act boundary and tie break before spending.
  const archived=await arm('seat',false);assert.equal(archived.victim,record.outcome.result.days[0].dawnVictim);
  const orders:HuntOrder[]=Number(record.seed)%2?['seat','shuffled']:['shuffled','seat'];const arms={} as Record<HuntOrder,typeof archived>;
  for(const order of orders){ const r=await arm(order,true);r.ballots.forEach((b,i)=>{const ref=archived.ballots[i];assert.equal(b.evidence,ref.evidence);assert.equal(b.name,ref.name);if(order==='seat')assert.deepEqual(b.options,ref.options);});arms[order]=r; }
  const result={seed:record.seed,archived,...arms};save(`${id}.json`,result);console.log(`${id} (${record.seed}) archived=${archived.victim} seat=${arms.seat.victim} shuffled=${arms.shuffled.victim}`);
  return result;
}
// At most two concurrent games; stop taking new work if a comparison fails.
const results:Awaited<ReturnType<typeof paired>>[]=[];let next=0,failed=false;
async function worker(){while(!failed && next<ids.length){const id=ids[next++];try{results.push(await paired(id));}catch(e){failed=true;throw e;}}}
const workers=await Promise.allSettled([worker(),worker()]);for(const w of workers)if(w.status==='rejected')throw w.reason;
results.sort((a,b)=>Number(a.seed)-Number(b.seed));save('results.json',results);
