// 4h Elliott Wave detector for the BTC coach: finished 5-wave moves and the A-B-C after them. Pure: no I/O.
// Rules are frozen (docs/superpowers/specs/2026-11-29-wave-detector-design.md); the coach and the history test
// (scripts/research/wave-odds-test.js) both run this file, so what is measured is what is shown.
//   Bar   = { t, o, h, l, c, ct }   (ms; ct = Binance close time + 1)
//   Swing = { i, t, price, kind: 'H' | 'L' }   (i indexes the bars of that call only; never stored)

const K = 3; // a swing is the highest (lowest) bar of the 3 on each side, known 3 closed bars later
const MIN_CORR = 0.236; // waves 2 and 4 (and B, C) are at least 23.6% of the wave before
const FINISH = 0.382; // finished = a close back at least 38.2% of the last leg
const LOOKBACK = 300; // 4h bars searched (50 days)
const EXPIRE = 60; // 4h bars (10 days) a finished structure waits for its next part

function swings(bars, k = K) {
  const out = [];
  for (let i = k; i + k < bars.length; i++) {
    let hi = true, lo = true;
    for (let j = i - k; j <= i + k && (hi || lo); j++) {
      if (j === i) continue;
      // Equal highs (lows) side by side: the first one is the swing
      if (j < i ? bars[j].h >= bars[i].h : bars[j].h > bars[i].h) hi = false;
      if (j < i ? bars[j].l <= bars[i].l : bars[j].l < bars[i].l) lo = false;
    }
    if (hi) out.push({ i, t: bars[i].t, price: bars[i].h, kind: 'H' });
    if (lo) out.push({ i, t: bars[i].t, price: bars[i].l, kind: 'L' });
  }
  return out;
}

// Index of the highest high / lowest low in bars[a..b] (first one on a tie), from sparse tables built once per call
function extremes(bars) {
  const n = bars.length, hi = [bars.map((_, i) => i)], lo = [bars.map((_, i) => i)];
  for (let p = 1; 1 << p <= n; p++) {
    const ph = hi[p - 1], pl = lo[p - 1], half = 1 << (p - 1), h = [], l = [];
    for (let i = 0; i + (1 << p) <= n; i++) {
      const a = ph[i], b = ph[i + half], c = pl[i], d = pl[i + half];
      h.push(bars[b].h > bars[a].h ? b : a); l.push(bars[d].l < bars[c].l ? d : c);
    }
    hi.push(h); lo.push(l);
  }
  const span = (a, b) => 31 - Math.clz32(b - a + 1);
  return {
    max: (a, b) => { const p = span(a, b), x = hi[p][a], y = hi[p][b - (1 << p) + 1]; return bars[y].h > bars[x].h ? y : x; },
    min: (a, b) => { const p = span(a, b), x = lo[p][a], y = lo[p][b - (1 << p) + 1]; return bars[y].l < bars[x].l ? y : x; },
  };
}

