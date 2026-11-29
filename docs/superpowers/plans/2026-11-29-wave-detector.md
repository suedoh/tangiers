# 4h Elliott Wave Detector Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** At every 4h close the BTC coach finds finished 4h 5-wave moves and the A-B-C after them, draws them on the learner's TradingView chart with a BUY / SELL / PRACTICE learning label, says it in a `WAVES` message, and scores it later.

**Architecture:** One pure module (`wave-detect.js`) holds every wave rule and a tracker that walks closed 4h bars one at a time. The history test and the live coach both call the same `waveStep`, so what is measured is what is shown. The coach prints and logs; `chart-draw.js` gets a second, independent shape set for waves.

**Tech Stack:** Node 23 CommonJS, Binance Futures public REST, chrome-remote-interface (CDP) to TradingView Desktop, `node:test`.

**Spec:** `docs/superpowers/specs/2026-11-29-wave-detector-design.md` (approved 2026-11-29). Read it first.

## Global Constraints

- Education only: nothing here places, sizes or routes an order.
- Messages: times in EST, plain words for a novice, never the em dash character (use "-").
- Never hardcode absolute paths (`path.resolve(__dirname, ...)`); work only inside `~/trading`.
- Hold `.tradingview-lock` (`scripts/lib/lock.js`) for every CDP draw; skip and retry next minute, never hop tabs, when the chart is not `BINANCE:BTCUSDT.P`.
- Never remove or edit the learner's shapes `6nAD5i`, `09Tvau`, `jsMDJr`, `wQAE4F`, `BFmi1B` or any price alert. Only ids the coach recorded itself, plus the hand-drawn wave ids listed in the spec, may be removed.
- No repainting: a drawn label never moves; a failed count is restyled INVALID, not deleted.
- No hindsight: at each bar the detector sees only bars with `ct <= that bar's ct`, and an event's entry is the close of the bar where it was first reported.
- Frozen rules: swing `K = 3` bars each side; corrections >= `0.236`; finished = close back >= `0.382` of the last leg; `LOOKBACK = 300` 4h bars; `EXPIRE = 60` 4h bars (10 days); tie-break = most textbook guidelines met, then most recent start.
- BUY/SELL wording only when the type's out-of-sample mean R after fees > 0, out-of-sample n >= 30 and it passes BH-FDR at q = 0.10; otherwise PRACTICE.
- Colours: impulse `#ff9800`, A-B-C `#e040fb`, BUY `#22ab94`, SELL `#f23645`, PRACTICE and INVALID `#9598a1`.
- Tests: run only `node --test test/wave-detect.test.js`. Never `npm test`, Docker or the app stack on this laptop.
- Commits: conventional messages, no co-author trailer and no "Generated with" footer (the user's rule). Push to `main` after each task's commit.

## Review Focus

1. **Coach restarted after a gap** (it was off Nov 24-29) or started with no wave state: every event is reported once, never twice; events from the gap are shown as "found late" and not scored. Pinned by `one call equals bar by bar` and `waveStep is idempotent` (Task 3) and the found-late rule (Task 6).
2. **The forming 4h bar** comes back from Binance with `ct > now`: it is never counted. Pinned by `ignores the forming bar` (Task 3).
3. **A count that never gets a clean A-B-C**: the tracker must not wait forever and block every later count. Pinned by `expires after 60 bars` (Task 3).
4. **TradingView closed, busy, or on another symbol**: wave drawing is skipped and retried, the coach still prints and logs, and the recorded ids are kept. Checked by hand in Task 5 Step 7.
5. **The learner zooms or switches 1h/4h**: labels stay on their turning point. Checked by screenshots at three zoom levels on both timeframes (Task 5 Step 6).

---

### Task 1: Commit the work this builds on

**Files:**
- Commit: `.claude/watchers/btc-coach.js`, `.claude/watchers/chart-draw.js` (uncommitted Nov 22-23 drawing fixes: box reaches back through fake breaks)
- Commit: `docs/superpowers/specs/2026-11-29-wave-detector-design.md`, `docs/superpowers/plans/2026-11-29-wave-detector.md`
- Create: `refactors/2026-11-29-coach-box-fake-breaks.md` (under 60 seconds to read: what broke on Nov 22, the reach-back rule, how it was checked)

- [ ] **Step 1:** `git diff .claude/watchers/btc-coach.js .claude/watchers/chart-draw.js` and confirm the diff is only the drawing fixes (box reach-back in `layout()`, its state fields). Anything else: stop and report.
- [ ] **Step 2:** Write the refactors note.
- [ ] **Step 3: Commit and push**

```bash
git add .claude/watchers/btc-coach.js .claude/watchers/chart-draw.js refactors/2026-11-29-coach-box-fake-breaks.md docs/superpowers/specs/2026-11-29-wave-detector-design.md docs/superpowers/plans/2026-11-29-wave-detector.md
git commit -m "fix(coach): box reaches back through fake breaks; plan the 4h wave detector"
git push origin main
```

---

### Task 2: Swings and the 5-wave count

**Files:**
- Create: `.claude/watchers/wave-detect.js`
- Create: `test/fixtures/btc-4h-2026-09-01_2026-11-29.json`
- Create: `test/wave-detect.test.js`

**Interfaces:**
- Produces:
  - `K = 3`, `MIN_CORR = 0.236`, `FINISH = 0.382`, `LOOKBACK = 300`, `EXPIRE = 60`
  - Bar: `{ t, o, h, l, c, ct }` (ms; `ct` = Binance close time + 1, as `bar()` in `btc-coach.js`)
  - Pt: `{ t, price }` - what trackers, events and drawings store. Indices are per call and never stored.
  - Swing: `{ i, t, price, kind: 'H' | 'L' }` - `i` indexes the `bars` passed to that call
  - `swings(bars: Bar[], k = K): Swing[]` - bar `i` can be a swing only when `i + k < bars.length`
  - `findImpulse(bars: Bar[], sw: Swing[]): { dir: 'up' | 'down', pts: Swing[6], score: 0..3 } | null` - searches only the last `LOOKBACK` bars
  - `impulseFinish(bars, imp): { i, t, close } | null` - first bar after P5 is a known swing whose close is back >= `FINISH` of wave 5 with no new extreme

- [ ] **Step 1: Capture the fixture once**

```bash
node -e 'fetch("https://fapi.binance.com/fapi/v1/klines?symbol=BTCUSDT&interval=4h&limit=600&startTime="+Date.parse("2026-09-01T00:00Z")).then(r=>r.json()).then(k=>{const b=k.map(x=>({t:+x[0],o:+x[1],h:+x[2],l:+x[3],c:+x[4],ct:+x[6]+1})).filter(x=>x.ct<=Date.parse("2026-11-29T20:00Z"));require("fs").writeFileSync("test/fixtures/btc-4h-2026-09-01_2026-11-29.json",JSON.stringify(b));console.log(b.length)})'
```
Expected: `539`.

- [ ] **Step 2: Write the failing tests** in `test/wave-detect.test.js` (`node:test`, `node:assert/strict`). Helpers in the test file: `upTo(isoUtc)` = fixture bars with `ct <= Date.parse(isoUtc)`; `zig(prices, barsPerLeg)` = synthetic Bars walking straight lines between the given turning prices.
  - `finds the Nov 4-21 five waves down`: on `upTo('2026-11-23T00:00Z')`, `findImpulse` gives `dir === 'down'` and `pts.map(p => p.price)` deep-equals `[81188, 72691, 74771.4, 61956.3, 66093.2, 55126.7]`.
  - `hard rules`: a `zig` 5-wave shape where wave 3 is the shortest returns `null`; one where wave 4 enters wave 1 returns `null`; one where a correction is under 23.6% returns `null`.
  - `tie-break`: a `zig` window holding two valid counts, the earlier meeting 3 guidelines and the later 1, returns the earlier; when both meet the same number, returns the later.
  - `finishes about Nov 22`: on `upTo('2026-11-24T00:00Z')`, `impulseFinish` returns a bar with `t` in `2026-11-21T12:00Z .. 2026-11-23T00:00Z` and `close >= 55126.7 + 0.382 * (66093.2 - 55126.7)`.
  - `no finish before P5 is a known swing`: on `upTo('2026-11-21T12:00Z')`, `impulseFinish` of that count is `null`.
- [ ] **Step 3: Run to see them fail.** `node --test test/wave-detect.test.js` - Expected: FAIL (`Cannot find module`).
- [ ] **Step 4: Implement** `swings`, `findImpulse`, `impulseFinish` in `.claude/watchers/wave-detect.js`, following the spec's "Detection rules" exactly. P0..P5 are alternating swings, each the true extreme between its neighbours; P5 is the latest swing of its kind not exceeded by any later bar. Score = guidelines met (wave 3 longest; wave 2 within 0.382-0.786 of wave 1; wave 4 within 0.236-0.5 of wave 3). Use range min/max tables so one call stays under 20 ms on 300 bars (the history walk calls it about 11,000 times).
- [ ] **Step 5: Run to see them pass.** Same command. Expected: all PASS.
- [ ] **Step 6: Commit and push** - `feat(coach): 4h wave detector finds finished five-wave moves`.

---

### Task 3: The A-B-C and the tracker

**Files:**
- Modify: `.claude/watchers/wave-detect.js`
- Modify: `test/wave-detect.test.js`

**Interfaces:**
- Consumes: Task 2's `swings`, `findImpulse`, `impulseFinish`.
- Produces:
  - `findABC(bars, sw, imp): { pts: Swing[3], weakC: boolean } | null` and `abcFinish(bars, imp, abc): { i, t, close } | null`
  - `waveStep(bars: Bar[], tracker?: Tracker, now?: number): { tracker: Tracker, events: WaveEvent[] }` - pure; ignores bars with `ct > now` (default `Infinity`); evaluates, in order, every remaining bar after `tracker.lastT` whose prefix holds at least `LOOKBACK` bars, each time seeing only that prefix
  - Tracker (plain JSON, kept in coach state): `{ phase: 'seek' | 'impulse' | 'abc', lastT: number, cur: Structure | null, recent: Structure[], seen: string[] }`; a fresh tracker is `{ phase: 'seek', lastT: 0, cur: null, recent: [], seen: [] }`
  - Structure: `{ id, dir, imp: Pt[6], abc: Pt[3] | null, weakC: boolean, events: WaveEvent[] }`; `recent` keeps the last 3, newest last
  - WaveEvent: `{ type: 'impulse-finished' | 'impulse-invalid' | 'impulse-expired' | 'abc-finished' | 'abc-invalid', id, dir, side: 'BUY' | 'SELL', imp: Pt[6], abc: Pt[3] | null, weakC: boolean, at: { t, ct, close }, wrongIf: number | null }`
  - `id` = `${dir}-${imp[0].t}`; `dir` is the impulse's; `side`: impulse down or A-B-C after a rise = BUY, impulse up or A-B-C after a drop = SELL; `wrongIf` = P5 price for impulse events, C price for A-B-C events; `at` = the bar being evaluated when the event was first reported, never an earlier bar.

The tracker, per evaluated bar (one transition per bar; this pins the spec's "one structure at a time"):

| phase | condition on this bar | event | next phase |
| --- | --- | --- | --- |
| seek | `findImpulse` gives a count whose `id` is not in `seen` and `impulseFinish` is not null | `impulse-finished` | impulse |
| impulse | close beyond P5 | `impulse-invalid` | seek |
| impulse | `findABC` and `abcFinish` both not null | `abc-finished` | abc |
| impulse | `EXPIRE` bars since `impulse-finished` | `impulse-expired` | seek |
| abc | close beyond C | `abc-invalid` | seek |
| abc | close beyond the impulse's P5 (the drop or rise resumed), or `EXPIRE` bars since `abc-finished` | none | seek |

- [ ] **Step 1: Write the failing tests:**
  - `finds the Nov 21-27 A-B-C`: on `upTo('2026-11-29T20:00Z')` with the Task 2 impulse, `findABC(...).pts.map(p => p.price)` deep-equals `[64572.8, 57256.5, 62206.9]` and `weakC === true`.
  - `A-B-C finishes about Nov 27`: `abcFinish` has `t` in `2026-11-27T08:00Z .. 2026-11-28T12:00Z` and `close <= 62206.9 - 0.382 * (62206.9 - 57256.5)`.
  - `event sequence`: `waveStep(fixture)` (fresh tracker, one call) includes, in this order, `impulse-finished` (dir `down`, side `BUY`, wrongIf `55126.7`, `at.t` in `2026-11-21T12:00Z .. 2026-11-23T00:00Z`) then `abc-finished` (side `SELL`, wrongIf `62206.9`, weakC `true`, `at.t` in `2026-11-27T08:00Z .. 2026-11-28T12:00Z`), with no `impulse-*` event for the same id between them. Print the full event list in the test output for the record.
  - `one call equals bar by bar`: carrying the tracker and calling `waveStep(upTo(bar.ct), tracker)` for each fixture bar yields the same events, in the same order, as the one call.
  - `waveStep is idempotent`: `waveStep(fixture, finalTracker).events` has length 0.
  - `ignores the forming bar`: `waveStep(fixture.concat(forming), undefined, now)` with `now = last.ct` and `forming = { ...last, t: last.ct, ct: last.ct + 4 * 3600e3 }` deep-equals `waveStep(fixture, undefined, now)`.
  - `expires after 60 bars`: a `zig` impulse followed by 70 flat bars gives `impulse-expired` exactly 60 bars after `impulse-finished`, and the tracker is back in `seek`.
  - `one structure at a time`: a `zig` impulse, then a second complete 5-wave move before any A-B-C finishes, gives no second `impulse-finished` until the first structure has ended.
- [ ] **Step 2: Run to see them fail.** `node --test test/wave-detect.test.js` - Expected: the new tests FAIL.
- [ ] **Step 3: Implement** `findABC`, `abcFinish`, `waveStep` per the spec (B at least 0.236 of A, C at least 0.236 of B, B never past P5, weak C when C stops short of A's end) and the table above. Add each event's `${type}:${id}` to `seen` and push it to `cur.events`; move `cur` into `recent` when it ends.
- [ ] **Step 4: Run to see them pass.** Expected: all PASS.
- [ ] **Step 5: Commit and push** - `feat(coach): wave detector follows the A-B-C after a five-wave move`.

---

### Task 4: Measure it on BTC 2021-2026

**Files:**
- Create: `scripts/research/wave-odds-test.js`
- Create (output): `notes/journal/wave-odds.json`

**Interfaces:**
- Consumes: `waveStep` (Task 3); `wilson`, `bhFDR`, `makeRng`, `bootDayCI` from `scripts/audit/falsification.js` (`bootDayCI(rows, field)` returns `{ mean, lo, hi, nDays }` and needs `row.firedAt` as an ISO string).
- Produces: `notes/journal/wave-odds.json` = `{ generatedAt, rules: { K, MIN_CORR, FINISH, LOOKBACK, EXPIRE }, cells: [{ type, is: Stats, oos: Stats & { p }, label: 'BUY' | 'SELL' | 'PRACTICE' }] }`, Stats = `{ n, oneR, oneRlo, oneRhi, win, meanR, meanLo, meanHi, grossR }`, one cell per type: `impulse-down`, `impulse-up`, `abc-after-down`, `abc-after-up`.

- [ ] **Step 1:** Header comment with the pre-registered rules (the spec's "Measurement" section plus the stop padding below) and the date, written before the first run.
- [ ] **Step 2:** Fetch Binance 4h and 1h klines from `2021-01-01` to now in pages of 1500, cached at `.market-data-cache/wave-4h.json` and `.market-data-cache/wave-1h.json` (refetch with `--refresh`).
- [ ] **Step 3:** One call `waveStep(all4h, undefined, Date.now())`. For each `impulse-finished` and `abc-finished` event make one hypothetical trade: entry = `at.close` at `at.ct`; stop = `wrongIf` moved 0.05% further away from entry (my call for "just past"); target = impulse: `P5 + 0.5 * (P0 - P5)`, A-B-C: the impulse's P5 price; 10-day limit; walk 1h bars from `at.ct`, stop first when one bar holds both; `COST = 2 * (0.0006 + 0.0002)`; `netR = grossR - entry * COST / risk` (as `resolve()` in `btc-coach.js`). Rows carry `firedAt = new Date(at.ct).toISOString()`. In-sample = fired before `2025-01-01`.
- [ ] **Step 4:** Per type and sample: n; oneR (+1R before -1R) with `wilson` 95%; win (target hit); mean net R with `bootDayCI`; mean gross R. Out-of-sample one-sided p = share of 10,000 day-clustered bootstrap means <= 0 (`makeRng(11)`). `bhFDR` over the four out-of-sample p-values at q = 0.10. Label per the Global Constraints rule.
- [ ] **Step 5: Run** `node scripts/research/wave-odds-test.js` - Expected: one table row per type, `wave-odds.json` written, and its Nov 2026 events matching Task 3's `event sequence`.
- [ ] **Step 6:** Add a dated "Result" paragraph (counts, mean R, labels) to the spec's "Measurement" section. Commit and push - `research(waves): measure finished 4h wave structures on BTC 2021-2026`.

---

### Task 5: Draw waves on the chart

**Files:**
- Modify: `.claude/watchers/chart-draw.js`
- Modify: `test/wave-detect.test.js` (layout only; no CDP in tests)

**Interfaces:**
- Consumes: Structure (Task 3), `wave-odds.json` cells (Task 4).
- Produces:
  - `layoutWaves(structures: Structure[], cells: object[]): Shape[]` - pure
  - `syncWaves(s, structures, cells): Promise<string>` - same contract as `syncChart`: returns `'unchanged' | 'tradingview busy' | 'no BTCUSDT.P chart' | 'drew N'`; ids live in `s.waves = { key, ids, status, handRemoved }`, separate from `s.drawn`
  - `HAND_DRAWN` = the 16 ids in the spec's "Integration" section, removed once (only those `draw_list` still shows) on the first successful `syncWaves`; then `s.waves.handRemoved = true`

- [ ] **Step 1: Spike the label shape (throwaway, by hand with `mcp__tradingview__ui_evaluate`).** Try `text` with alignment overrides, `arrow_marker`, `balloon`, `callout` on one turning point; keep the one whose text stays on the point at three zoom levels on 1h and 4h. Remove the spike shapes. Write the choice and why in a comment above `layoutWaves`.
- [ ] **Step 2: Failing test** `layoutWaves draws the Nov count`: for the Nov structure with no cells, returns 5 `#ff9800` and 3 `#e040fb` trend lines; texts `1`..`5`, `A`, `B`, `C`, highs above and lows below their point; and the learning labels `PRACTICE: BUY - wrong under 55,127` at the impulse finish bar and `PRACTICE: SELL - wrong over 62,207` at the A-B-C finish bar, both `#9598a1`. With an `impulse-invalid` event the first label reads `INVALID` in `#9598a1` at the same point.
- [ ] **Step 3: Run to see it fail.** `node --test test/wave-detect.test.js`
- [ ] **Step 4: Implement** `layoutWaves` and `syncWaves` (reuse `openChart`, `evaluate`, the lock and the remove-only-own-ids page script; key on `[STYLE_WAVES, structures, labels]` so an unchanged picture is not redrawn). A label reads BUY or SELL in its colour only when its cell's `label` says so.
- [ ] **Step 5: Run to see it pass.**
- [ ] **Step 6: Check by hand:** call `syncWaves` once on the live chart; `draw_list` shows the learner's five ids still present and the hand-drawn ids gone; screenshots at three zoom levels on 1h and 4h show every label on its point, none on candles or on another label. Save them as `tradingview-mcp/screenshots/waves-<tf>-<zoom>.png`.
- [ ] **Step 7: Check by hand:** with the chart switched to another symbol, `syncWaves` returns `'no BTCUSDT.P chart'` and `s.waves.ids` is unchanged; switch back and it draws again.
- [ ] **Step 8: Commit and push** - `feat(coach): draw 4h wave counts and learning labels on the chart`.

---

### Task 6: Wire it into the coach

**Files:**
- Modify: `.claude/watchers/btc-coach.js` (header comment, `step()`, `tick()`, `main()`)
- Create (runtime): `notes/journal/btc-waves.json`
- Modify: `notes/journal/glossary.md`
- Create: `refactors/2026-11-29-wave-detector.md`

**Interfaces:**
- Consumes: `waveStep` (Task 3), `syncWaves` (Task 5), `wave-odds.json` (Task 4).
- Produces: `WAVES` and `RESULT WAVES` lines in the coach's output; `s.wave` (Tracker) and `s.waves` (drawing) in coach state; `btc-waves.json` entries `{ id, type, side, label, t, entry, stop, target, status: 'open' | 'target' | 'stop' | 'time', exit, exitT, netR }`; a `--waves` flag.

- [ ] **Step 1:** In `step()`, at the 4h close (`Math.round(T / H) % 4 === 0`), fetch 600 4h klines with `endTime = T - 1`, run `waveStep(bars, s.wave, T)`, store the tracker. Events whose `at.ct === T` get a full `WAVES` message, in the coach's voice and this order: what finished and on which candle (EST); the points in plain words (weak C called out); what the textbook expects next; "Wrong if" price; the record from the matching `wave-odds.json` cell (`Record: not measured yet.` when missing); the label (`BUY` / `SELL` only when the cell says so, else `PRACTICE: BUY` / `PRACTICE: SELL`). Invalid and expired events get one short line each. Log `*-finished` events with `at.ct === T` to `btc-waves.json` (not in `--replay`).
- [ ] **Step 2: Found late.** Events with `at.ct < T` (first run, or after the coach was off) are not logged or scored; only those of the newest structure in `s.wave.recent` are printed, once, as one `WAVES (found late)` message naming the EST candle where each happened.
- [ ] **Step 3:** Score open wave entries every hour like `resolve()` (5m klines, stop first, 10-day limit, same COST) and print `RESULT WAVES <id> ...` with a wave scorecard.
- [ ] **Step 4:** In `tick()`, after `drawChart`: `if (live) try { await syncWaves(s, s.wave?.recent || [], cells) } catch (e) { s.waves.status = \`failed: ${e.message}\` }`.
- [ ] **Step 5:** Add `--waves` (like `--map`): fresh tracker, latest closed 4h bar, prints the newest structure as the found-late message; no logging, no drawing.
- [ ] **Step 6: Replay check.** `node .claude/watchers/btc-coach.js --replay $(node -e 'console.log(Date.parse("2026-11-01T00:00Z"))') $(node -e 'console.log(Date.parse("2026-11-29T20:00Z"))') | grep -A8 WAVES` - Expected: a full `WAVES` message for the five waves down at a 4h close on Nov 21-22 (EST) and one for the A-B-C on Nov 27-28, with Task 3's prices. Then `node .claude/watchers/btc-coach.js --waves` - Expected: the same structure as one found-late message.
- [ ] **Step 7:** Glossary entries (plain words): five-wave move, wave 1-5, A-B-C, weak C, "wrong if", found late. Add `WAVES` to the coach header comment's message list. Write the refactors note (what, why, the measured result, how it was checked).
- [ ] **Step 8: Commit and push** - `feat(coach): WAVES messages for finished 4h wave structures`. Restart the coach with `run_in_background` (never detached) and relay its first `WAVES` output to Discord as `info`.
