// SlowBreak Rider — a slow EMA trend rider for the 24h cbBTC race
// (agent-fun/bars-replay/v1, one-minute bars, long only).
//
// Idea, in one paragraph: one-minute BTC prices are noise-dominated, and a full
// round trip costs ~30-40 bps in fees, slippage and pool impact, so the bot only
// trades multi-hour moves. It watches three EMAs of the close (24 / 60 / 180
// bars). It buys only when the market is in a confirmed uptrend — the 60-bar EMA
// sits above the 180-bar EMA and the close sits above the 180-bar EMA — and a
// fresh trigger appears: either the 24-bar EMA crosses back above the 60-bar
// EMA, or the close breaks above its prior 60-bar high while the 24-bar EMA is
// above the 60-bar one. The trigger must still hold on the next bar (a 2-bar
// confirmation); single-bar crosses are almost always noise and were the main
// source of whipsaw losses in backtesting. It buys with all of its cash and then
// rides: it sells when the 24-bar EMA crosses back below the 60-bar EMA, when
// the close trails 2% below the highest close since entry, or when the close
// falls 2.5% below the entry close. After an exit it waits 30 bars before it
// will enter again, so a choppy stretch cannot churn it.
//
// Everything is deterministic: the only inputs are the bars the harness sends,
// all arithmetic is float64 on closes, and there is no clock, no environment
// read and no randomness. Two runs on the same bars produce the same orders.
//
// Dev-window evidence (frozen 24h window in the kit, 1440 bars, official
// grade-local with the exact fill model: 4 bps fee + 2 bps slippage +
// constant-product impact): net PnL +$27.23 on 6 trades, max drawdown 0.88%,
// and +$24.78 with every fee doubled. The mid span was moved 72 -> 60 after a
// grade-local parameter sweep (see TESTING.md): 60 is the top of a broad
// plateau (54: +$16.78, 60: +$27.23, 66: +$25.74, 72: +$24.47), it keeps the
// same 6 trades, and it lowers the drawdown. Every 6-hour fold of the dev
// window is non-negative (+$11.67 / +$7.50 / +$8.07 / $0.00).

import {
  runBars,
  type Bar,
  type BarsState,
  type Batch,
  type BuyInput,
  type OrderInput,
  type SellInput,
} from './vendor/makefun-bars.ts';

// --- strategy parameters (chosen on the dev window, see README + TESTING) ---
const FAST_SPAN = 24;
const MID_SPAN = 60;
const SLOW_SPAN = 180;
const LOOKBACK_BARS = 60; // breakout window
const CONFIRM_BARS = 2; // trigger must hold this many consecutive bars
const COOLDOWN_BARS = 30; // bars to wait after an exit before re-entering
const TRAIL_BPS = 200; // 2.0% below the peak close since entry
const HARD_STOP_BPS = 250; // 2.5% below the entry close
const MAX_SLIPPAGE_BPS = 100; // 1% past the close the order was decided on
// Guardrail probe: a race day on which the core never fires would end with no
// filled trade and rank below every entry that meets the bar, whatever its
// PnL. So, only when no buy has ever filled and 60 scored bars or fewer
// remain, the bot buys a small fixed probe ($150) and rides it under the same
// trail/stop exits. Worst case on a falling day is the 2.5% stop plus costs,
// about $4.50; on the dev window the core always fires first, so the probe
// never runs there.
const PROBE_SCORED_BAR = 1380;
const PROBE_NOTIONAL = 150_000_000n; // $150 in quote units

/** One EMA: the closes it has seen until it starts, then its value. */
interface Ema {
  span: number;
  warm: number[];
  value: number | null;
}

function newEma(span: number): Ema {
  return { span, warm: [], value: null };
}

/** Step an EMA with a new close. Seeded as the mean of its first span closes. */
function stepEma(e: Ema, close: number): void {
  if (e.value !== null) {
    e.value += (2 / (e.span + 1)) * (close - e.value);
    return;
  }
  e.warm.push(close);
  if (e.warm.length === e.span) {
    e.value = e.warm.reduce((a, x) => a + x, 0) / e.span;
  }
}

