// The 4h wave detector (.claude/watchers/wave-detect.js) on real BTC bars (Sep 1 - Nov 29 2026) and hand-made zigzags.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const W = require(path.join(__dirname, '..', '.claude', 'watchers', 'wave-detect.js'));

const FIX = require(path.join(__dirname, 'fixtures', 'btc-4h-2026-09-01_2026-11-29.json'));
const H4 = 4 * 3600e3;
const upTo = iso => FIX.filter(b => b.ct <= Date.parse(iso));
const within = (t, from, to) => t >= Date.parse(from) && t <= Date.parse(to);

// Synthetic 4h bars walking straight lines between turning prices, barsPerLeg bars per leg, after `lead` flat bars
// (the tracker only evaluates bars with a full LOOKBACK window behind them)
function zig(prices, barsPerLeg = 5, lead = 0) {
  const t0 = Date.parse('2030-01-01T00:00Z'), bars = [{ t: t0, o: prices[0], h: prices[0], l: prices[0], c: prices[0], ct: t0 + H4 }];
  for (let k = 0; k < lead; k++) { const t = bars.at(-1).t + H4; bars.push({ ...bars[0], t, ct: t + H4 }); }
  for (let k = 1; k < prices.length; k++) {
    const a = prices[k - 1], b = prices[k];
    for (let m = 1; m <= barsPerLeg; m++) {
      const o = bars.at(-1).c, c = a + (b - a) * m / barsPerLeg, t = bars.at(-1).t + H4;
      bars.push({ t, o, h: Math.max(o, c), l: Math.min(o, c), c, ct: t + H4 });
    }
  }
  return bars;
}
const impulse = bars => W.findImpulse(bars, W.swings(bars));
const prices = imp => imp.pts.map(p => p.price);

test('finds the Nov 4-21 five waves down', () => {
  const imp = impulse(upTo('2026-11-23T00:00Z'));
  assert.equal(imp.dir, 'down');
  assert.deepEqual(prices(imp), [81188, 72691, 74771.4, 61956.3, 66093.2, 55126.7]);
});

test('hard rules', () => {
  assert.deepEqual(prices(impulse(zig([95, 100, 90, 95, 80, 84, 70, 75]))), [100, 90, 95, 80, 84, 70]); // a valid control
  assert.equal(impulse(zig([95, 100, 90, 95, 87, 89, 70, 75])), null); // wave 3 (8) the shortest of 10, 8, 19
  assert.equal(impulse(zig([95, 100, 90, 95, 80, 92, 70, 75])), null); // wave 4 (92) enters wave 1's territory (90)
  assert.equal(impulse(zig([95, 100, 90, 91, 80, 84, 70, 75])), null); // wave 2 only 10% of wave 1
});

test('tie-break', () => {
  // Two real starts down to 100: 200, and 190 (a higher high than the 170 before it). Both meet all 3 guidelines, so
  // the more recent start wins
  const legs = p2 => zig([190, 200, 160, 170, 155, 190, 175, p2, 130, 145, 100, 110]);
  assert.deepEqual(prices(impulse(legs(182))), [190, 175, 182, 130, 145, 100]);
  // With wave 2 of the 190 count only 27% of wave 1 it meets 2, and the 200 count (3) wins
  assert.deepEqual(prices(impulse(legs(179))), [200, 155, 190, 130, 145, 100]);
});

test('starts at a real turn, not a lower high inside wave 1', () => {
  // 100 -> 92 -> 96 is a bounce inside wave 1 of the drop from 100. Counts from 100 and from 96 both meet all 3
  // guidelines, so without the rule the more recent 96 would win
  assert.equal(impulse(zig([95, 100, 92, 96, 90, 94, 80, 84, 72, 75])).pts[0].price, 100);
});

test('finishes about Nov 22', () => {
  const bars = upTo('2026-11-24T00:00Z'), f = W.impulseFinish(bars, impulse(bars));
  assert.ok(within(f.t, '2026-11-21T12:00Z', '2026-11-23T00:00Z'), new Date(f.t).toISOString());
  assert.ok(f.close >= 55126.7 + 0.382 * (66093.2 - 55126.7), String(f.close));
});

test('no finish before P5 is a known swing', () => {
  const imp = impulse(upTo('2026-11-23T00:00Z'));
  assert.equal(W.impulseFinish(upTo('2026-11-21T12:00Z'), imp), null);
});

// ── The A-B-C and the tracker ────────────────────────────────────────────────────────────────────────────────────────
const NOV = () => impulse(upTo('2026-11-23T00:00Z'));

