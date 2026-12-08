// Fresh Snipe Flip — a paper-trading bot for the pump.fun 6h replay (agent-fun/replay/v2).
//
// Idea: most pump.fun coins live or die in their first minutes. This bot buys young curves
// (30-900 slots after creation) only when the tape shows genuine early demand — several distinct
// buyers, positive net SOL inflow, price already up from creation — then flips fast: take profit
// at +35%, stop loss at -15%, a trailing stop once up 20%, and a hard time limit. No shorts, no
// leverage, paper money only. One small add is allowed into strength, up to a fixed stake.
//
// Guardrail pacing: the run must end with round trips of at least 0.01 SOL on at least 20 coins.
// When the bot's own fills or coins lag the pace (scaled by block time elapsed), it opens tiny
// 0.01 SOL probe round trips on liquid curves until it is back on pace.
//
// Deterministic by construction: no clock, no environment, no randomness; iteration only over
// insertion-ordered maps fed by the batch stream. All amounts are handled in SOL as numbers for
// decisions and converted to lamports only when an order is built.

import type { Batch, Bot, BotState, OrderInput, Pubkey } from './vendor/makefun-bot.ts';

export interface Params {
  /** Entry age window in slots since the CreateEvent. */
  minAge: number;
  maxAge: number;
  /** Distinct buying wallets since creation. */
  minBuyers: number;
  /** Buy trades since creation. */
  minBuys: number;
  /** Net SOL (buys minus sells) since creation. */
  minNetSol: number;
  /** Price now over the creation price, minus 1. */
  minRise: number;
  /** Price now at least this share of the highest price since creation. */
  nearHigh: number;
  /** Real SOL reserve bounds at entry. */
  minRealSol: number;
  maxRealSol: number;
  /** First buy of a position (SOL). */
  firstBuySol: number;
  /** One add-on buy (SOL) into strength. */
  addBuySol: number;
  /** Most SOL at cost in one position. */
  stakeSol: number;
  /** Smallest buy worth sending. */
  minBuySol: number;
  /** Slippage on buys (bps); sells always go out wide open. */
  buySlipBps: number;
  /** Take profit: sell when value reaches cost * (1 + takeProfit). Kept above trimAt so the
      moonbag trim at +50% fires first and the remainder can ride. */
  takeProfit: number;
  /** Stop loss: sell when value falls to cost * (1 - stopLoss). */
  stopLoss: number;
  /** Trailing stop arms once value reaches cost * (1 + trailArm). */
  trailArm: number;
  /** Then sell when value falls this far below its peak. */
  trailDrop: number;
  /** Fade exit: sell when net SOL over fadeWindow slots is below -fadeSol. */
  fadeWindow: number;
  fadeSol: number;
  /** Exit on any single recorded sell of at least this many SOL. */
  bigSellSol: number;
  /** Exit after this many slots held. */
  maxHold: number;
  /** Slots to wait after an exit before the same curve may be bought again. */
  cooldown: number;
  /** Most entries per curve over the run. */
  maxEntries: number;
  /** Add only once the price is this far above the last buy's decision price. */
  addStep: number;
  /** Add only while the position's close value is at least cost * (1 + addIfUp). */
  addIfUp: number;
  /** Add only while net SOL over the entry window is at least this. */
  addNetSol: number;
  /** Most snipe positions open at once (the rest of caps.max_open_positions is for probes). */
  maxMain: number;
  /** Use the dip entry (buy the retracement after the first spike) instead of the spike entry. */
  useDip: boolean;
  /** Dip entry: price now at most this share of the high since creation. */
  dipBelowHigh: number;
  /** Dip entry: price now at least this share of the high since creation (not dead). */
  dipAboveHigh: number;
  /** Dip entry: distinct buying wallets since creation. */
  dipMinBuyers: number;
  /** Dip entry: net SOL over the dip lookback window. */
  dipLookback: number;
  dipMinNetSol: number;
  /** Dip entry: price now over the price dipLookback slots ago, minus 1 (turning back up). */
  dipMinTurn: number;
  /** Largest single wallet's share of the buy SOL (both entries): skip bundler-dominated coins. */
  maxBuyerShare: number;
  /** Guardrail pacing targets (fills / coins over paceSecs of block time). This competition's
      bar is 20 coins with a 0.01 SOL round trip each — no fill-count bar — so the pacer chases
      coins, not fills. */
  targetCoins: number;
  targetFills: number;
  paceSecs: number;
  probeSol: number;
  maxProbes: number;
  /** Most SOL at cost across all positions at once. */
  maxExposureSol: number;
  /** Moonbag trim: once a position's value reaches cost * (1 + trimAt), sell trimShare of it and
      let the rest ride (no take-profit, longer time limit) in case the curve completes. */
  trimAt: number;
  trimShare: number;
  /** Time limit (slots) for a trimmed remainder. */
  trimMaxHold: number;
}