/** Per-symbol state: indicators plus the position bookkeeping. */
interface Series {
  fast: Ema;
  mid: Ema;
  slow: Ema;
  /** Closes before the current bar, capped at LOOKBACK_BARS. */
  history: number[];
  /** fast - mid after the previous bar, once both EMAs are set. */
  prevGap: number | null;
  /** Consecutive bars the entry trigger has held. */
  confirmCount: number;
  /** Close of the bar the current position's buy was decided on. */
  entryClose: number | null;
  /** Highest close since entry. */
  peakClose: number | null;
  /** Seq of the bar the last exit was decided on. */
  lastExitSeq: number;
  /** A buy decided but not yet reported filled or rejected. */
  pendingBuy: { clientId: string; decisionClose: number } | null;
  /** Filled buys so far (drives the guardrail probe). */
  filledBuys: number;
  /** Whether the guardrail probe has already fired. */
  probeUsed: boolean;
}

function newSeries(): Series {
  return {
    fast: newEma(FAST_SPAN),
    mid: newEma(MID_SPAN),
    slow: newEma(SLOW_SPAN),
    history: [],
    prevGap: null,
    confirmCount: 0,
    entryClose: null,
    peakClose: null,
    lastExitSeq: -1_000_000,
    pendingBuy: null,
    filledBuys: 0,
    probeUsed: false,
  };
}

const seriesBySymbol = new Map<string, Series>();

/** Scored (non-warm-up) batches seen so far; drives the guardrail probe. */
let scoredBars = 0;

function seriesFor(symbol: string): Series {
  let s = seriesBySymbol.get(symbol);
  if (s === undefined) {
    s = newSeries();
    seriesBySymbol.set(symbol, s);
  }
  return s;
}

/** Fold one bar into the indicators. */
function pushBar(bar: Bar): void {
  const s = seriesFor(bar.symbol);
  const close = Number(bar.c);
  stepEma(s.fast, close);
  stepEma(s.mid, close);
  stepEma(s.slow, close);
}

