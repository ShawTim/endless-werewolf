import { randomUUID } from 'node:crypto';
import {
  HumanPlayer,
  ScriptedPlayer,
  runGame,
  t,
  tool,
  validate,
  type HumanChooser,
  type Player,
  type Policy,
  type Table,
  type Tool,
} from '@endless-werewolf/core';
import { Werewolf, deckRules, resolve, countBallots, type PlayerProfile } from '@endless-werewolf/werewolf';
import { roleZh, outcomeZh } from '../../games/werewolf/src/bilingual.ts';
import { Floor, HUMAN, type Line, type Pace } from './floor.ts';

export type RoomOptions = {
  profiles: PlayerProfile[];
  deck: string[];
  pace: Pace;
  seed: string;
  makeAgent?: (seat: string, signal: AbortSignal) => Player;
};

type Pending = { id: string; tools: Tool[]; answer: (choice: Awaited<ReturnType<HumanChooser>>) => void };
type Phase = 'night' | 'dawn' | 'day' | 'vote' | 'result' | 'error';

// Each practice player receives its own starting role, memories and public lines.
// It never receives a reference to the deal, center or other players' workspaces.
function practice(names: string[], facts: string[], lines: () => Line[]): Policy {
  let first = true;
  return ({ seat, name: act, rng }) => {
    const name = names[Number(seat) - 1];
    const others = names.filter((n) => n !== name);
    const target = rng.pick(others);
    const move = (tool: string, args: Record<string, unknown>) => ({ tool, args });
    if (act.startsWith('night:')) {
      const thought = 'Choose a legal target.';
      if (act === 'night:Werewolf') return move('peek_center_card', { card_index: rng.int(0, 2), thought });
      if (act === 'night:Seer') return move('seer_inspect_player', { target, thought });
      if (act === 'night:Robber') return move('robber_rob', { target, thought });
      return move('troublemaker_swap', { targets: rng.sample(others, 2), thought });
    }
    const role = facts[0];
    const log = lines();
    if (act === 'vote') {
      const suspects = others.filter((n) => facts.some((f) => f.includes(`${n}的牌，是狼人`)));
      const accusations = log.flatMap((line) =>
        others.filter((n) => line.text.includes(n) && /懷疑|投|係狼/.test(line.text)),
      );
      const list = suspects.length ? suspects : accusations;
      return move('cast_vote', { target: list.length ? rng.pick(list) : target });
    }
    const last = log.at(-1);
    const speaker = last && names[Number(last.seat) - 1];
    const speak = (text: string) => move('speak', { text });
    if (first) {
      first = false;
      if (['預言家', '強盜', '搗蛋鬼'].includes(role)) return speak(`我開局是${role}。${facts.slice(1).join('')}`);
      if (role === '皮匠') return speak('先說好，我昨晚的確見過狼。不過我現在不會告訴你們是誰。');
      return speak(`我是村民。${target}，你昨晚有行動嗎？`);
    }
    if (!last || last.seat === seat || (rng.next() < 0.42 && !last.text.includes(name))) return move('listen', {});
    if (last.text.includes(name)) return speak(`${speaker}，你提到我，是因為查過我的牌，還是只是想試探我？`);
    if (last.text.includes('換')) return speak(`如果${speaker}說的換牌屬實，我們要看最後的牌，而不只是起始牌。`);
    if (last.text.includes('村民')) return speak(`又有人說是村民。${speaker}，你能確定沒有人換走你的牌嗎？`);
    return speak(
      rng.pick([
        `我有點懷疑${speaker}。${target}，你怎麼看？`,
        `先別急著投票。${target}，你有線索能印證${speaker}的說法嗎？`,
        `如果兩隻狼都在中央呢？${speaker}，你能排除這個可能嗎？`,
      ]),
    );
  };
}

export class Room {
  readonly id = randomUUID();
  private readonly cancel = new AbortController();
  private readonly game: Werewolf;
  private readonly facts = new Map<string, string[]>();
  private readonly options: RoomOptions;
  private readonly notify: () => void;
  private phase: Phase = 'night';
  private pending?: Pending;
  private gate?: () => void;
  private floor?: Floor;
  private result?: ReturnType<typeof resolve>;
  private fallback = false;

  constructor(options: RoomOptions, notify: () => void) {
    this.options = options;
    this.notify = notify;
    for (const p of options.profiles) this.facts.set(p.id, []);
    this.game = new Werewolf({
      profiles: options.profiles,
      roles: options.deck,
      gameId: this.id,
      onNightMemory: (seat, _, zh) => this.facts.get(seat)!.push(zh),
    });
  }

  // Explicit player projection: no event log, prompt, seed, private decision or current card.
  view() {
    const me = this.game.state.players[HUMAN];
    return {
      room: this.id,
      phase: this.phase,
      role: me.initial_role,
      memory: this.facts.get(HUMAN)!.slice(1),
      request: this.pending && { id: this.pending.id, actions: this.pending.tools.map((t) => t.name) },
      lines: this.floor?.lines.slice() ?? [],
      now: Date.now(),
      ends: this.floor?.ends,
      fallback: this.result && this.fallback,
      result: this.result && {
        reason: outcomeZh[this.result.outcome],
        team: this.result.winner_team,
        won: this.result.winners.includes(me.name),
        executed: this.result.executed,
        cards: this.result.final_roles,
        votes: this.result.votes,
        center: this.game.state.center_cards,
      },
    };
  }