test('finds the Nov 21-27 A-B-C', () => {
  const bars = upTo('2026-11-29T20:00Z'), abc = W.findABC(bars, W.swings(bars), NOV());
  assert.deepEqual(abc.pts.map(p => p.price), [64572.8, 57256.5, 62206.9]);
  assert.equal(abc.weakC, true);
});

test('A-B-C finishes about Nov 27', () => {
  const bars = upTo('2026-11-29T20:00Z'), imp = NOV(), f = W.abcFinish(bars, imp, W.findABC(bars, W.swings(bars), imp));
  assert.ok(within(f.t, '2026-11-27T08:00Z', '2026-11-28T12:00Z'), new Date(f.t).toISOString());
  assert.ok(f.close <= 62206.9 - 0.382 * (62206.9 - 57256.5), String(f.close));
});

test('B is the true low between A and C', () => {
  // Nov 21-23 (A 60,978, B 58,746, C 64,573) is no A-B-C: the A candle itself dipped to 58,103, under that B
  const bars = upTo('2026-11-24T12:00Z'), abc = W.findABC(bars, W.swings(bars), NOV());
  assert.ok(!abc || abc.pts[0].price !== 60978.3, JSON.stringify(abc && abc.pts.map(p => p.price)));
});

const show = ev => `${ev.type} ${ev.id} ${ev.side} wrong@${ev.wrongIf} at ${new Date(ev.at.t).toISOString().slice(0, 16)}`;

test('event sequence', () => {
  const { events } = W.waveStep(FIX);
  console.log(events.map(show).join('\n'));
  const i = events.findIndex(e => e.type === 'impulse-finished' && e.dir === 'down' && e.wrongIf === 55126.7);
  assert.ok(i >= 0, 'no impulse-finished for the Nov 4-21 drop');
  const imp = events[i], j = events.findIndex((e, k) => k > i && e.type === 'abc-finished' && e.id === imp.id);
  assert.equal(imp.side, 'BUY');
  assert.ok(within(imp.at.t, '2026-11-21T12:00Z', '2026-11-23T00:00Z'), new Date(imp.at.t).toISOString());
  assert.ok(j > i, 'no abc-finished after it');
  const abc = events[j];
  assert.equal(abc.side, 'SELL'); assert.equal(abc.wrongIf, 62206.9); assert.equal(abc.weakC, true);
  assert.ok(within(abc.at.t, '2026-11-27T08:00Z', '2026-11-28T12:00Z'), new Date(abc.at.t).toISOString());
  assert.ok(!events.slice(i + 1, j).some(e => e.id === imp.id && e.type.startsWith('impulse-')));
});

test('one call equals bar by bar', () => {
  const once = W.waveStep(FIX).events.map(show);
  let tracker, stepped = [];
  for (const b of FIX) { const r = W.waveStep(upTo(new Date(b.ct).toISOString()), tracker); tracker = r.tracker; stepped.push(...r.events.map(show)); }
  assert.deepEqual(stepped, once);
});

test('waveStep is idempotent', () => {
  const { tracker } = W.waveStep(FIX);
  assert.equal(W.waveStep(FIX, tracker).events.length, 0);
});

test('ignores the forming bar', () => {
  const last = FIX.at(-1), now = last.ct, forming = { ...last, t: last.ct, ct: last.ct + H4, h: last.h * 1.2, c: last.c * 1.15 };
  assert.deepEqual(W.waveStep(FIX.concat(forming), undefined, now), W.waveStep(FIX, undefined, now));
});

test('expires after 60 bars', () => {
  const bars = zig([95, 100, 90, 95, 80, 84, 70, 76], 5, 300), flat = bars.at(-1);
  for (let k = 1; k <= 70; k++) bars.push({ ...flat, o: 76, h: 76, l: 76, c: 76, t: flat.t + k * H4, ct: flat.ct + k * H4 });
  const { events, tracker } = W.waveStep(bars);
  assert.deepEqual(events.map(e => e.type), ['impulse-finished', 'impulse-expired']);
  assert.equal((events[1].at.t - events[0].at.t) / H4, 60);
  assert.equal(tracker.phase, 'seek');
});

test('one structure at a time', () => {
  // A five-wave drop, then a five-wave rise from its low (which a stateless detector would also report), then a fall
  const runs = [W.waveStep(FIX), W.waveStep(zig([95, 100, 90, 95, 80, 84, 70, 80, 75, 90, 85, 100, 92, 92], 5, 300))];
  for (const { tracker } of runs) {
    assert.ok(tracker.recent.length >= 1);
    for (let k = 1; k < tracker.recent.length; k++) assert.ok(tracker.recent[k].events[0].at.t > tracker.recent[k - 1].endT, `structure ${k} overlaps`);
  }
});

