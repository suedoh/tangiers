# 4h Elliott Wave detector in the BTC coach - design

Date: 2026-11-29. Status: awaiting approval.

## Intent

The learner is a novice studying BTC charts (BINANCE:BTCUSDT.P) with the plain-words coach
(`.claude/watchers/btc-coach.js`). On 2026-11-29 they saw a finished 5-wave drop (Nov 4 to Nov 21) and the
A-B-C bounce after it, both drawn by hand on their chart. They want this to happen on its own: when a 4h wave
structure finishes, the chart shows the waves and a BUY or SELL learning label, so they can follow along and
learn what a 5-wave move and its correction mean. Education only: no orders, ever.

## Goals

- At every 4h close, detect on the 4h chart:
  1. a **finished 5-wave move** (up or down), and
  2. the **A-B-C correction** that follows a finished 5-wave move.
- Draw each structure on the learner's chart: the wave lines, the labels 1-5 / A-B-C, and one learning label at the
  candle that confirmed it (what the textbook expects next, and the price that would prove the count wrong).
- Say it in the coach's voice: a new `WAVES` message, relayed to Discord (info) and the phone like every other
  coach message.
- Every label carries its **measured record** on BTC 2021-2026 (see "Measurement"). It reads BUY or SELL only if
  that record is positive after fees out of sample; otherwise it reads PRACTICE, with the record.
- Score each label afterwards (a `RESULT` line, as the coach does for practice trades), so the learner sees which
  calls worked.

## Non-goals

- No Pine script. Swings come from Binance 4h klines; drawing goes through CDP like `chart-draw.js`.
- 4h only. No 1h/15m waves, no nested wave degrees, no price targets beyond the textbook expectation.
- No change to the production pipelines (`scripts/ew/*`, `scripts/trigger-check.js`, BloFin). The old EW system is
  left alone.

## Anti-goals (a failure even if it works)

- Calling anything BUY/SELL without a measured, positive after-fees record (the project rule: measure before
  asserting an edge).
- Touching the learner's own drawings or alerts (6nAD5i, 09Tvau, jsMDJr, wQAE4F, BFmi1B, and every price alert).
- Repainting: a label that moves or vanishes after it was shown. A count that fails is marked INVALID on the chart,
  not deleted, because seeing a count fail is part of learning.
- Labels that sit on candles, on other labels, or drift off their turning point when the learner zooms.
- Hindsight: the history test must use only bars that had closed at each moment, exactly like the live coach.

## Approaches considered

1. **Inside the coach** (chosen by the learner). One voice, one relay, reuses the coach's drawing and messaging.
   Cost: the coach grows.
2. Separate watcher, like `btc-early-watch.js`. Isolated, but a second voice in Discord and a second process to
   restart. Not chosen.
3. Repair the old EW pipeline (`scripts/ew/run.js`). It draws on the separate "EW" layout, not the learner's chart,
   and has called 742 of 743 forecasts ambiguous because its Pine pivots come back empty. Not chosen.

## Detection rules (pre-registered: fixed before any history result is seen)

Shared by the live coach and the history test through one pure module, so what is measured is what is shown.

- **Swing points:** a 4h bar whose high (low) is the highest (lowest) of the 3 bars on each side. A swing is known
  only 3 closed bars (12h) after it.
- **5-wave count:** six alternating swing points P0..P5, where each wave end is the true extreme between its
  neighbours, and the three hard rules hold: wave 2 does not erase wave 1; wave 3 is not the shortest of 1, 3, 5;
  wave 4 does not enter wave 1's territory. Each correction (waves 2 and 4) is at least 23.6% of the wave before it.
  This is the rule set that found the Nov 4-21 count.
- **Choosing between counts:** several starts can pass (on Nov 29: Sep 21, Oct 2 and Nov 4). Prefer the count that
  meets the most textbook guidelines (wave 3 longest; wave 2 38-79% of wave 1; wave 4 24-50% of wave 3); on a tie,
  the most recent start.
- **Finished:** a 4h close that has come back at least 38.2% of wave 5 without a new extreme, and P5 already known
  as a swing (whichever comes later). (The textbook 2-4 trendline break was rejected: on Nov 21 wave 5 ended above
  the extended 2-4 line, so it never fires.)
- **A-B-C:** after a finished 5-wave move, three alternating swings A, B, C against it, each the true extreme between
  its neighbours (so small wiggles inside a leg are skipped), B at least 23.6% of A and C at least 23.6% of B.
  B must not go past the end of wave 5. A C that stops short of A's end is allowed and called a "weak C" (the
  Nov 27 case).
- **A-B-C finished:** a 4h close that has come back at least 38.2% of C without a new extreme.
- **Invalid:** a 5-wave count is invalid if price closes past the wave-5 extreme before the A-B-C finishes; an A-B-C
  is invalid if price closes past C's extreme. One structure is followed at a time.

## Labels (what the learner sees)

| Event | Label | Textbook meaning | Wrong if |
| --- | --- | --- | --- |
| 5 waves down finished | BUY (or PRACTICE) | sellers' move is done; a 3-wave bounce is next | close under the wave-5 low |
| 5 waves up finished | SELL (or PRACTICE) | buyers' move is done; a 3-wave pullback is next | close over the wave-5 high |
| A-B-C up finished, after a drop | SELL (or PRACTICE) | the bounce is over; the drop should resume | close over C's high |
| A-B-C down finished, after a rise | BUY (or PRACTICE) | the pullback is over; the rise should resume | close under C's low |