export const DEFAULT_PARAMS: Params = {
  minAge: 30,
  maxAge: 900,
  minBuyers: 4,
  minBuys: 5,
  minNetSol: 0.4,
  minRise: 0.12,
  nearHigh: 0.9,
  minRealSol: 1,
  maxRealSol: 50,
  firstBuySol: 0.1,
  addBuySol: 0.1,
  stakeSol: 0.2,
  minBuySol: 0.01,
  buySlipBps: 1500,
  takeProfit: 1.0,
  stopLoss: 0.15,
  trailArm: 0.2,
  trailDrop: 0.2,
  fadeWindow: 20,
  fadeSol: 0.3,
  bigSellSol: 0.4,
  maxHold: 1200,
  cooldown: 200,
  maxEntries: 2,
  addStep: 0.08,
  addIfUp: 0.1,
  addNetSol: 0,
  maxMain: 5,
  useDip: true,
  dipBelowHigh: 0.5,
  dipAboveHigh: 0.4,
  dipMinBuyers: 15,
  dipLookback: 100,
  dipMinNetSol: 2.0,
  dipMinTurn: 0.02,
  maxBuyerShare: 0.5,
  targetCoins: 30,
  targetFills: 50,
  paceSecs: 14_400,
  probeSol: 0.01,
  maxProbes: 1,
  maxExposureSol: 6,
  trimAt: 0.5,
  trimShare: 0.5,
  trimMaxHold: 3600,
};

const LAMPORTS = 1e9;
const CURVE_FEE = 0.0125;

interface Trade {
  slot: number;
  buy: boolean;
  sol: number;
  user: string;
  price: number;
}

interface Tape {
  created: number | null;
  firstPrice: number;
  high: number;
  trades: Trade[];
  entries: number;
  lastExit: number;
}

interface Held {
  opened: number;
  peakValue: number;
  invested: number;
  exiting: boolean;
  filled: boolean;
  lastAddPrice: number;
  lastValue: number;
  added: boolean;
  trimmed: boolean;
}

