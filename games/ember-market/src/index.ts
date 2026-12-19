/** Ember Market: spend a finite purse on relics valued differently by each guild. */
import { t, type BoardGame, type BoardEvent, type BoardSeat, type SeatId } from '@endless-werewolf/core';

const relics = ['glass', 'amber', 'jade'] as const;
type Relic = typeof relics[number];
interface Lot { relic: Relic; value: number }
interface Sale extends Lot { winner: SeatId | null; price: number }
export interface MarketState {
  seats: readonly BoardSeat[];
  commissions: Record<SeatId, Relic>;
  coins: Record<SeatId, number>;
  lots: Lot[];
  sales: Sale[];
}
export interface MarketView {
  lot: Lot | null; round: number; commission: Relic; budget: number;
  balances: Record<SeatId, number>; priority: SeatId[]; sales: Sale[];
}
export type MarketAction = { name: 'offer'; args: { coins: number } };
export interface MarketResult { scores: Record<SeatId, number>; sales: Sale[]; coins: Record<SeatId, number> }

const PURSE = 12;
const total = (values: number[]) => values.reduce((a, b) => a + b, 0);
function order(s: MarketState) {
  const start = s.sales.length % s.seats.length;
  return [...s.seats.slice(start), ...s.seats.slice(0, start)].map(p => p.id).filter(id => s.coins[id] > 0);
}

export const emberMarket: BoardGame<MarketState, MarketAction, MarketView, MarketResult> = {
  id: 'ember-market', version: '1', title: 'Ember Market', minSeats: 2, maxSeats: 6,
  setup(seats, rng) {
    const commissions = Object.fromEntries(seats.map(p => [p.id, rng.pick(relics)]));
    const coins = Object.fromEntries(seats.map(p => [p.id, PURSE]));
    const lots = rng.shuffle([...relics, ...relics]).map(relic => ({ relic, value: rng.int(2, 5) }));
    const events: BoardEvent[] = seats.map(p => ({ kind: 'private', seat: p.id, pin: 'commission',
      text: `Your private commission: ${commissions[p.id]} relics are worth 3 extra points to you.` }));
    return { state: { seats, commissions, coins, lots, sales: [] }, events: [{ kind: 'phase', name: 'auction' }, ...events] };
  },
  systemPrompt: ({ id, name }) => `You are ${name} (${id}) at Ember Market. Six sealed auctions, two lots per relic type. ` +
    `Start with ${PURSE} coins. Bid secretly or offer zero to pass. Highest positive offer wins and pays their bid. ` +
    'Ties follow the rotating priority list. No coins means no further bids. Score each won lot at face value, ' +
    'plus 3 for each matching your private commission and 1 for every 3 unspent coins. Highest score wins; ties share victory.',
  decision: s => ({ name: `offer-${s.sales.length + 1}`, seats: order(s), maxSteps: 3 }),
  observe: (s, seat) => ({
    lot: s.lots[s.sales.length] ?? null, round: s.sales.length + 1, commission: s.commissions[seat], budget: s.coins[seat],
    balances: s.coins, priority: order(s), sales: s.sales,
  }),
  prompt: v => !v.lot ? 'Auction closed.' : `Round ${v.round}/6: ${v.lot.relic} (${v.lot.value} points). Your commission: ${v.commission}. ` +
    `You have ${v.budget} coins. Balances: ${JSON.stringify(v.balances)}. Tie priority: ${v.priority.join(' > ')}. ` +
    `Past sales: ${JSON.stringify(v.sales)}. Submit your sealed offer.`,
  legalActions(v) {
    const params = t.object({ coins: t.int(0, v.budget) });
    return [{ name: 'offer', description: 'Commit coins in secret. Zero passes.', params }];
  },
  fallback: () => ({ name: 'offer', args: { coins: 0 } }),
  apply(s, moves) {
    const lot = s.lots[s.sales.length];
    const price = Math.max(...moves.map(m => m.action.args.coins));
    const winner = price ? moves.find(m => m.action.args.coins === price)!.seat : null;
    const sale = { ...lot, price, winner };
    const coins = { ...s.coins };
    if (winner) coins[winner] -= price;
    const text = winner ? `${s.seats.find(p => p.id === winner)!.name} wins ${lot.relic} for ${price} coins.` : `No offers for ${lot.relic}.`;
    return { state: { ...s, coins, sales: [...s.sales, sale] }, events: [
      { kind: 'public', text, data: { type: 'sale', ...sale } },
    ] };
  },
  outcome(s) {
    if (s.sales.length < s.lots.length && order(s).length) return null;
    const scores = Object.fromEntries(s.seats.map(({ id }) => [id, Math.floor(s.coins[id] / 3) +
      total(s.sales.filter(sale => sale.winner === id).map(l => l.value + (l.relic === s.commissions[id] ? 3 : 0)))]));
    const best = Math.max(...Object.values(scores));
    const winners = s.seats.filter(p => scores[p.id] === best);
    return { winners: winners.map(p => p.id), summary: `${winners.map(p => p.name).join(' & ')} ${winners.length === 1 ? 'wins' : 'win'} with ${best} points`,
      result: { scores, sales: s.sales, coins: s.coins } };
  },
  invariants: {
    'one settlement per turn': (s, prev) => s.sales.length <= s.lots.length && (!prev || s.sales.length === prev.sales.length + 1),
    'coins conserved per guild': s => s.seats.every(({ id }) => Number.isInteger(s.coins[id]) && s.coins[id] >= 0 &&
      s.coins[id] + total(s.sales.filter(l => l.winner === id).map(l => l.price)) === PURSE),
    'valid settlements': s => s.sales.every((l, i) => l.relic === s.lots[i].relic && l.value === s.lots[i].value &&
      (l.winner === null ? l.price === 0 : l.price > 0 && s.seats.some(p => p.id === l.winner))),
  },
  varyHidden(s, seat) {
    for (const { id } of s.seats) if (id !== seat) s.commissions[id] = relics[(relics.indexOf(s.commissions[id]) + 1) % relics.length];
    for (const lot of s.lots.slice(s.sales.length + 1)) lot.value = lot.value === 5 ? 2 : lot.value + 1;
    return s;
  },
};