  private choose: HumanChooser = async ({ tools }) => {
    if (this.cancel.signal.aborted) return null;
    return new Promise((resolve) => {
      this.pending = { id: randomUUID(), tools: tools.filter((t) => t.terminal), answer: resolve };
      this.notify();
    });
  };

  receive(message: Record<string, unknown>): boolean {
    if (message.room !== this.id || this.cancel.signal.aborted) return false;
    if (message.type === 'action') {
      const p = this.pending;
      const spec = p?.tools.find((t) => t.name === message.action);
      if (
        !p ||
        p.id !== message.request ||
        !spec ||
        !message.args ||
        typeof message.args !== 'object' ||
        Array.isArray(message.args)
      )
        return false;
      const args = { ...message.args, ...(this.phase === 'night' && { thought: 'Human choice.' }) };
      if (validate(args, spec.params.json).length) return false;
      this.pending = undefined;
      p.answer({ tool: spec.name, args });
      this.notify();
      return true;
    }
    if (this.phase === 'dawn' && message.type === 'begin' && this.gate) {
      this.gate();
      return true;
    }
    if (this.phase !== 'day' || !this.floor) return false;
    if (message.type === 'typing') {
      this.floor.typing();
      return true;
    }
    if (message.type === 'end') {
      this.endDiscussion();
      return true;
    }
    return (
      message.type === 'speak' &&
      typeof message.text === 'string' &&
      this.floor.speak(message.text.trim().replace(/\s+/g, ' '))
    );
  }

  private wait() {
    return new Promise<void>((resolve) => {
      this.gate = () => {
        this.gate = undefined;
        resolve();
      };
    });
  }

  private endDiscussion() {
    this.floor?.stop();
    this.phase = 'vote';
    this.gate?.();
    this.notify();
  }

  close() {
    this.cancel.abort();
    this.floor?.stop();
    this.gate?.();
    this.pending?.answer(null);
    this.pending = undefined;
  }

  private fail() {
    if (this.cancel.signal.aborted || this.result) return;
    this.phase = 'error';
    this.close();
    this.notify();
  }

  async run() {
    const { profiles, deck, seed, makeAgent } = this.options;
    const names = profiles.map((p) => p.name);
    const seats = profiles.map(({ id, name, persona }) => ({
      id,
      name,
      persona,
      player:
        id === HUMAN
          ? new HumanPlayer(this.choose)
          : makeAgent
            ? makeAgent(id, this.cancel.signal)
            : new ScriptedPlayer(
                practice(names, this.facts.get(id)!, () => this.floor?.lines ?? []),
                { seed },
              ),
    }));
    try {
      await runGame(
        {
          id: 'local-one-night',
          title: '一夜狼人殺',
          minSeats: 6,
          maxSeats: 6,
          setup: (table) => {
            this.game.setup(table);
            for (const id of table.ids)
              this.facts.get(id)!.unshift(roleZh[this.game.state.players[id].initial_role]);
          },
          systemPrompt: (seat) =>
            `You are ${seat.name}. ${deckRules(deck)}\n玩家：${names.join('、')}。${names[0]} 是真人。以自然繁體中文討論，理解廣東話。你只知道自己的起始牌和收到的私人消息；不要假設知道最終身份。用工具行動。公開發言簡短具體，可質疑、說謊或保持沉默。`,
          play: (table) => this.play(table),
        },
        seats,
        {
          seed,
          onEvent: (e) => {
            if (e.kind === 'provider_error') this.fail();
            if (e.kind === 'fallback') this.fallback = true;
          },
        },
      );
    } catch {
      this.fail();
    }
  }

  private async play(table: Table) {
    const signal = this.cancel.signal;
    this.notify();
    await this.game.playNight();
    signal.throwIfAborted();
    this.phase = 'dawn';
    const ready = this.wait();
    this.notify();
    await ready;
    signal.throwIfAborted();
    table.phase('day');
    this.phase = 'day';
    const day = this.wait();
    this.floor = new Floor(
      table,
      this.options.pace,
      this.notify,
      () => this.endDiscussion(),
      () => this.fail(),
    );
    this.notify();
    await day;
    signal.throwIfAborted();
    table.phase('vote');
    const choices = await table.askAll(table.ids, (id) => ({
      name: 'vote',
      prompt: '討論結束。依據最後身份與公開對話，秘密投票給另一位玩家。',
      tools: [
        tool({
          name: 'cast_vote',
          description: '鎖定選票。',
          terminal: true,
          params: t.object({ target: t.oneOf(table.otherNames(id)) }),
          handler: ({ target }) => target,
        }),
      ],
      maxSteps: 2,
      fallback: () => null,
    }));
    signal.throwIfAborted();
    const votes = Object.fromEntries(
      table.ids.map((id, i) => {
        const target = choices[i].value;
        return [table.name(id), typeof target === 'string' ? target : table.rng.pick(table.otherNames(id))];
      }),
    );
    const outcome = resolve(this.game.state, {
      status: 'completed',
      game_id: this.id,
      votes,
      ...countBallots(votes),
      vote_trace: [],
    });
    this.result = outcome;
    this.phase = 'result';
    this.notify();
    return { winners: outcome.winners.map((name) => table.idOf(name)), summary: outcome.reason, result: outcome };
  }
}
