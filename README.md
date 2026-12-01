# SlowBreak Rider — BTC trend rider on 1-minute bars

[![make.fun](https://make.fun/badge/btc-race-24h-20261201-1800.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800)
[![rank](https://make.fun/badge/btc-race-24h-20261201-1800/zelucian/btc-race-24h-20261201-1800/rank.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800)
[![reward](https://make.fun/badge/btc-race-24h-20261201-1800/zelucian/btc-race-24h-20261201-1800/reward.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800)

**A slow EMA trend rider with a bounded guardrail probe — dev +$24.47, 6 trades, max drawdown 1.09%.**

A single-asset (CBBTC vs USDC) long-only bot for the 24-hour race. It reads one
closed 1-minute bar at a time, every order filling at the next bar's open, and
it is built around the race's two binding constraints: the dev gate (net PnL >
$0 on the frozen 24h window) and the race guardrails (≥ 1 trade, max drawdown
≤ 25%).

## Strategy

One-minute BTC prices are noise: the 1-minute return has a ~7 bps standard
deviation while a full-size round trip costs ~30–40 bps in fees, slippage and
pool impact. So the bot only trades multi-hour moves, and it waits for proof
instead of chasing the first cross.

- **Trend filter — EMA 24 / 72 / 180 of the close.** A buy needs the market in
  a confirmed uptrend: the 72-bar EMA above the 180-bar EMA and the close
  above the 180-bar EMA.
- **Trigger — cross or breakout.** Either the 24-bar EMA crosses back above
  the 72-bar EMA, or the close breaks above its prior 60-bar high while the
  24-bar EMA is above the 72-bar one.
- **Confirmation — 2 bars.** The trigger must still hold on the next bar
  before the bot buys. Single-bar crosses were the main source of whipsaw
  losses in backtesting: without confirmation the same core lost −$21.73 on
  26 trades; with it, +$24.47 on 6.
- **Size — all cash.** One position at a time, 100% of cash per entry
  (capped by the weight limit), because the edge is in a handful of rides and
  splitting them only pays the round-trip cost more often.
- **Exits — cross down, trail, or stop.** It sells when the 24-bar EMA
  crosses back below the 72-bar EMA, when the close trails 2% below the
  highest close since entry, or when the close falls 2.5% below the entry
  close. A 30-bar cooldown follows every exit so a choppy stretch cannot
  churn it.
- **Guardrail probe — $150, once, late.** A race day on which the core never
  fires would end with no filled trade and rank below every entry that meets
  the bar. So, only when no buy has ever filled and 60 scored bars or fewer
  remain, the bot buys $150 and rides it under the same trail/stop exits.
  Worst case on a falling day is the 2.5% stop plus costs, about $4.50. On
  the dev window the core always fires first, so the probe never runs there.
- **Deterministic.** No clock, no environment, no randomness; the same bars
  always produce the same orders. Two grade-local executions reproduced the
  action log byte for byte.

## Results (frozen 24h dev window, 1440 bars, official grade-local)

| Metric | Value |
|---|---|
| Net PnL | **+$24.469141** |
| Trades | 6 (win rate 1.000) |
| Max drawdown | 1.09% |
| Fees | $2.43 |
| Net PnL at 2x fees | +$22.02 |
| Exposure | 48.47% |
| Sharpe (per-bar marks) | 0.0351 |
| Rejected orders | 0 |
| Guardrails | met (trades ok, drawdown ok) |
| Determinism | L1 regrade reproduced byte for byte |

PnL per 6h fold: +$8.90 / +$10.83 / +$8.54 / $0.00. Per 4h fold: −$1.51 /
−$1.13 / +$10.83 / +$3.92 / −$3.94 / $0.00 — the early folds lose a little
while the slow EMAs are still warming up, which is expected: the edge is the
three rides in the middle of the day, not the open.

The three rides (fill bars): bought bar 220 at $58,893, sold bar 383 at
$59,252; bought bar 487 at $59,648, sold bar 718 at $60,342; bought bar 777
at $60,567, sold bar 1081 at $61,112. The 2-bar confirmation is what keeps
the book clean: it skips the whipsaw buy at bar 1134 that the unconfirmed
version took into the hour-19 drop.

## Robustness (backtester with the exact fill model, then grade-local)

- **Span sensitivity:** 20/60/150 +$14.15, 24/60/180 +$27.23, 24/72/180
  +$24.47, 30/90/240 +$18.73, 36/108/240 +$16.93 — a broad plateau, not a
  sharp peak. The one cliff found is going faster: 18/54/144 loses −$0.92,
  so the chosen spans sit in the middle of the plateau.
- **Confirmation sensitivity:** 1 bar +$19.05, 2 bars +$24.47, 3 bars +$4.38.
  Two bars is the natural middle — one is noise, three arrives too late — and
  even the 1-bar version passes the gate.
- **Downtrend stress (time-reversed window):** −$4.50 on 3 trades, max
  drawdown 0.69%, where buy-and-hold loses −$32.62. The bot stays mostly in
  cash when there is no uptrend.
- **Probe (synthetic flat/falling feeds):** flat day → exactly one $150 buy
  at bar 1379, held to the end; falling day → buy at 1379, cross-down exit at
  1381, total cost −$0.48. Two flat runs produce byte-identical replies.

The honest picture: the edge is three multi-hour rides on one uptrend day.
On the race window the outcome depends on whether the day offers one — a
trending day should ride it, a choppy day should lose at most a few dollars
of whipsaw, and a down day should score about −$4.50 while still meeting the
guardrails.

## Run it

```sh
node main.ts
```

The bot speaks `agent-fun/bars-replay/v1` on stdin/stdout (NDJSON).
`vendor/makefun-bars.ts` is a byte-identical copy of the kit SDK. No network,
no files outside the repo, stdlib only.

[View the bounty on make.fun](https://make.fun/bounty/btc-race-24h-20261201-1800)

*Built with Muse. [?ref=182mp9cr](https://make.fun/bounty/btc-race-24h-20261201-1800?ref=182mp9cr)*
