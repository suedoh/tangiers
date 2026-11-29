#!/usr/bin/env node
'use strict';

/**
 * scripts/research/wave-odds-test.js - when the coach's 4h Elliott Wave detector says a 5-wave move or the A-B-C after
 * it has finished, how often was the textbook right on BTC 2021-2026?
 *
 * The coach (.claude/watchers/btc-coach.js) prints each wave label's record from this test's output
 * (notes/journal/wave-odds.json), and a label reads BUY or SELL only when this record earns it; otherwise PRACTICE.
 * Spec: docs/superpowers/specs/2026-11-29-wave-detector-design.md.
 *
 * Pre-registered 2026-11-29, written before any result was seen:
 *   detector  .claude/watchers/wave-detect.js waveStep, walked one closed 4h bar at a time over every Binance BTCUSDT
 *             perp 4h bar since 2021-01-01, exactly as the live coach runs it (K 3, corrections >= 23.6%, finished =
 *             a close back >= 38.2% of the last leg, 300-bar window, 60-bar expiry).
 *   trades    one per impulse-finished and abc-finished event. Entry at the close of the bar that reported it. Stop
 *             0.05% past the "wrong if" price (wave-5 extreme for a 5-wave label, C for an A-B-C label). Target: 50%
 *             of the whole 5-wave move back from wave 5 (5-wave labels); the wave-5 extreme (A-B-C labels). 10-day
 *             limit, then out at the close. Resolved on 1h bars, stop first when one bar holds both. Fees 0.16%
 *             round trip. An event whose entry is already past its target makes no trade (counted as skipped).
 *   types     impulse-down (BUY), impulse-up (SELL), abc-after-down (SELL), abc-after-up (BUY).
 *   samples   in-sample fired before 2025-01-01, out-of-sample 2025-01-01 to now.
 *   stats     n; +1R before -1R (Wilson 95%); target-hit rate; mean R after fees with a day-clustered bootstrap 95%
 *             interval and a one-sided p (share of bootstrap means <= 0); mean R before fees. Benjamini-Hochberg FDR at
 *             q = 0.10 across the four out-of-sample p-values.
 *   label     BUY/SELL (the type's side) only if out-of-sample mean R > 0, out-of-sample n >= 30 and the FDR pass;
 *             else PRACTICE.
 *
 * Usage: node scripts/research/wave-odds-test.js [--refresh]
 */
const fs = require('fs');
const path = require('path');
const { ROOT } = require('../lib/env');
const { wilson, makeRng, bhFDR, TAKER } = require('../audit/falsification');
const W = require('../../.claude/watchers/wave-detect');

const H = 3_600_000, DAY = 86_400_000, START = Date.UTC(2021, 0, 1), OOS = Date.UTC(2025, 0, 1);
const PAD = 0.0005, COST = 2 * (TAKER + 0.0002), LIMIT = 10 * DAY, B = 10_000;
const OUT = path.join(ROOT, 'notes', 'journal', 'wave-odds.json');
const SIDE = { 'impulse-down': 'BUY', 'impulse-up': 'SELL', 'abc-after-down': 'SELL', 'abc-after-up': 'BUY' };

async function klines(interval, file) {
  const f = path.join(ROOT, '.market-data-cache', file);
  if (!process.argv.includes('--refresh') && fs.existsSync(f)) return JSON.parse(fs.readFileSync(f, 'utf8'));
  const out = [];
  for (let from = START; ;) {
    const r = await fetch(`https://fapi.binance.com/fapi/v1/klines?symbol=BTCUSDT&interval=${interval}&limit=1500&startTime=${from}`);
    if (!r.ok) throw new Error(`binance ${interval} http ${r.status}`);
    const k = await r.json();
    out.push(...k.map(x => ({ t: +x[0], o: +x[1], h: +x[2], l: +x[3], c: +x[4], ct: +x[6] + 1 })));
    if (k.length < 1500) break;
    from = +k.at(-1)[0] + 1;
  }
  const closed = out.filter(b => b.ct <= Date.now());
  fs.writeFileSync(f, JSON.stringify(closed));
  return closed;
}

// One hypothetical trade per finished event, walked on 1h bars from the entry close
function trade(ev, h1, at) {
  const long = ev.side === 'BUY', entry = ev.at.close, stop = ev.wrongIf * (long ? 1 - PAD : 1 + PAD);
  const p0 = ev.imp[0].price, p5 = ev.imp[5].price;
  const target = ev.type === 'impulse-finished' ? p5 + 0.5 * (p0 - p5) : p5, risk = Math.abs(entry - stop);
  if ((long ? target - entry : entry - target) <= 0) return null;
  const one = long ? entry + risk : entry - risk;
  let oneR = null, exit = null, how = 'time', exitT = null;
  for (let k = at(ev.at.ct); k < h1.length && h1[k].t < ev.at.ct + LIMIT; k++) {
    const b = h1[k], hitStop = long ? b.l <= stop : b.h >= stop;
    if (oneR === null) oneR = hitStop ? 0 : (long ? b.h >= one : b.l <= one) ? 1 : null;
    if (hitStop) { exit = stop; how = 'stop'; exitT = b.t; break; }
    if (long ? b.h >= target : b.l <= target) { exit = target; how = 'target'; exitT = b.t; break; }
    exit = b.c; exitT = b.t;
  }
  // Neither stop nor target, and the 1h data ends before the 10 days do: still open, not a time exit
  if (exit === null || (how === 'time' && exitT + H < ev.at.ct + LIMIT)) return { open: true };
  const grossR = (long ? exit - entry : entry - exit) / risk;
  return { T: ev.at.ct, entry, stop, target, exit, exitT, how, oneR: oneR ?? 0, grossR, netR: grossR - entry * COST / risk };
}

