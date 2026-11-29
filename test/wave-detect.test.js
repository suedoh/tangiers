// The 4h wave detector (.claude/watchers/wave-detect.js) on real BTC bars (Sep 1 - Nov 29 2026) and hand-made zigzags.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const W = require(path.join(__dirname, '..', '.claude', 'watchers', 'wave-detect.js'));

const FIX = require(path.join(__dirname, 'fixtures', 'btc-4h-2026-09-01_2026-11-29.json'));
const H4 = 4 * 3600e3;
const upTo = iso => FIX.filter(b => b.ct <= Date.parse(iso));
const within = (t, from, to) => t >= Date.parse(from) && t <= Date.parse(to);

// Synthetic 4h bars walking straight lines between turning prices, barsPerLeg bars per leg
function zig(prices, barsPerLeg = 5) {
  const t0 = Date.parse('2030-01-01T00:00Z'), bars = [{ t: t0, o: prices[0], h: prices[0], l: prices[0], c: prices[0], ct: t0 + H4 }];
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
