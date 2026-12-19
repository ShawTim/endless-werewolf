import { runLive, tool, t, ToolRejected, type Game, type Table, type SeatSpec } from '@endless-werewolf/core';

import { seatFloorView } from './floor-view.ts';

export type Role = 'wolf' | 'seer' | 'villager';
export type Team = 'wolves' | 'village';
export interface Day {
  day: number; dawnVictim: string; survivors: string[];
  speeches: { speaker: string; text: string; zh?: string }[];
  votes: Record<string,string>; expelled: string | null;
}
export interface ClassicReport { players: string[]; days: Day[]; winner: Team }
export const RULES = `Classic Werewolf (this table): eight players: two wolves, one seer and five villagers. Roles never move. Each night the living wolves privately discuss and choose one non-wolf to eliminate; a split pack ballot is settled by seeded lot. The living seer checks one other living player's alignment that night, even if attacked. At dawn only the victim's name is announced. Living players have open discussion, then each secretly votes for one other living player; ballots are revealed together. Highest vote is expelled; a tie means nobody is expelled. No role reveal on elimination. Dead players cannot act. The village wins when no wolves remain; wolves win as soon as they equal or outnumber the other survivors. Eliminated players share their team's result.`;
export function victory(living: readonly Role[]): Team | null {
  const wolves = living.filter(r => r === 'wolf').length;
  return !wolves ? 'village' : wolves * 2 >= living.length ? 'wolves' : null;
}
export function leaders(ballots: readonly string[]): string[] {
  const counts = new Map<string,number>();
  for (const b of ballots) counts.set(b, (counts.get(b) ?? 0) + 1);
  const max = Math.max(...counts.values());
  return [...counts].filter(([,n]) => n === max).map(([name]) => name);
}

export type HuntOrder = 'seat' | 'shuffled';