const rng = makeRng(11);
function stats(rows) {
  if (rows.length < 2) return { n: rows.length };
  const m = new Map();
  for (const r of rows) { const d = Math.floor(r.T / DAY); (m.get(d) || m.set(d, []).get(d)).push(r.netR); }
  const days = [...m.values()], means = [];
  for (let b = 0; b < B; b++) { let s = 0, n = 0; for (let k = 0; k < days.length; k++) { const d = days[(rng() * days.length) | 0]; for (const v of d) { s += v; n++; } } means.push(s / n); }
  means.sort((a, b) => a - b);
  const [oneR, oneRlo, oneRhi] = wilson(rows.filter(r => r.oneR === 1).length, rows.length);
  return { n: rows.length, oneR, oneRlo, oneRhi, win: rows.filter(r => r.how === 'target').length / rows.length,
    meanR: rows.reduce((a, r) => a + r.netR, 0) / rows.length, meanLo: means[(0.025 * B) | 0], meanHi: means[(0.975 * B) | 0],
    grossR: rows.reduce((a, r) => a + r.grossR, 0) / rows.length, p: (means.filter(x => x <= 0).length + 1) / (B + 1) };
}

async function main() {
  const [h4, h1] = [await klines('4h', 'wave-4h.json'), await klines('1h', 'wave-1h.json')];
  const at = (() => { const idx = new Map(h1.map((b, i) => [b.t, i])); return t => idx.get(Math.ceil(t / H) * H) ?? h1.length; })();
  const t0 = Date.now(), { events } = W.waveStep(h4, undefined, Date.now());
  console.log(`${h4.length} 4h bars, ${h1.length} 1h bars, ${events.length} events in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  const est = t => new Date(t).toLocaleString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric' });
  for (const e of events.filter(e => e.at.t >= Date.UTC(2026, 10, 1))) console.log(`  ${est(e.at.t)} EST  ${e.type} ${e.side} wrong if ${e.wrongIf}`);

  const rows = {}, skipped = {}, open = {};
  for (const ev of events.filter(e => e.type.endsWith('-finished'))) {
    const type = ev.type === 'impulse-finished' ? `impulse-${ev.dir}` : `abc-after-${ev.dir}`, r = trade(ev, h1, at);
    if (!r) skipped[type] = (skipped[type] || 0) + 1;
    else if (r.open) open[type] = (open[type] || 0) + 1;
    else (rows[type] ||= []).push(r);
  }
  const cells = Object.keys(SIDE).map(type => {
    const all = rows[type] || [];
    return { type, skipped: skipped[type] || 0, open: open[type] || 0, is: stats(all.filter(r => r.T < OOS)), oos: stats(all.filter(r => r.T >= OOS)) };
  });
  const pass = bhFDR(cells.map(c => c.oos.p ?? 1), 0.10);
  cells.forEach((c, i) => { c.fdr = !!pass[i]; c.label = c.fdr && (c.oos.meanR ?? -1) > 0 && (c.oos.n ?? 0) >= 30 ? SIDE[c.type] : 'PRACTICE'; });

  const f = (x, d = 2) => x === undefined || x === null ? '-' : (x >= 0 ? '+' : '') + x.toFixed(d), pc = x => x === undefined ? '-' : `${Math.round(x * 100)}%`;
  console.log('\ntype            sample  n    +1R first      target  mean R after fees (95%)   before fees  p      label');
  for (const c of cells) for (const [name, s] of [['2021-24', c.is], ['2025-26', c.oos]]) {
    console.log(`${c.type.padEnd(16)}${name}  ${String(s.n).padEnd(4)} ${pc(s.oneR).padStart(4)} (${pc(s.oneRlo)}-${pc(s.oneRhi)})`.padEnd(48) +
      `${pc(s.win).padStart(5)}   ${f(s.meanR)} (${f(s.meanLo)} to ${f(s.meanHi)})`.padEnd(36) + `${f(s.grossR).padStart(6)}     ${s.p ? s.p.toFixed(3) : '-'}  ${name === '2025-26' ? c.label : ''}`);
  }
  console.log(`skipped (entry past target): ${JSON.stringify(skipped)}; still open: ${JSON.stringify(open)}`);
  fs.writeFileSync(OUT, JSON.stringify({ generatedAt: new Date().toISOString(), dataEnd: h4.at(-1).ct,
    rules: { K: W.K, MIN_CORR: W.MIN_CORR, FINISH: W.FINISH, LOOKBACK: W.LOOKBACK, EXPIRE: W.EXPIRE }, cells }, null, 2));
  console.log(`wrote ${path.relative(ROOT, OUT)}`);
}

if (require.main === module) main().catch(e => { console.error('wave-odds-test failed:', e.stack || e.message); process.exit(1); });
