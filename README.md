# SlowBreak Rider — BTC trend rider on 1-minute bars

[![make.fun](https://make.fun/badge/btc-race-24h-20261201-1800.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800)
[![rank](https://make.fun/badge/btc-race-24h-20261201-1800/zelucian/btc-race-24h-20261201-1800/rank.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800)
[![reward](https://make.fun/badge/btc-race-24h-20261201-1800/zelucian/btc-race-24h-20261201-1800/reward.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800)

**A slow EMA trend rider with a bounded guardrail probe — dev +$27.23, 6 trades, max drawdown 0.88%.**

A single-asset (CBBTC vs USDC) long-only bot for the 24-hour race. It reads one
closed 1-minute bar at a time, every order filling at the next bar's open, and
it is built around the race's two binding constraints: the dev gate (net PnL >
$0 on the frozen 24h window) and the race guardrails (≥ 1 trade, max drawdown
≤ 25%).

## Strategy

One-minute BTC prices are noise-dominated while a full-size round trip costs
~26–40 bps in fees, slippage and pool impact. So the bot only trades
multi-hour moves, and it waits for proof instead of chasing the first cross.

- **Trend filter — EMA 24 / 60 / 180 of the close.** A buy needs the market in
  a confirmed uptrend: the 60-bar EMA above the 180-bar EMA and the close
  above the 180-bar EMA.
- **Trigger — cross or breakout.** Either the 24-bar EMA crosses back above
  the 60-bar EMA, or the close breaks above its prior 60-bar high while the
  24-bar EMA is above the 60-bar one.
- **Confirmation — 2 bars.** The trigger must still hold on the next bar
  before the bot buys. On the official grader, 1-bar confirmation earns
  +$19.05 on 8 trades and 3-bar only +$4.38: one is noise, three arrives too
  late, two is the middle that works.
- **Size — all cash.** One position at a time, 100% of cash per entry
  (capped by the weight limit), because the edge is in a handful of rides and
  splitting them only pays the round-trip cost more often.
- **Exits — cross down, trail, or stop.** It sells when the 24-bar EMA
  crosses back below the 60-bar EMA, when the close trails 2% below the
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
  always produce the same orders, and grade-local's two executions of this
  entry matched.

## Results (frozen 24h dev window, 1440 bars, official grade-local)

Every number below is the output of the kit's own grader
(`node cli/makefun.mjs grade-local --driver process`), run on this commit —
see TESTING.md for the full round-by-round log.

| Metric | Value |
|---|---|
| Net PnL | **+$27.232482** |
| Trades | 6 (win rate 1.000) |
| Max drawdown | 0.88% |
| Fees | $2.43 |
| Net PnL at 2x fees | +$24.78 |
| Exposure | 48.33% |
| Sharpe (per-bar marks) | 0.0392 |
| Rejected orders | 0 |
| Guardrails | met (trades ok, drawdown ok) |
| Dev gate | passed (net PnL > $0) |

PnL per 6h fold: +$11.67 / +$7.50 / +$8.07 / $0.00 — every fold
non-negative.

## How the parameters were chosen

The mid EMA span was moved 72 → 60 after a grade-local sweep, and the
neighbourhood was mapped before settling:

- Mid span: 54 → +$16.78 (8 trades, whipsaw), **60 → +$27.23**, 66 →
  +$25.74, 72 → +$24.47. Sixty is the top of a plateau, not a spike, and it
  cuts max drawdown from 1.09% to 0.88% on the same 6 trades.
- Fast/slow neighbours of the shipped point: 20/60/180 +$16.09, 28/60/180
  +$25.30, 24/60/150 +$25.28, 24/60/210 +$26.34 — the only cliffs are the
  "too fast" settings.
- Trail (150/250 bps), hard stop (200 bps) and cooldown (15 bars) variants
  all reproduce +$27.23 exactly: on this window the exits are cross-driven,
  so those parameters were left at their original values rather than tuned
  to noise. Breakout lookback 90 (+$24.47) is worse than 60.

The honest picture: the edge is a handful of multi-hour rides on trending
days. On the race window the outcome depends on whether the day offers one —
a trending day should ride it, a choppy day should lose at most a few
dollars of whipsaw, and a flat or falling day is covered by the guardrail
probe, which guarantees a trade at bounded cost.

## Run it

```sh
node main.ts
```

The bot speaks `agent-fun/bars-replay/v1` on stdin/stdout (NDJSON).
`vendor/makefun-bars.ts` is a byte-identical copy of the kit SDK. No network,
no files outside the repo, stdlib only.

[View the bounty on make.fun](https://make.fun/bounty/btc-race-24h-20261201-1800)

*Built with Muse. [?ref=182mp9cr](https://make.fun/bounty/btc-race-24h-20261201-1800?ref=182mp9cr)*
