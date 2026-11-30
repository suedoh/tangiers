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