// The best finished-or-not 5-wave count in the last LOOKBACK bars: six alternating swings P0..P5, each wave end the true
// extreme between its neighbours, P5 the extreme from P4 to now. accept(imp) can rule counts out (the tracker skips
// counts it has reported). Best = most textbook guidelines met, then the most recent start.
function findImpulse(bars, sw, accept = () => true) {
  const n = bars.length, from = Math.max(0, n - LOOKBACK), ex = extremes(bars), at = new Map();
  for (const s of sw) if (s.i >= from) at.set(`${s.kind}${s.i}`, s);
  let best = null;
  for (const dir of ['down', 'up']) {
    const top = dir === 'down' ? 'H' : 'L', bot = dir === 'down' ? 'L' : 'H', sg = dir === 'down' ? 1 : -1;
    const ext = dir === 'down' ? ex.max : ex.min, opp = dir === 'down' ? ex.min : ex.max;
    const tops = sw.filter(s => s.kind === top && s.i >= from);
    for (let x = 0; x < tops.length; x++) {
      // P0 is a real turn: a higher high than the swing high before it in the window (lower low for up). A lower high
      // inside the drop (76,169 on Nov 7, under the Nov 4 top of 81,188) is part of wave 1, not a new start
      const prev = tops[x - 1];
      if (prev && sg * (tops[x].price - prev.price) <= 0) continue;
      for (let y = x + 1; y < tops.length; y++) for (let z = y + 1; z < tops.length; z++) {
      const [p0, p2, p4] = [tops[x], tops[y], tops[z]];
      if (p4.i + 1 >= n) continue;
      const p1 = at.get(`${bot}${opp(p0.i, p2.i)}`), p3 = at.get(`${bot}${opp(p2.i, p4.i)}`), p5 = at.get(`${bot}${opp(p4.i + 1, n - 1)}`);
      if (!p1 || !p3 || !p5) continue;
      if (ext(p0.i, p1.i) !== p0.i || ext(p1.i, p3.i) !== p2.i || ext(p3.i, p5.i) !== p4.i) continue;
      const w1 = sg * (p0.price - p1.price), w2 = sg * (p2.price - p1.price), w3 = sg * (p2.price - p3.price);
      const w4 = sg * (p4.price - p3.price), w5 = sg * (p4.price - p5.price);
      if (w2 >= w1) continue; // wave 2 erases wave 1
      if (w3 < w1 && w3 < w5) continue; // wave 3 the shortest
      if (sg * (p4.price - p1.price) >= 0) continue; // wave 4 enters wave 1's territory
      if (sg * (p5.price - p3.price) >= 0) continue; // wave 5 makes no new extreme past wave 3
      if (w2 / w1 < MIN_CORR || w4 / w3 < MIN_CORR) continue;
      const score = (w3 > w1 && w3 > w5) + (w2 / w1 >= 0.382 && w2 / w1 <= 0.786) + (w4 / w3 >= 0.236 && w4 / w3 <= 0.5);
      const imp = { dir, pts: [p0, p1, p2, p3, p4, p5], score };
      if (!accept(imp)) continue;
      if (!best || score > best.score || (score === best.score && p0.t > best.pts[0].t)) best = imp;
      }
    }
  }
  return best;
}

// The first bar, once P5 is a known swing, that closes back at least FINISH of wave 5
function impulseFinish(bars, imp) {
  const [, , , , p4, p5] = imp.pts, sg = imp.dir === 'down' ? 1 : -1, line = p5.price + FINISH * (p4.price - p5.price);
  for (let j = p5.i + K; j < bars.length; j++) if (sg * (bars[j].c - line) >= 0) return { i: j, t: bars[j].t, close: bars[j].c };
  return null;
}

// The A-B-C after a 5-wave move: three alternating swings against it, each the true extreme between its neighbours, C
// the extreme from B to now. B is at least MIN_CORR of A and never past P5, C at least MIN_CORR of B. A C short of A's
// end is a "weak C". On a choice, the earliest A, then B.
function findABC(bars, sw, imp) {
  const n = bars.length, p5 = imp.pts[5], u = imp.dir === 'down' ? 1 : -1, ex = extremes(bars);
  const ext = u > 0 ? ex.max : ex.min, opp = u > 0 ? ex.min : ex.max, aKind = u > 0 ? 'H' : 'L';
  const as = sw.filter(s => s.kind === aKind && s.i > p5.i);
  const bs = sw.filter(s => s.kind !== aKind && s.i > p5.i), at = new Map(as.map(s => [s.i, s]));
  for (const a of as) for (const b of bs) {
    if (b.i <= a.i || b.i + 1 >= n) continue;
    const c = at.get(ext(b.i + 1, n - 1));
    if (!c || ext(p5.i, b.i) !== a.i || opp(a.i, c.i) !== b.i) continue;
    const A = u * (a.price - p5.price), Bk = u * (a.price - b.price), C = u * (c.price - b.price);
    if (Bk < MIN_CORR * A || C < MIN_CORR * Bk || u * (b.price - p5.price) <= 0) continue;
    return { pts: [a, b, c], weakC: u * (c.price - a.price) < 0 };
  }
  return null;
}

// The first bar, once C is a known swing, that closes back at least FINISH of C
function abcFinish(bars, imp, abc) {
  const [, b, c] = abc.pts, u = imp.dir === 'down' ? 1 : -1, line = c.price - u * FINISH * (c.price - b.price);
  for (let j = c.i + K; j < bars.length; j++) if (u * (bars[j].c - line) <= 0) return { i: j, t: bars[j].t, close: bars[j].c };
  return null;
}