// ── Drawing (pure layout; no CDP here) ───────────────────────────────────────────────────────────────────────────────
const { layoutWaves } = require(path.join(__dirname, '..', '.claude', 'watchers', 'chart-draw.js'));

test('layoutWaves draws the Nov count', () => {
  const s = W.waveStep(FIX).tracker.recent.at(-1), shapes = layoutWaves([s], []);
  const lines = shapes.filter(x => x.type === 'line'), marks = Object.fromEntries(shapes.filter(x => x.type === 'mark').map(m => [m.text, m]));
  assert.equal(lines.filter(x => x.color === '#ff9800').length, 5);
  assert.equal(lines.filter(x => x.color === '#e040fb').length, 3);
  // In a drop the wave ends alternate low, high, ...; highs are marked from above, lows from below
  assert.deepEqual(['1', '2', '3', '4', '5', 'A', 'B', 'C'].map(t => marks[t]?.above), [false, true, false, true, false, true, false, true]);
  assert.equal(marks['5'].price, 55126.7);
  // Each learning label is a dotted two-day level at its "wrong if" price (the wave-5 or C extreme) that ends 8 hours
  // before that point, with the text on the far side of the level (a BUY's under its floor, a SELL's over its ceiling).
  // The wave leaves that space empty, and the text ends next to the point, so it shows in full the moment it is drawn
  const [imp] = s.events, sec = ms => Math.floor(ms / 1000), levels = shapes.filter(x => x.type === 'level');
  const buy = levels.find(x => x.text === 'PRACTICE: BUY\nwrong under 55,127'), sell = levels.find(x => x.text === 'PRACTICE: SELL\nwrong over 62,207');
  const end5 = sec(s.imp[5].t) - 8 * 3600, endC = sec(s.abc[2].t) - 8 * 3600;
  assert.deepEqual([buy.color, buy.from, buy.to, buy.above],
    ['#9598a1', { time: end5 - 2 * 86400, price: 55126.7 }, { time: end5, price: 55126.7 }, false]);
  assert.deepEqual([sell.color, sell.to, sell.above], ['#9598a1', { time: endC, price: 62206.9 }, true]);
  // A failed count keeps its label in place, greyed as INVALID
  const failed = { ...s, abc: null, events: [imp, { ...imp, type: 'impulse-invalid' }] };
  const m = layoutWaves([failed], []).find(x => x.type === 'level' && x.to.time === end5 && x.to.price === 55126.7);
  assert.deepEqual([m.text, m.color], ['INVALID', '#9598a1']);
  // BUY in green only when the measured record earns it
  assert.ok(layoutWaves([s], [{ type: 'impulse-down', label: 'BUY' }]).some(x => x.text === 'BUY\nwrong under 55,127' && x.color === '#22ab94'));
});

test('reads the chart timeframe in minutes', () => {
  const { minutes } = require(path.join(__dirname, '..', '.claude', 'watchers', 'chart-draw.js'));
  assert.deepEqual(['15', '60', '240', 'D', '1D', 'W'].map(minutes), [15, 60, 240, 1440, 1440, 10080]);
});

// ── The coach's WAVES messages (pure: the coach passes in wave-odds.json's cells) ────────────────────────────────────
const coach = require(path.join(__dirname, '..', '.claude', 'watchers', 'btc-coach.js'));
const CELLS = require(path.join(__dirname, '..', 'notes', 'journal', 'wave-odds.json')).cells;
const NOV_S = () => W.waveStep(FIX).tracker.recent.at(-1);

test('WAVES message for the finished five waves down', () => {
  const [imp] = NOV_S().events, m = coach.waveMessage(imp, imp.at.ct, CELLS, 7);
  assert.equal(m[0], 'WAVES 3:00 PM EST: FIVE WAVES DOWN finished on the 4h chart (the candle that closed at Nov 21, 3:00 PM EST). Look at: your 4h chart, where the waves are drawn.');
  assert.equal(m[1], 'The waves: 1) fell from 81,188 (Nov 4) to 72,691 (Nov 10); 2) bounced to 74,771 (Nov 11); 3) fell to 61,956 (Nov 14); ' +
    '4) bounced to 66,093 (Nov 15); 5) fell to 55,127 (Nov 20), the low. The close at 60,325 has come back 47% of wave 5: 38% or more is how the count says wave 5 is done.');
  assert.equal(m[2], "What the textbook expects next: the sellers' move is done; a 3-wave bounce (A-B-C) should follow.");
  assert.equal(m[3], 'Wrong if: a 4h candle closes under 55,127 (the wave-5 low).');
  assert.match(m[4], /^Record \(finished five-wave drops on the 4h chart, BTC 2021-2026, 53 past cases\): .*LOST money\. Last 2 years alone: 19 cases, 32 of 100, -0\.13R\.$/);
  assert.equal(m[5], 'PRACTICE: BUY (#7): the record has not earned a real BUY, so watch it to learn. A practice trade buys at 60,325 (this close), ' +
    'stop 55,099 (1R = 5,226 dollars), target 68,157 (half the five-wave move back): about +1.5R after fees if it gets there.');
  // BUY only when the measured record earns it; no number when it is not logged (replay)
  const earned = coach.waveMessage(imp, imp.at.ct, [{ ...CELLS[0], label: 'BUY' }], null);
  assert.match(earned.at(-1), /^BUY: a practice trade buys at 60,325/);
  // A point's exact 5m time wins over its 4h candle: the low came at 1:15 AM EST Nov 21, in the candle that opened Nov 20
  const P = imp.imp.map((p, k) => k === 5 ? { ...p, x: Date.parse('2026-11-21T06:15Z') } : p);
  assert.match(coach.waveMessage({ ...imp, imp: P }, imp.at.ct, CELLS, 7)[1], /5\) fell to 55,127 \(Nov 21\), the low\./);
});