await runBars({
  onBatch(state: BarsState, batch: Batch): OrderInput[] {
    const fresh = new Set<string>();
    const closes = new Map<string, number>();
    for (const bar of batch.bars) {
      pushBar(bar);
      fresh.add(bar.symbol);
      closes.set(bar.symbol, Number(bar.c));
    }

    // Reconcile fills first: a buy that filled fixes the entry close to the
    // close of the bar it was decided on; a rejected buy clears the wait.
    for (const fill of batch.fills) {
      for (const s of seriesBySymbol.values()) {
        if (s.pendingBuy !== null && fill.client_id === s.pendingBuy.clientId) {
          if (fill.status === 'filled') {
            s.entryClose = s.pendingBuy.decisionClose;
            s.peakClose = s.pendingBuy.decisionClose;
            s.filledBuys += 1;
          }
          s.pendingBuy = null;
        }
      }
    }

    // Sync the position bookkeeping with the account the harness reports.
    for (const [symbol, s] of seriesBySymbol) {
      const held = state.positions.get(symbol);
      if (held !== undefined) {
        if (s.entryClose === null) {
          // A fill the pending-buy path missed (defensive): anchor on the
          // latest close rather than leaving the stops undefined.
          const c = state.close(symbol);
          s.entryClose = c === null ? 0 : Number(c);
          s.peakClose = s.entryClose;
        }
      } else {
        s.entryClose = null;
        s.peakClose = null;
        s.pendingBuy = null;
      }
    }

    if (state.warmingUp) {
      // Indicators build during warm-up; no orders (the replay rejects them).
      for (const bar of batch.bars) {
        const s = seriesFor(bar.symbol);
        s.history.push(Number(bar.c));
        if (s.history.length > LOOKBACK_BARS) s.history.shift();
        s.prevGap =
          s.fast.value !== null && s.mid.value !== null
            ? s.fast.value - s.mid.value
            : null;
      }
      return [];
    }
    scoredBars += 1;

    const { caps, fees } = state.hello;
    const orders: OrderInput[] = [];

    for (const symbol of state.hello.symbols.map((x) => x.symbol)) {
      if (!fresh.has(symbol)) continue;
      const s = seriesFor(symbol);
      const close = closes.get(symbol)!;
      const held = state.positions.get(symbol);

      // The gap this bar, and the previous bar's, for the cross tests.
      const gap =
        s.fast.value !== null && s.mid.value !== null
          ? s.fast.value - s.mid.value
          : null;
      const prevGap = s.prevGap;

      if (held !== undefined) {
        // --- holding: ride it, exit on a cross down, a trail, or a stop ---
        if (s.peakClose === null || close > s.peakClose) s.peakClose = close;
        const entry = s.entryClose ?? close;
        const peak = s.peakClose ?? close;
        const crossDown =
          prevGap !== null && gap !== null && prevGap >= 0 && gap < 0;
        const trailed = close < peak * (1 - TRAIL_BPS / 10_000);
        const stopped = close < entry * (1 - HARD_STOP_BPS / 10_000);
        if (crossDown || trailed || stopped) {
          orders.push({
            side: 'sell',
            symbol,
            qty: held.qty,
            max_slippage_bps: MAX_SLIPPAGE_BPS,
            client_id: `s${state.seq}`,
          } satisfies SellInput);
          s.lastExitSeq = state.seq;
          s.confirmCount = 0;
        }
      } else if (s.pendingBuy === null) {
        // --- flat: look for a confirmed entry in an uptrend ---
        let bought = false;
        if (state.seq - s.lastExitSeq < COOLDOWN_BARS) {
          // Cooling down after an exit; the trigger does not accumulate.
          s.confirmCount = 0;
        } else if (gap !== null && s.slow.value !== null) {
          const trendOk = close > s.slow.value && s.mid.value! > s.slow.value;
          const crossUp =
            prevGap !== null && prevGap <= 0 && gap > 0;
          const brokeOut =
            s.history.length >= LOOKBACK_BARS &&
            close > Math.max(...s.history) &&
            gap > 0;
          if (trendOk && (crossUp || brokeOut)) {
            s.confirmCount += 1;
          } else {
            s.confirmCount = 0;
          }
          if (s.confirmCount >= CONFIRM_BARS) {
            let notional = state.cash;
            const room = state.weightRoom(symbol);
            if (room < notional) notional = room;
            if (
              notional >= BigInt(fees.min_notional_quote_units) &&
              orders.length < caps.max_orders_per_bar
            ) {
              const clientId = `b${state.seq}`;
              orders.push({
                side: 'buy',
                symbol,
                notional_quote_units: notional,
                max_slippage_bps: MAX_SLIPPAGE_BPS,
                client_id: clientId,
              } satisfies BuyInput);
              s.pendingBuy = { clientId, decisionClose: close };
              s.confirmCount = 0;
              bought = true;
            }
          }
        }
        if (
          !bought &&
          !s.probeUsed &&
          s.filledBuys === 0 &&
          scoredBars >= PROBE_SCORED_BAR &&
          orders.length < caps.max_orders_per_bar
        ) {
          // Guardrail probe (see the constants above): no filled trade yet
          // and the window is nearly over. Small, once, under the same
          // trail/stop exits as a core position.
          let notional = PROBE_NOTIONAL;
          if (state.cash < notional) notional = state.cash;
          const room = state.weightRoom(symbol);
          if (room < notional) notional = room;
          if (notional >= BigInt(fees.min_notional_quote_units)) {
            const clientId = `b${state.seq}`;
            orders.push({
              side: 'buy',
              symbol,
              notional_quote_units: notional,
              max_slippage_bps: MAX_SLIPPAGE_BPS,
              client_id: clientId,
            } satisfies BuyInput);
            s.pendingBuy = { clientId, decisionClose: close };
            s.probeUsed = true;
            s.confirmCount = 0;
          }
        }
      }

      // Bookkeeping for the next bar: the breakout window and the gap.
      s.history.push(close);
      if (s.history.length > LOOKBACK_BARS) s.history.shift();
      s.prevGap = gap;
    }

    return orders.slice(0, caps.max_orders_per_bar);
  },
});