export class ClassicWerewolf implements Game<ClassicReport> {
  readonly id = 'classic-werewolf'; readonly title = 'Classic Werewolf'; readonly minSeats = 8; readonly maxSeats = 8;
  private roles = new Map<string,Role>();
  private living = new Set<string>();
  private readonly options: { firstHuntOrder?: HuntOrder; maxActs?: number; fixedThinkMs?: number; eventOnly?: boolean; reviewDrafts?: boolean; bilingual?: boolean;
    /** Chinese display names (English seat name → zh) so bilingual speech uses the same names readers see. */
    zhNames?: Record<string, string> };
  constructor(options: ClassicWerewolf['options'] = {}) { this.options = options; }
  setup(table:Table) {
    if (new Set(table.seats.map(s=>s.name)).size !== table.seats.length) throw new Error('Classic Werewolf needs unique player names');
    const deck = table.rng.fork('roles').shuffle<Role>(['wolf','wolf','seer','villager','villager','villager','villager','villager']);
    this.roles = new Map(table.ids.map((id,i)=>[id,deck[i]])); this.living = new Set(table.ids);
    for (const id of table.ids) {
      const role = this.roles.get(id)!;
      const allies = table.ids.filter(s => s !== id && this.roles.get(s)==='wolf').map(s=>table.name(s));
      const card = `You are ${role}.` + (role==='wolf' ? ` Your packmate: ${allies.join(', ')}.` : '');
      table.workspace(id).mount('rules.md', RULES); table.workspace(id).mount('character.md', card); table.tellPinned(id,'character',card);
    }
  }
  systemPrompt(seat:SeatSpec) {
    return `You are ${seat.name}. ${RULES} Act only via the offered tools. You may bluff; distinguish your private information from public claims. Listening is a valid choice. In conversation, leave room for others to answer.` + (this.options.bilingual ? ' Supply matching English and written Traditional Chinese for public speech in the same call; only English is spoken at the table.' + this.zhNameGuide() : ' Use English for public speech.');
  }
  private zhNameGuide() {
    const names = Object.entries(this.options.zhNames ?? {});
    return names.length ? ` In the Chinese text refer to players by these names, never the English ones: ${names.map(([en, zh]) => `${en}=${zh}`).join('; ')}.` : '';
  }
  private team() { return victory([...this.living].map(id=>this.roles.get(id)!)); }
  private async choose(table:Table, id:string, act:string, prompt:string, eligible:string[]) {
      // Actions are collected before applying effects. A separate deterministic fallback per seat
      // keeps simultaneous ballots independent of the order real endpoints finish in.
      const canonical = eligible.map(s => table.name(s));
      const decisionRng = table.rng.fork(`${act}:${id}`);
      const fallback = decisionRng.pick(canonical);
      // Shuffle the tool enum only, on this already-forked stream after the canonical
      // fallback draw. No change to deals, pack chat, later ballots or tie-break RNG.
      const targets = act === 'hunt-1' && this.options.firstHuntOrder === 'shuffled'
        ? decisionRng.shuffle(canonical) : canonical;
      const floor = act.startsWith('vote-') ? seatFloorView(table,id) : undefined;
      const res=await table.ask(id,{ name:act,prompt:floor ? `${prompt}\n${floor.brief}` : prompt, maxSteps:3, fallback:()=>fallback,
        tools:[...table.workspace(id).tools({notebook:true}),...(floor ? [floor.read] : []),tool({name:'choose_target',description:prompt,terminal:true,params:t.object({target:t.oneOf(targets)}),handler:a=>a.target})] });
      return table.idOf(res.value as string);
  }
  /** Same night transition for the full game and first-night-only comparisons. */
  async playNight(table:Table, day:number) {
      const alive=[...this.living], wolves=alive.filter(id=>this.roles.get(id)==='wolf');
      const prey=alive.filter(id=>this.roles.get(id)!=='wolf'); const seer=alive.find(id=>this.roles.get(id)==='seer');
      table.phase(`night-${day}`,`Night ${day}.`);
      if(wolves.length>1) {
        const pack = table.createChannel({ name: 'Packmate', members: wolves, phases: [`night-${day}`], maxChars: 300, maxMessagesPerSeat: 1 });
        const notes = await table.askAll(wolves, () => ({
          name: `pack-talk-${day}`,
          prompt: `Message your living packmate privately in at most 300 characters. Living: ${alive.map(s=>table.name(s)).join(', ')}.`,
          maxSteps: 2, // one correction after a rejected call; a successful whisper ends the act
          fallback: () => '',
          tools: [tool({ name: 'whisper', description: 'Send one private suggestion, at most 300 characters.',
            terminal: true, params: t.object({ message: t.str({ max: 300 }) }), handler: a => a.message })],
        }));
        wolves.forEach((id, i) => { if (notes[i].value) pack.send(id, String(notes[i].value)); });
        pack.close();
      }
      const [attacks, inspected]=await Promise.all([Promise.all(wolves.map(id=>this.choose(table,id,`hunt-${day}`,'Choose the pack victim.',prey))),
        seer ? this.choose(table,seer,`inspect-${day}`,'Privately inspect one other survivor.',alive.filter(x=>x!==seer)) : Promise.resolve(null)]);
      if (seer && inspected) table.tellPinned(seer,`inspection-${day}`,`Night ${day}: ${table.name(inspected)} is ${this.roles.get(inspected)==='wolf'?'a wolf':'not a wolf'}.`);
      const victim=table.rng.fork(`hunt-tie:${day}`).pick(leaders(attacks));this.living.delete(victim);
      return victim;
  }
  async play(table:Table) {
    const days:Day[]=[]; const names=(ids: string[])=>ids.map(id=>table.name(id));
    while (!this.team()) {
      const day=days.length+1;
      const victim=await this.playNight(table, day);
      const survivors=[...this.living]; const round:Day={day,dawnVictim:table.name(victim),survivors:names(survivors),speeches:[],votes:{},expelled:null};days.push(round);
      table.phase(`day-${day}`,`Day ${day}.`);table.broadcast(`At dawn ${round.dawnVictim} was found dead. Survivors: ${round.survivors.join(', ')}.`);
      if(this.team()) break;
      await runLive(table,{seats:survivors,durationMs:110_000,fixedThinkMs:this.options.fixedThinkMs,maxActsPerSeat:this.options.maxActs??5,idleWakeMs:this.options.eventOnly?null:20_000,reviewDrafts:this.options.reviewDrafts??true,
        prompt:id=>`Day ${day}. ${round.survivors.join(', ')} are alive. This is a conversation, not a closing statement. Say the one thing you most want answered, or answer someone who just asked you something. A name and a reason can be enough. Leave the rest for your next exchange. If your point is already on the table, you can listen.\n${seatFloorView(table,id).brief}`,
        infoTools:id=>[...table.workspace(id).tools({notebook:true}),seatFloorView(table,id).read],
        speakTools:(id,utter)=>[tool({name:'speak',description:'Speak to the living table.',terminal:true,params:t.object({speech:t.str({max:900}),...(this.options.bilingual ? {zh:t.str({max:900,desc:'Equivalent written Traditional Chinese speech.'})} : {})}),
          handler:a=>{ const text=a.speech.trim(), zh=typeof a.zh==='string'?a.zh.trim():undefined; if(!text || (this.options.bilingual && (!zh || !/[\u3400-\u9fff]/u.test(zh))))throw new ToolRejected('Supply the requested speech text in each language.');
            utter({text,onAir:()=>round.speeches.push({speaker:table.name(id),text,...(zh?{zh}:{})})});return {ack:'queued'}; }})]});
      table.phase(`vote-${day}`,`Day ${day}: secret ballot.`);
      const ballots=await Promise.all(survivors.map(id=>this.choose(table,id,`vote-${day}`,'Vote to expel one other survivor.',survivors.filter(x=>x!==id))));
      round.votes=Object.fromEntries(survivors.map((id,i)=>[table.name(id),table.name(ballots[i])]));
      const top=leaders(ballots);if(top.length===1){this.living.delete(top[0]);round.expelled=table.name(top[0]);}
      table.broadcast(`Ballots: ${Object.entries(round.votes).map(([x,y])=>`${x} → ${y}`).join('; ')}. ${round.expelled?'Expelled: '+round.expelled:'Tie: no expulsion'}.`);
    }
    const winner=this.team()!;return {winners:table.ids.filter(id=>(this.roles.get(id)==='wolf')===(winner==='wolves')),summary:`${winner} win after ${days.length} night(s)`,result:{players:names(table.ids),days,winner}};
  }
}