test('WAVES message for the A-B-C bounce calls out the weak C', () => {
  const [, abc] = NOV_S().events, m = coach.waveMessage(abc, abc.at.ct, CELLS, 8);
  assert.equal(m[0], 'WAVES 7:00 PM EST: the A-B-C BOUNCE after the five waves down finished on the 4h chart (the candle that closed at Nov 27, 7:00 PM EST). Look at: your 4h chart, where the waves are drawn.');
  assert.equal(m[1], 'The waves: A rose from 55,127 (Nov 20) to 64,573 (Nov 23); B fell back to 57,257 (Nov 25); C rose to 62,207 (Nov 27). ' +
    'C stopped short of A\'s 64,573: a "weak C", a sign the bounce ran out of buyers. The close at 59,893 has come back 47% of C: 38% or more is how the count says C is done.');
  assert.equal(m[2], 'What the textbook expects next: the bounce is over; the drop should resume.');
  assert.equal(m[3], "Wrong if: a 4h candle closes over 62,207 (C's high).");
  assert.match(m[4], /^Record \(finished A-B-C bounces after a five-wave drop on the 4h chart, BTC 2021-2026, 35 past cases\)/);
  assert.match(m[5], /^PRACTICE: SELL \(#8\): .* sells at 59,893 \(this close\), stop 62,238 \(1R = 2,345 dollars\), target 55,127 \(back to the wave-5 low\): about \+2\.0R/);
});

test('found-late WAVES names the EST candle of each event of the newest structure, in one message', () => {
  const s = NOV_S(), m = coach.lateMessage(s, s.events, Date.parse('2026-11-29T20:00Z'), CELLS);
  assert.equal(m.length, 3);
  assert.equal(m[0], 'WAVES (found late) 3:00 PM EST: the coach was not watching when these happened, so they are not scored. On your 4h chart:');
  assert.equal(m[1], '- Nov 21, 3:00 PM EST: FIVE WAVES DOWN finished (wave 5 low 55,127). Textbook: a 3-wave bounce next. ' +
    'Wrong if a 4h close under 55,127. PRACTICE: BUY (measured: 53 past cases, -0.06R on average after fees, it lost money).');
  assert.equal(m[2], "- Nov 27, 7:00 PM EST: the A-B-C BOUNCE after the five waves down finished (C high 62,207, a weak C: it stopped short of A's 64,573). " +
    'Textbook: the drop resumes. Wrong if a 4h close over 62,207. PRACTICE: SELL (measured: 35 past cases, -0.17R on average after fees, it lost money).');
});

test('a failed or retired count gets one short WAVES line', () => {
  const [imp, abc] = NOV_S().events, T = Date.parse('2026-11-29T20:00Z'), at = { ...imp.at, close: 55000 };
  assert.equal(coach.waveLine({ ...imp, type: 'impulse-invalid', at }, T),
    'WAVES 3:00 PM EST: the five waves down count is WRONG: the 4h closed under its wave-5 low 55,127 (at 55,000). It stays on your chart, greyed as INVALID: seeing a count fail is part of learning.');
  assert.equal(coach.waveLine({ ...abc, type: 'abc-invalid', at: { ...abc.at, close: 62500 } }, T),
    "WAVES 3:00 PM EST: the A-B-C count is WRONG: the 4h closed over C's high 62,207 (at 62,500). It stays on your chart, greyed as INVALID: seeing a count fail is part of learning.");
  assert.equal(coach.waveLine({ ...imp, type: 'impulse-expired' }, T),
    'WAVES 3:00 PM EST: 10 days passed with no A-B-C after the five waves down; the coach stops following that count (it stays on your chart).');
});
