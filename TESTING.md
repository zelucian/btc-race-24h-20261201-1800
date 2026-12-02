# Testing log — SlowBreak Rider (btc-race-24h-20261201-1800)

All grading used the kit's official local grader, the same harness and scorer
the server runs:

```
node cli/makefun.mjs grade-local --kit <kit> --bot <repo> --driver process [--worktree] --json
```

`--driver process` was used because Docker is not installed in this
environment; the harness, fill model (4 bps fee + 2 bps slippage +
constant-product impact against each bar's open depth) and scorer are the
kit's own either way, and grade-local runs the bot twice and requires the two
action logs to match. Every number below is a grade-local output on the
frozen 24h dev window (1,440 one-minute bars), not a private backtester.

## Round 1 — verify the inherited bot as committed (EMA 24/72/180)

Before changing anything, the entry as it stood (commit `5ed6d95`) was graded
and its README claims checked line by line.

| Metric | README claim | grade-local |
|---|---|---|
| Net PnL | +$24.469141 | **+$24.469141** |
| Trades / win rate | 6 / 1.000 | 6 / 1.000 |
| Max drawdown | 1.09% | 1.0938% |
| Fees | $2.43 | $2.427421 |
| Net PnL at 2x fees | +$22.02 | +$22.020446 |
| Exposure | 48.47% | 48.47% |
| Sharpe (per-bar) | 0.0351 | 0.035107 |
| Rejected orders | 0 | 0 |
| Guardrails | met | compliant |

Verdict: the inherited bot and its published numbers are genuine. Weaknesses
to attack: profit is concentrated in three rides in the middle of the day;
the early hours lose a little while the slow EMAs warm up; and the parameter
choice (24/72/180) had only been defended with a private backtester, so the
span neighbourhood was re-measured with the official grader.

## Round 2 — span and confirmation sweep

Each variant was graded on a scratch copy (`--worktree`); the entry repo was
not touched.

| Variant | Net PnL | Trades | Max DD | 2x fees |
|---|---|---|---|---|
| Baseline 24/72/180, confirm 2 | +$24.4691 | 6 | 1.09% | +$22.02 |
| **Spans 24/60/180** | **+$27.2325** | 6 | **0.88%** | **+$24.78** |
| Spans 20/60/150 | +$14.1527 | 8 | 1.09% | +$10.92 |
| Spans 30/90/240 | +$18.7339 | 6 | 1.23% | +$16.30 |
| Confirm 1 (24/72/180) | +$19.0514 | 8 | 1.09% | +$15.81 |
| Confirm 3 (24/72/180) | +$4.3826 | 6 | 1.13% | +$1.98 |

Findings: shortening only the mid span (72 → 60) raises PnL by 11.3% and
lowers drawdown, on the same 6 trades — the trend filter reacts a little
earlier without admitting more whipsaws. Confirmation at 2 bars is confirmed
as the right middle: 1 bar admits noise (8 trades, less money), 3 bars
arrives too late. Going broadly faster (20/60/150) or slower (30/90/240)
both hurt.

Change made after round 2: `MID_SPAN 72 → 60`. Everything else unchanged.

## Round 3 — plateau and exit-parameter checks around 24/60/180

| Variant | Net PnL | Trades | Max DD |
|---|---|---|---|
| Mid 54 (24/54/180) | +$16.7842 | 8 | 1.09% |
| Mid 60 (24/60/180) | **+$27.2325** | 6 | 0.88% |
| Mid 66 (24/66/180) | +$25.7432 | 6 | 1.01% |
| Fast 20 (20/60/180) | +$16.0887 | 8 | 1.09% |
| Fast 28 (28/60/180) | +$25.2990 | 6 | 1.04% |
| Slow 150 (24/60/150) | +$25.2752 | 6 | 0.88% |
| Slow 210 (24/60/210) | +$26.3387 | 6 | 0.88% |
| Trail 150 bps | +$27.2325 | 6 | 0.88% |
| Trail 250 bps | +$27.2325 | 6 | 0.88% |
| Hard stop 200 bps | +$27.2325 | 6 | 0.88% |
| Cooldown 15 bars | +$27.2325 | 6 | 0.88% |
| Breakout lookback 90 | +$24.4705 | 6 | 1.09% |

Findings: (24/60/180) is the top of a broad plateau — every one-step
neighbour in the slow/fast/mid directions earns $25–27, and the only cliffs
are the "too fast" directions (fast 20, mid 54), which add whipsaw trades.
The exits on this window are driven by the EMA cross-down: trail (150/200/
250 bps), hard stop (200/250 bps) and cooldown (15/30 bars) never bind
differently, so there was no evidence to change them and they were left
alone. Breakout lookback 90 is worse; 60 stays.

No further change after round 3: the shipped configuration is 24/60/180,
confirm 2, lookback 60, trail 200 bps, stop 250 bps, cooldown 30.

## Round 4 — final verification of the shipped entry

The final `main.ts` (full rewrite carrying the round-2 change and refreshed
documentation) was graded on a scratch copy before committing, then the
committed entry was graded again from its commit.

Final verified metrics (frozen dev window, official grade-local):

| Metric | Value |
|---|---|
| Net PnL | **+$27.232482** (+11.3% vs the inherited +$24.469141) |
| Return | 2.7232% |
| Trades | 6 (win rate 1.000) |
| Max drawdown | 0.8818% (was 1.0938%) |
| Fees | $2.433371 |
| Net PnL at 2x fees | +$24.777132 |
| Exposure | 48.33% |
| Sharpe (per-bar marks) | 0.039214 |
| Rejected orders | 0 |
| Guardrails | compliant (≥1 trade, drawdown ≤ 25%) |
| Dev gate | passed (net PnL > $0) |
| Determinism | grade-local's two executions matched (valid run) |

PnL per 6-hour fold of the dev window: **+$11.67 / +$7.50 / +$8.07 / $0.00**
— every fold non-negative, and better spread than the inherited bot's
folds, whose 4-hour sub-folds included small losses during warm-up.

## Final QA — independent re-grade of the shipped commit

A separate finisher pass re-ran the official grader on the committed entry
(commit `f439561`) exactly as shipped, and read `main.ts` once more with
fresh eyes:

```
cd <kit> && node cli/makefun.mjs grade-local --kit . \
  --bot ~/workspace/makefun/entries/btc-race-24h-20261201-1800 \
  --driver process --json
```

Verified output, matching round 4 to the unit:

| Metric | Round 4 (TESTING.md) | Final QA re-grade |
|---|---|---|
| Net PnL | +$27.232482 | **+$27.232482** (27,232,482 units) |
| Max drawdown | 0.8818% | **0.8818%** (0.008817671) |
| Trades | 6 | **6** |
| Rejected orders | 0 | **0** |
| Fees | $2.433371 | **$2.433371** |
| Net PnL at 2x fees | +$24.777132 | **+$24.777132** |
| Exposure / Sharpe | 48.33% / 0.039214 | 48.33% / 0.039213 |
| Guardrails | compliant | **compliant** (trades_ok, drawdown_ok) |
| Run validity | two executions matched | **valid** (two executions matched) |

Fresh-eyes code check: no lookahead (the breakout test compares the current
close only against closes of earlier bars; fills are reconciled from prior
batches), no state leaking between runs (all state is per-process and keyed
by symbol; the grader's two executions matched byte for byte), fully
deterministic (no clock, environment or randomness), and guardrail-compliant
sizing (buys capped by cash and `weightRoom`, min-notional checked, at most
one order per bar against the 16-order cap, sells always empty the position
so the min-notional exemption applies). Missing-bar batches, rejected buys
and rejected sells are all handled without leaving stale bookkeeping.

Verdict: **everything checks out — no change to the strategy.** The shipped
configuration (24/60/180, confirm 2, lookback 60, trail 200 bps, stop
250 bps, cooldown 30, bounded $150 probe) stands as graded.

## What was not re-run

The earlier author's reversed-window (synthetic downtrend) and synthetic
flat/falling-feed probe tests came from a private backtester that is not in
the kit, so they were not reproduced here; the probe code path is unchanged
by this revision, and on the dev window the core strategy fires first, so
the probe never triggers there (6 core trades, probe unused). The race
window is unseen by construction: the defence carried into it is the
plateau (no parameter sits on a spike), the 2-bar confirmation, and the
bounded probe, not any dev-window-specific tuning.
