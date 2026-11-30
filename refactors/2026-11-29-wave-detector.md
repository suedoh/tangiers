# 4h wave detector in the BTC coach (2026-11-29)

**What.** At each 4h close the coach runs `.claude/watchers/wave-detect.js` on the last 600 4h candles and tells
the learner when a five-wave move, or the A-B-C after it, finished (`WAVES`), or a count failed. Each structure is
drawn on the learner's chart (`chart-draw.js` `syncWaves`, its own shape ids in `s.waves`), with one learning label:
a dotted line at the "wrong if" price. Labels are logged to `notes/journal/btc-waves.json` and scored on 1h candles
over 10 days (`RESULT WAVES`), the way they were measured. Spec and plan: `docs/superpowers/specs/2026-11-29-wave-detector-design.md`,
`docs/superpowers/plans/2026-11-29-wave-detector.md`.

**Why.** The learner saw the Nov 4-21 five waves down and the Nov 21-27 A-B-C, drawn by hand, and wanted the coach
to find and draw them on its own. The old EW pipeline (`scripts/ew/`) draws on another layout and has called 742 of
743 forecasts ambiguous.

**Measured result** (`scripts/research/wave-odds-test.js`, BTC 2021-2026, 12,953 4h candles, rules fixed first):
207 labels, none earns BUY or SELL. Out-of-sample (2025-26) mean R after fees: five waves down -0.13 (n 19), up
-0.52 (n 22), A-B-C after a drop -0.31 (n 13), after a rise -0.24 (n 17); every one below zero before fees too. So
every label reads PRACTICE and quotes its record.

**Checked.**
- `node --test test/wave-detect.test.js` (21 tests): the Nov count, the three hard rules, A-B-C, the bar-by-bar
  tracker (no repaint, one structure at a time), the drawing layout and the WAVES wording.
- History walk: the Nov 2026 events match the tracker test exactly.
- Coach scoring vs the measurement's trade walk on six past labels: identical exits and R.
- Replay of Nov 1-29 through the coach: WAVES for the five waves down (Nov 21, 3 PM EST) and the A-B-C (Nov 27,
  7 PM EST); `--waves` tells the same structure as one found-late message.
- Screenshots on 1h and 4h at three zooms: wave marks on the wick tips; labels in full beside their wave point.

**Known limits.** On a very zoomed-out 4h chart (about 5 px per candle) a SELL label after a weak C can touch the A
candle. Labels under a low sit over the volume bars at the bottom of the chart.