export function createStrategy(p: Params = DEFAULT_PARAMS): Bot {
  const tapes = new Map<Pubkey, Tape>();
  const held = new Map<Pubkey, Held>();
  /** Probe round trips in flight, by mint. */
  const probes = new Map<Pubkey, boolean>();
  /** The bot's own filled orders and the coins they were on (harness closes excluded). */
  let myFills = 0;
  const myCoins = new Set<Pubkey>();
  let firstTime: number | null = null;
  let lastTime: number | null = null;

  const tapeOf = (mint: Pubkey): Tape => {
    let t = tapes.get(mint);
    if (t === undefined) {
      t = { created: null, firstPrice: 0, high: 0, trades: [], entries: 0, lastExit: -1e12 };
      tapes.set(mint, t);
    }
    return t;
  };

  /** Net recorded SOL (buys minus sells) over the last `w` slots. */
  const flow = (t: Tape, now: number, w: number): number => {
    let net = 0;
    for (let i = t.trades.length - 1; i >= 0; i--) {
      const tr = t.trades[i]!;
      if (tr.slot <= now - w) break;
      net += tr.buy ? tr.sol : -tr.sol;
    }
    return net;
  };

  /** Entry signal on a curve's tape at slot `now`. */
  const entrySignal = (t: Tape, now: number, rqSol: number): boolean => {
    if (rqSol < p.minRealSol || rqSol > p.maxRealSol) return false;
    if (t.created === null) return false;
    const age = now - t.created;
    if (age < p.minAge || age > p.maxAge) return false;
    if (t.firstPrice <= 0) return false;
    let buySol = 0;
    let sellSol = 0;
    let buys = 0;
    let last = 0;
    const byUser = new Map<string, number>();
    for (const tr of t.trades) {
      if (tr.buy) {
        buySol += tr.sol;
        buys++;
        byUser.set(tr.user, (byUser.get(tr.user) ?? 0) + tr.sol);
      } else {
        sellSol += tr.sol;
      }
      last = tr.price;
    }
    if (buys < p.minBuys || byUser.size < p.minBuyers) return false;
    if (buySol - sellSol < p.minNetSol) return false;
    const rise = last / t.firstPrice - 1;
    if (rise < p.minRise) return false;
    if (last < t.high * p.nearHigh) return false;
    let top = 0;
    for (const v of byUser.values()) if (v > top) top = v;
    if (top > p.maxBuyerShare * buySol) return false;
    return true;
  };

  /** Dip entry: buy the retracement after the first spike, once buyers return. */
  const dipSignal = (t: Tape, now: number, rqSol: number): boolean => {
    if (rqSol < p.minRealSol || rqSol > p.maxRealSol) return false;
    if (t.created === null) return false;
    const age = now - t.created;
    if (age < p.minAge || age > 1800) return false;
    if (t.firstPrice <= 0 || t.high <= 0) return false;
    let last = 0;
    let buySol = 0;
    let buys = 0;
    const byUser = new Map<string, number>();
    let pastPrice = -1;
    for (const tr of t.trades) {
      if (tr.slot <= now - p.dipLookback && pastPrice < 0) pastPrice = tr.price;
      if (tr.buy) {
        buySol += tr.sol;
        buys++;
        byUser.set(tr.user, (byUser.get(tr.user) ?? 0) + tr.sol);
      }
      last = tr.price;
    }
    if (buys < p.minBuys || byUser.size < p.dipMinBuyers) return false;
    if (last > t.high * p.dipBelowHigh) return false;
    if (last < t.high * p.dipAboveHigh) return false;
    if (flow(t, now, p.dipLookback) < p.dipMinNetSol) return false;
    if (pastPrice > 0 && last < pastPrice * (1 + p.dipMinTurn)) return false;
    let top = 0;
    for (const v of byUser.values()) if (v > top) top = v;
    if (top > p.maxBuyerShare * buySol) return false;
    return true;
  };

  return {
    onBatch(state: BotState, batch: Batch): OrderInput[] {
      const now = batch.slot;
      const bigSell = new Set<Pubkey>();
      const traded = new Set<Pubkey>();
      for (const f of batch.fills) {
        if (f.status === 'filled' && !f.client_id.startsWith('_')) {
          myFills++;
          myCoins.add(f.mint);
        }
      }
      for (const e of batch.events) {
        if (e.block_time !== null) {
          if (firstTime === null) firstTime = e.block_time;
          if (lastTime === null || e.block_time > lastTime) lastTime = e.block_time;
        }
        if (e.event === 'CreateEvent') {
          tapeOf(e.mint).created = e.slot;
        } else if (e.event === 'TradeEvent') {
          const t = tapeOf(e.mint);
          const sol = Number(e.sol_amount) / LAMPORTS;
          const price = Number(e.virtual_quote_reserves) / Number(e.virtual_token_reserves);
          if (t.firstPrice <= 0) t.firstPrice = price;
          if (price > t.high) t.high = price;
          t.trades.push({ slot: e.slot, buy: e.is_buy, sol, user: e.user, price });
          traded.add(e.mint);
          if (!e.is_buy && sol >= p.bigSellSol) bigSell.add(e.mint);
        }
      }
      // Prune old trades: keep only what the widest window needs.
      const keep = Math.max(p.maxAge, p.fadeWindow, 1800) + 5;
      for (const mint of traded) {
        const t = tapes.get(mint)!;
        let cut = 0;
        while (cut < t.trades.length && t.trades[cut]!.slot <= now - keep) cut++;
        if (cut > 0) t.trades.splice(0, cut);
      }
      const marks = new Map(batch.marks.map((m) => [m.mint, m] as const));
      const pendingByMint = new Map<Pubkey, number>();
      for (const po of state.pending.values()) pendingByMint.set(po.order.mint, (pendingByMint.get(po.order.mint) ?? 0) + 1);

      const orders: OrderInput[] = [];
      const cap = state.hello.caps.max_orders_per_batch;
      const tx = Number(state.txFeeLamports()) / LAMPORTS;

      // Exits first: sell the whole position on the first trigger that fires.
      for (const [mint, h] of held) {
        const pos = state.positions.get(mint);
        const curve = state.curves.get(mint);
        if (pos === undefined) {
          if (!pendingByMint.has(mint)) {
            held.delete(mint);
            const t = tapeOf(mint);
            if (h.filled) t.lastExit = now;
            else t.entries--;
          }
          continue;
        }
        h.filled = true;
        if (curve === undefined || curve.complete) continue;
        const mk = marks.get(mint);
        const vq = mk ? Number(mk.virtual_quote_reserves) : Number(curve.virtual_quote_reserves);
        const vt = mk ? Number(mk.virtual_token_reserves) : Number(curve.virtual_token_reserves);
        const tokens = Number(pos.token_amount);
        const value = ((tokens * vq) / (vt + tokens) / LAMPORTS) * (1 - CURVE_FEE) - tx;
        const cost = Number(pos.cost_lamports) / LAMPORTS;
        if (value > h.peakValue) h.peakValue = value;
        h.lastValue = value;
        // Moonbag trim: bank half at +trimAt and let the rest ride for a completion.
        if (!h.trimmed && !h.exiting && value >= cost * (1 + p.trimAt) && !pendingByMint.has(mint) && orders.length < cap) {
          const sellTokens = BigInt(Math.floor(tokens * p.trimShare));
          if (sellTokens > 0n) {
            orders.push({ side: 'sell', mint, token_amount: sellTokens, max_slippage_bps: 10_000 });
            h.trimmed = true;
            h.invested *= 1 - p.trimShare;
            h.peakValue = value * (1 - p.trimShare);
            continue;
          }
        }
        let exit = h.exiting;
        const t = tapeOf(mint);
        const holdLimit = h.trimmed ? p.trimMaxHold : p.maxHold;
        if (!exit && !h.trimmed && value >= cost * (1 + p.takeProfit)) exit = true;
        if (!exit && value <= cost * (1 - p.stopLoss)) exit = true;
        if (!exit && h.peakValue >= cost * (1 + p.trailArm) && value <= h.peakValue * (1 - p.trailDrop)) exit = true;
        if (!exit && flow(t, now, p.fadeWindow) <= -p.fadeSol) exit = true;
        if (!exit && bigSell.has(mint)) exit = true;
        if (!exit && now - h.opened > holdLimit) exit = true;
        if (!exit) continue;
        h.exiting = true;
        if (pendingByMint.has(mint)) {
          let sellPending = false;
          for (const po of state.pending.values()) if (po.order.mint === mint && po.order.side === 'sell') sellPending = true;
          if (sellPending) continue;
        }
        if (orders.length >= cap) break;
        orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: 10_000 });
      }

      // Probe round trips: sell the whole probe as soon as its buy has landed.
      for (const [mint, selling] of probes) {
        const pos = state.positions.get(mint);
        const curve = state.curves.get(mint);
        if (pos === undefined) {
          if (!pendingByMint.has(mint)) probes.delete(mint);
          continue;
        }
        if (curve === undefined || curve.complete || pendingByMint.has(mint)) continue;
        if (orders.length >= cap) break;
        orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: 10_000 });
        if (!selling) probes.set(mint, true);
      }

      // Then entries and the single add into strength.
      let free = Number(state.freeCashLamports()) / LAMPORTS;
      let slotsLeft = state.hello.caps.max_open_positions - state.committedPositionCount();
      let mainLeft = p.maxMain - held.size;
      let exposure = 0;
      for (const [mint, h] of held) exposure += Math.max(h.invested, Number(state.positions.get(mint)?.cost_lamports ?? 0n) / LAMPORTS);
      for (const mint of traded) {
        if (orders.length >= cap) break;
        const curve = state.curves.get(mint);
        if (curve === undefined || curve.complete) continue;
        if (pendingByMint.has(mint) || probes.has(mint)) continue;
        const t = tapes.get(mint)!;
        const h = held.get(mint);
        const price = Number(curve.virtual_quote_reserves) / Number(curve.virtual_token_reserves);
        const rqSol = Number(curve.real_quote_reserves) / LAMPORTS;
        let want: number;
        if (h === undefined) {
          if (slotsLeft <= 0 || mainLeft <= 0) continue;
          if (t.entries >= p.maxEntries || now - t.lastExit < p.cooldown) continue;
          if (p.useDip ? !dipSignal(t, now, rqSol) : !entrySignal(t, now, rqSol)) continue;
          want = Math.min(p.firstBuySol, p.stakeSol);
        } else {
          if (h.exiting || !h.filled || h.added || h.invested >= p.stakeSol - p.minBuySol) continue;
          const pos = state.positions.get(mint);
          if (pos === undefined) continue;
          if (price < h.lastAddPrice * (1 + p.addStep)) continue;
          if (h.lastValue < Number(pos.cost_lamports) / LAMPORTS * (1 + p.addIfUp)) continue;
          if (flow(t, now, p.maxAge) < p.addNetSol) continue;
          if (rqSol > p.maxRealSol) continue;
          want = Math.min(p.addBuySol, p.stakeSol - h.invested);
        }
        const capSol = Math.floor(Number(state.maxBuyLamports(mint))) / LAMPORTS;
        let amount = Math.min(capSol, want, p.maxExposureSol - exposure);
        if (amount > free - tx) amount = free - tx;
        if (amount < p.minBuySol) continue;
        const lamports = BigInt(Math.floor(amount * LAMPORTS));
        orders.push({ side: 'buy', mint, quote_lamports: lamports, max_slippage_bps: p.buySlipBps });
        free -= amount + tx;
        exposure += amount;
        if (h === undefined) {
          held.set(mint, { opened: now, peakValue: 0, invested: amount, exiting: false, filled: false, lastAddPrice: price, lastValue: 0, added: false, trimmed: false });
          t.entries++;
          slotsLeft--;
          mainLeft--;
        } else {
          h.invested += amount;
          h.lastAddPrice = price;
          h.added = true;
        }
      }

      // Guardrail pacing: open a probe when the bot's fills or coins lag the pace.
      if (probes.size < p.maxProbes && slotsLeft > 0 && firstTime !== null && lastTime !== null) {
        const pace = Math.min(1, (lastTime - firstTime) / p.paceSecs);
        const needCoins = myCoins.size < Math.ceil(p.targetCoins * pace);
        const needFills = myFills < Math.ceil(p.targetFills * pace);
        if (needCoins || needFills) {
          const minRq = (p.probeSol * 10_000) / state.hello.caps.max_order_bps_of_real_reserve;
          for (const mint of traded) {
            if (orders.length >= cap || probes.size >= p.maxProbes) break;
            if (held.has(mint) || probes.has(mint) || pendingByMint.has(mint) || state.positions.has(mint)) continue;
            if (needCoins && !needFills && myCoins.has(mint)) continue;
            const curve = state.curves.get(mint);
            if (curve === undefined || curve.complete) continue;
            if (Number(curve.real_quote_reserves) / LAMPORTS < minRq * 1.5) continue;
            if (free < p.probeSol + 2 * tx) break;
            orders.push({ side: 'buy', mint, quote_lamports: BigInt(Math.floor(p.probeSol * LAMPORTS)), max_slippage_bps: p.buySlipBps });
            probes.set(mint, false);
            free -= p.probeSol + tx;
          }
        }
      }
      return orders;
    },
  };
}