Colours: impulse orange `#ff9800`, A-B-C purple `#e040fb` (as hand-drawn on Nov 29); BUY green, SELL red,
PRACTICE grey; INVALID strikes the label grey. The last 3 structures stay on the chart.

## Measurement

`scripts/research/wave-odds-test.js`, in the style of `setup-odds-test.js`:

- Walk BTC 4h bars 2021-01-01 to now, one close at a time, running the same module. In-sample 2021-24,
  out-of-sample 2025-26.
- Each label is a hypothetical trade: entry at the confirming close; stop just past the "wrong if" price; target the
  textbook move (5-wave labels: 50% of the whole 5-wave move; A-B-C labels: the wave-5 extreme); 10-day time limit;
  0.16% round-trip fees; resolved on 1h bars, stop first.
- Per label type: count, +1R-before-1R rate (Wilson 95%), mean R after fees and before fees (day-clustered
  bootstrap), BH-FDR at q = 0.10 across the four types. BUY/SELL wording needs out-of-sample mean > 0, at least 30
  out-of-sample cases, and an FDR pass. The likely outcome, given every desk setup tested so far, is PRACTICE for
  all four; the learner is told this up front.
- Output `notes/journal/wave-odds.json`, read by the coach like `setup-odds.json`.

**Result (2026-11-29, data to Nov 29 2026, 12,953 4h bars):** 306 events, 207 trades (5 skipped: entry already past
target; 2 still open: the Nov 21 and Nov 27 2026 labels). No type earns BUY or SELL; all four read PRACTICE.

| Type | 2021-24 n, mean R after fees | 2025-26 n, +1R first, mean R after fees (95%), before fees |
| --- | --- | --- |
| 5 waves down, BUY | 34, -0.02 | 19, 32%, -0.13 (-0.55 to +0.26), -0.09 |
| 5 waves up, SELL | 46, +0.01 | 22, 18%, -0.52 (-0.86 to -0.16), -0.45 |
| A-B-C up after a drop, SELL | 22, -0.09 | 13, 38%, -0.31 (-0.91 to +0.35), -0.25 |
| A-B-C down after a rise, BUY | 34, -0.12 | 17, 53%, -0.24 (-0.78 to +0.36), -0.11 |

Every out-of-sample mean is below zero even before fees, and no type has 30 out-of-sample cases. The textbook reading
of a finished 4h wave count has not been a winning bet on BTC; the labels are for learning to read the count.

## Integration

- New pure module `.claude/watchers/wave-detect.js` (swings, counts, finish/invalid checks; no I/O).
- `btc-coach.js`: at each 4h close (where it already prints the map), run the detector on the last 300 4h bars;
  print `WAVES` messages for new finishes, invalidations and results; log labels to
  `notes/journal/btc-waves.json` and score them like `btc-alerts.json`.
- `chart-draw.js`: a second, independent shape set for waves with its own ids in the coach state, so the box/line
  redraws never remove wave shapes and the reverse. The hand-drawn Nov 29 waves (orange `hAyBWx`, `RLLXvL`,
  `8uamII`, `toUxOW`, `qCB0jZ`, labels `UHzhWz`, `2q4Gfq`, `uAPX9R`, `hfmlY9`, `SICIbn`; purple `LHRKQU`, `Pd9tj6`,
  `iJQngl`, labels `g5nSA2`, `mMPkRO`, `Om7RQl`) are removed when the detector first draws the same structures.

## Constraints

- Times in messages are EST; no em dashes; plain words for a novice (see the coach's existing voice).
- Never hardcode absolute paths; only work inside `~/trading`.
- Hold `.tradingview-lock` for every CDP draw; skip, never hop tabs, when the chart is not BTCUSDT.P.
- Text anchors on TradingView sit at the top-left of the text, in price units, so a fixed price offset drifts with
  zoom (seen on Nov 29). Labels must stay pinned to their turning point at any zoom.
- `btc-coach.js` and `chart-draw.js` carry uncommitted fixes from Nov 22-23; the learner has to OK committing those
  before this work builds on them.
- No test suites on the laptop; checks are the history test and a replay of Nov 2026 through the coach.

## Left to the builder

- Which TradingView shape keeps a label pinned to a candle at any zoom (try the `text` shape's alignment
  overrides, `arrow_marker`, `balloon`, `callout`); acceptance: labels stay on their turning point in screenshots at
  three zoom levels.
- Fast count search (range-min/max tables over swing candidates) so a 4h step stays under a second.
- Exact `WAVES` message wording, within the coach's voice and order (what happened, why, what next, wrong if, record).

## Calls made in this design (check these)

- Swing size (3 bars each side), the 23.6% / 38.2% thresholds and the count tie-break: chosen to match textbook
  usage and the Nov 4-21 count, then frozen before measuring.
- Wave labels are logged and scored in their own file (`btc-waves.json`), not mixed into the practice-trade
  scorecard.
- The last 3 structures stay on the chart; older ones are removed.

## Acceptance

- Replaying 2026-11-01..29 through the coach finds the Nov 4-21 five waves (finished about Nov 22) and the
  Nov 21-27 A-B-C (finished about Nov 27), with the same points as the hand-drawn ones.
- The history test runs end to end and writes `wave-odds.json`; the live labels quote it.
- Screenshots show the waves and labels pixel-clean at three zoom levels, with the learner's drawings untouched.
