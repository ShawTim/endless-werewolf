import { clockLabel, quoteUntrusted, t, tool, type GameEvent, type SeatId, type Table } from '@endless-werewolf/core';

interface Line { number: number; day: number; at: number; actor: SeatId; name: string; text: string }
type Delivery = 'queued' | 'aired' | 'withdrawn';

/** A snapshot, not a live query during a model call. Never inspect GM cutoff events,
 * another seat's drafts, night info, tool arguments or model reasoning. Public ordinal
 * numbers (unlike raw trace seq) are stable when independent model requests overlap. */
export function floorView(visible: readonly GameEvent[], seat: SeatId, nameOf: (id: SeatId)=>string, phase: string) {
  const lines: Line[] = [];
  let lastOwn: Line | undefined;
  let receipt: { day: number; state: Delivery } | undefined;
  const ownCounts = new Map<number,number>();
  for (const e of visible) {
    const m = /^day-(\d+)$/.exec(e.phase);
    if (!m) continue;
    const day = Number(m[1]), d = e.data;
    if (e.visibility === 'public' && e.kind === 'info' && d?.fromPlayer === true && e.actor && typeof e.text === 'string') {
      const line = {number: lines.length + 1, day, at: Number(d.atMs ?? 0), actor:e.actor, name:nameOf(e.actor), text:e.text};
      lines.push(line);
      if (e.actor === seat) {
        lastOwn = line; receipt = {day,state:'aired'};
        ownCounts.set(day,(ownCounts.get(day) ?? 0) + 1);
      }
    } else if (e.actor === seat && Array.isArray(e.visibility) && e.visibility.length===1 && e.visibility[0]===seat) {
      if (e.kind==='act_end' && /^(?:live|review)@/.test(String(d?.act)) && (d?.tool==='speak' || d?.tool==='keep_draft')) receipt={day,state:'queued'};
      if (e.kind==='game' && d?.type==='draft_decision' && d.decision==='withdraw') receipt={day,state:'withdrawn'};
    }
  }
  const label = (l:Line, max:number) => `#${l.number} D${l.day} ${clockLabel(l.at)} ${quoteUntrusted(l.name,80)}: «${quoteUntrusted(l.text,max)}»`;
  const status = !receipt ? 'No draft submitted.' : `Day ${receipt.day}: ` + ({
    aired:'aired — the table heard it.', withdrawn:'withdrawn — not heard.',
    queued: phase === `day-${receipt.day}` ? 'queued — not heard yet.' : 'not aired before discussion closed — not heard.',
  }[receipt.state]);
  const since = lines.slice(lastOwn?.number ?? 0);
  const brief = [
    `Your private delivery receipt (latest draft): ${status}`,
    `Your public speaking record: ${[...ownCounts].map(([day,n])=>`D${day}: ${n}`).join('; ') || 'no aired speeches'}.` + (lastOwn ? ` Last: ${label(lastOwn,120)}` : ''),
    `Public speeches since ${lastOwn ? 'your last aired speech' : 'play began'}: ${since.length}.` + (since.length ? ` Most recent ${Math.min(3,since.length)} (excerpts):` : ''),
    ...since.slice(-3).map(l=>label(l,140)),
    `Use read_public_floor for the exact public record. No public entry does not tell you why someone was quiet.`,
  ].join('\n');
  const read = tool({name:'read_public_floor',description:`Read up to six full, already-aired public speeches in chronological order, across days. Start at a public # (1-based); omit start for the latest six. Snapshot has ${lines.length} speeches.`,
    params:t.object({start:t.int(1,Math.max(1,lines.length))},{optional:['start']}),
    handler:({start})=>{const i=start===undefined?Math.max(0,lines.length-6):start-1;return lines.slice(i,i+6).map(l=>label(l,900)).join('\n') || '(no public speeches yet)';}});
  return {brief,read};
}
export const seatFloorView = (table:Table,id:SeatId) => floorView(table.log.viewFor(id),id,s=>table.name(s),table.log.phase);