// ── The tracker: walks closed 4h bars one at a time, following one structure at a time ──────────────────────────────
// Tracker   = { phase: 'seek' | 'impulse' | 'abc', lastT, recent: Structure[] (last 3, newest last), seen: string[] }
// Structure = { id, dir, imp: Pt[6], abc: Pt[3] | null, weakC, events: WaveEvent[], endT: number | null }
// WaveEvent = { type, id, dir, side, imp, abc, weakC, at: { t, ct, close, high, low }, wrongIf }
// A Pt is { t, price }. At each bar the detector sees the last LOOKBACK + K bars up to it and nothing later, and an
// event's `at` is the bar it is first reported on. A structure open in the tracker is recent.at(-1) with endT null.
const fresh = () => ({ phase: 'seek', lastT: 0, recent: [], seen: [] });
const pt = s => ({ t: s.t, price: s.price });
const impId = imp => `${imp.dir}-${imp.pts[0].t}-${imp.pts[5].t}`;

function waveStep(bars, tracker, now = Infinity) {
  const B = bars.filter(b => b.ct <= now), tr = tracker ? JSON.parse(JSON.stringify(tracker)) : fresh(), events = [];
  const span = LOOKBACK + K, seen = new Set(tr.seen);
  for (let e = span - 1; e < B.length; e++) {
    if (B[e].t <= tr.lastT) continue;
    const Wb = B.slice(e + 1 - span, e + 1), last = Wb.length - 1, bar = Wb[last], sw = swings(Wb);
    const cur = tr.phase === 'seek' ? null : tr.recent.at(-1);
    const emit = (type, side, wrongIf) => {
      const ev = { type, id: cur.id, dir: cur.dir, side, imp: cur.imp, abc: cur.abc, weakC: cur.weakC, at: { t: bar.t, ct: bar.ct, close: bar.c, high: bar.h, low: bar.l }, wrongIf };
      cur.events.push(ev); events.push(ev); seen.add(`${type}:${cur.id}`);
    };
    const end = () => { cur.endT = bar.t; tr.phase = 'seek'; };
    if (tr.phase === 'seek') {
      const imp = findImpulse(Wb, sw, x => !seen.has(`impulse-finished:${impId(x)}`) && impulseFinish(Wb, x)?.i === last);
      if (imp) {
        const s = { id: impId(imp), dir: imp.dir, imp: imp.pts.map(pt), abc: null, weakC: false, events: [], endT: null };
        tr.recent = [...tr.recent, s].slice(-3); tr.phase = 'impulse';
        const cur2 = s, ev = { type: 'impulse-finished', id: s.id, dir: s.dir, side: s.dir === 'down' ? 'BUY' : 'SELL', imp: s.imp, abc: null, weakC: false,
          at: { t: bar.t, ct: bar.ct, close: bar.c, high: bar.h, low: bar.l }, wrongIf: s.imp[5].price };
        cur2.events.push(ev); events.push(ev); seen.add(`impulse-finished:${s.id}`);
      }
    } else {
      const u = cur.dir === 'down' ? 1 : -1, p5 = cur.imp[5].price, since = Math.round((bar.t - cur.events.at(-1).at.t) / (bar.ct - bar.t));
      const impSide = u > 0 ? 'BUY' : 'SELL', abcSide = u > 0 ? 'SELL' : 'BUY';
      if (tr.phase === 'impulse') {
        const idx = new Map(Wb.map((b, i) => [b.t, i])), i5 = idx.get(cur.imp[5].t);
        const imp = { dir: cur.dir, pts: cur.imp.map((p, k) => ({ ...p, i: k === 5 ? i5 : idx.get(p.t) })) };
        const abc = i5 === undefined ? null : findABC(Wb, sw, imp), f = abc && abcFinish(Wb, imp, abc);
        if (u * (bar.c - p5) < 0) { emit('impulse-invalid', impSide, p5); end(); }
        else if (f && f.i === last) {
          cur.abc = abc.pts.map(pt); cur.weakC = abc.weakC; tr.phase = 'abc';
          emit('abc-finished', abcSide, cur.abc[2].price);
        } else if (since >= EXPIRE) { emit('impulse-expired', impSide, p5); end(); }
      } else {
        const c = cur.abc[2].price;
        if (u * (bar.c - c) > 0) { emit('abc-invalid', abcSide, c); end(); }
        else if (u * (bar.c - p5) < 0 || since >= EXPIRE) end(); // the drop (rise) resumed past wave 5, or 10 days passed
      }
    }
    tr.lastT = bar.t;
  }
  tr.seen = [...seen];
  return { tracker: tr, events };
}

module.exports = { K, MIN_CORR, FINISH, LOOKBACK, EXPIRE, swings, findImpulse, impulseFinish, findABC, abcFinish, waveStep };
