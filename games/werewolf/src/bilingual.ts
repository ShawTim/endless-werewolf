/** Game-owned bilingual contract. The runtime only sees ordinary JSON tool schemas. */
import { t, ToolRejected, type Tool } from '@endless-werewolf/core';

export const roleZh: Record<string, string> = { Werewolf:'狼人', Seer:'預言家', Robber:'強盜', Troublemaker:'搗蛋鬼', Villager:'村民', Tanner:'皮匠', Minion:'爪牙', Insomniac:'失眠者' };
export const outcomeZh: Record<string,string> = { tanner_win:'皮匠遭處決。', village_win:'至少一名狼人遭處決。', werewolf_win:'沒有狼人遭處決。', village_win_no_wolf:'場上沒有狼人，也無人遭處決。', no_team_win:'場上沒有狼人，但有玩家遭處決。' };
export const validZh = (s: unknown): s is string => typeof s === 'string' && /[\u3400-\u9fff]/u.test(s) && !/[A-Za-z]{2,}|[么这没样开说话诉计装统游来换扑戏对学后变东着]|嘅|佢|唔|冇|哋|咗/u.test(s);

/** Only replay-facing prose is paired. Structural fields are never generated twice. */
export function inlineTool(original: Tool): Tool {
  const schema = original.params.json;
  const fields = ['speech','thought','quote'].filter(k => schema.properties?.[k]);
  if (!fields.length) return original;
  const required = fields.filter(k => schema.required?.includes(k));
  return { ...original, params: { json: { ...schema, required: [...(schema.required ?? []), 'zh_Hant'], properties: {
    ...schema.properties, zh_Hant: {type:'object', description:'Faithful written Traditional Chinese counterparts of the English fields. Use the supplied Chinese names; omit optional prose in both languages or neither.',
      properties: Object.fromEntries(fields.map(k=>[k,t.str({max:schema.properties![k].maxLength}).json])), required, additionalProperties:false},
  } } }, handler: args => {
    for (const k of fields) {
      const en = args[k], zh = args.zh_Hant?.[k];
      if (!required.includes(k) && !en && !zh) continue;
      if (typeof en !== 'string' || !/[a-z]/i.test(en) || /[\u3400-\u9fff]/u.test(en) || !validZh(zh)) throw new ToolRejected(`Provide ${k} in English and its equivalent in zh_Hant.${k} in written Traditional Chinese (no English words).`);
    }
    return original.handler(args);
  } };
}

/** Consume only game-owned prose overlays. Never merge arbitrary agent keys into game state. */
const prose = new Set(['speech','thought','quote','persona','night_memory','night_memory_text','reason','log_line','chat_history','error']);
function localText(value: unknown): boolean {
  if (Array.isArray(value)) return value.every(localText);
  return value === '' || (typeof value === 'string' && validZh(value));
}
export function projectTrack(value: unknown, chinese: boolean): any {
  if (Array.isArray(value)) return value.map(v=>projectTrack(v,chinese));
  if (!value || typeof value !== 'object') return value;
  const src = value as Record<string,any>;
  return Object.fromEntries(Object.entries(src).filter(([k]) => k !== '$zh').map(([k,v]) => {
    if (chinese && prose.has(k)) {
      const text = Object.hasOwn(src.$zh ?? {}, k) ? src.$zh[k] : v;
      if ((v && !text) || !localText(text)) throw new Error(`Incomplete inline zh-Hant field: ${k}`);
      return [k,text];
    }
    return [k,projectTrack(v,chinese)];
  }));
}
