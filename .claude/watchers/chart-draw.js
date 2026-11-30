'use strict';
// Keeps the coach's floors, ceilings and boxes on the learner's TradingView chart in step with the market map, so the
// lines in the messages are the lines on the chart. It only ever removes shapes it drew itself (their ids live in the
// coach state), never the learner's own drawings, and it holds the shared .tradingview-lock so it cannot collide with
// the pipeline's CDP sweeps of the same chart. It stays on one chart tab (remembered in the state) and skips a redraw,
// rather than hopping tabs, when that tab no longer shows BTCUSDT.P.
const path = require('path');
const ROOT = path.resolve(__dirname, '..', '..');
const CDP = require(path.join(ROOT, 'tradingview-mcp', 'node_modules', 'chrome-remote-interface'));
const { acquireLock, releaseLock } = require(path.join(ROOT, 'scripts', 'lib', 'lock'));

const SYMBOL = 'BINANCE:BTCUSDT.P', PORT = 9222, H = 3_600_000, H6 = 6 * H;
const STYLE = 5; // bump when the look changes, so the next check redraws
const RANGE = 0.022; // lines within 2.2% of price: about what the 1h chart shows
const MERGE = 0.002; // levels closer than 0.2% read as one zone ($117 apart on Nov 11, their labels overlapped). Not wider:
// a zone's label sits at its right end, on the newest candles, so at 0.3% on Nov 22 it ran over them
const NEAR = 0.02; // line labels this close can print on top of each other on a zoomed-out chart
const RED = '#f23645', GREEN = '#22ab94', BLUE = '#2962ff', AMBER = '#f7a600';
const FILL = { [RED]: 'rgba(242, 54, 69, 0.12)', [GREEN]: 'rgba(34, 171, 148, 0.15)', [BLUE]: 'rgba(41, 98, 255, 0.12)', [AMBER]: 'rgba(247, 166, 0, 0.15)' };
const API = 'window.TradingViewApi._activeChartWidgetWV.value()';
const fmt = n => Math.round(n).toLocaleString('en-US');

// What belongs on the chart for this price: each nearby level as a line, close levels merged into a zone, and the box
// price sits in (the nearest floor to the nearest ceiling), drawn from when price entered it. s.closes holds the recent
// 1h [open time, close] pairs that moment is found in
function layout(levels, price, T, s) {
  // The nearest floor and ceiling are the box the map message names, so they are drawn however far away they are
  // (on Nov 21 the floor sat 4.4% below price, outside RANGE, and the chart showed a lone ceiling and no box)
  const edgeLo = levels.filter(([L]) => L < price).at(-1), edgeHi = levels.find(([L]) => L > price), groups = [];
  for (const lv of levels.filter(lv => lv === edgeLo || lv === edgeHi || Math.abs(lv[0] / price - 1) <= RANGE)) {
    const g = groups.at(-1);
    if (g && lv[0] / g.at(-1)[0] - 1 < MERGE) g.push(lv); else groups.push([lv]);
  }
  // Box edges move in 6h steps, so the drawing changes when the map does rather than every hour
  const sec = t => Math.floor(t / 1000), to = sec(Math.ceil((T + H6) / H6) * H6), from = sec(Math.floor(T / H6) * H6 - 24 * H), shapes = [];
  let inside = false;
  for (const g of groups) {
    const lo = g[0][0], hi = g.at(-1)[0], at = lo <= price && price <= hi, ceil = lo > price;
    const color = at ? AMBER : ceil ? RED : GREEN, kind = at ? 'PRICE IS IN' : ceil ? 'CEILING' : 'FLOOR';
    inside ||= at;
    if (g.length === 1) shapes.push({ type: 'line', price: lo, time: sec(T), color, text: `${kind} ${fmt(lo)}  ${g[0][1].replace(/^the /, '')}` });
    else shapes.push({ type: 'box', top: hi, bottom: lo, from, to, color, fill: FILL[color], text: `${kind} ZONE ${fmt(lo)}-${fmt(hi)}`, label: ceil || at ? 'above' : 'below' });
  }
  // Line labels sit at the left edge, on the side away from price: above a ceiling, below a floor. Two close lines on
  // the same side overprinted theirs (60,978 and 61,141 on Nov 21, zoomed out), so the one nearer price flips inward
  const lines = shapes.filter(x => x.type === 'line');
  lines.forEach((x, i) => {
    if (x.color === GREEN) x.label = i > 0 && x.price / lines[i - 1].price - 1 < NEAR ? 'above' : 'below';
    else x.label = lines[i + 1] && lines[i + 1].price / x.price - 1 < NEAR ? 'below' : 'above';
  });
  // Inside a zone the zone itself is where price is; a box drawn around it would cover the zone
  const below = groups.filter(g => g.at(-1)[0] < price), above = groups.filter(g => g[0][0] > price);
  if (!inside && below.length && above.length) {
    const floor = below.at(-1).at(-1)[0], ceil = above[0][0][0], key = `${Math.round(floor)}|${Math.round(ceil)}`;
    if (s.boxKey !== key) {
      // Price entered the box the hour after its last 1h close outside it. When the daily lines move, price is often
      // inside the new box already, and starting the box at the move drew a sliver (7 PM EST, Nov 21). A fake break
      // (1 to 3 closes outside, then back in: the coach's own rule) is the range carrying on, so the box reaches back
      // through it; the 4 AM EST close above 60,978 on Nov 22, undone an hour later, had cut the box to one candle
      const closes = s.closes || [], out = ([, c]) => c < floor || c > ceil;
      let start = closes.length;
      for (;;) {
        while (start > 0 && !out(closes[start - 1])) start--; // back to the start of this run inside the box
        let a = start;
        while (a > 0 && out(closes[a - 1])) a--; // and the run outside before it
        if (a === start || a === 0 || start - a > 3) break; // a real break, or the history runs out: the box starts here
        start = a;
      }
      s.boxKey = key; s.boxSince = closes[start]?.[0] ?? Math.floor(T / H) * H;
    }
    shapes.push({ type: 'box', top: ceil, bottom: floor, from: sec(s.boxSince), to, color: BLUE, fill: FILL[BLUE], text: 'BOX: WAIT', label: 'above' });
  }
  return shapes;
}

const evaluate = async (c, expression) => {
  const r = await c.Runtime.evaluate({ expression, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result?.value ?? null;
};
// Remove the coach's old shapes (only those that still exist) and draw the new ones; returns the new ids.
// A box's text sits outside its edge ('bottom' = above the box, 'top' = below): inside, it ran over the candles price
// was making in the box, and TradingView hides it altogether when the box is thin
const pageScript = (oldIds, shapes) => `(async function () {
  var api = ${API}, old = ${JSON.stringify(oldIds)}, specs = ${JSON.stringify(shapes)}, ids = [];
  var have = api.getAllShapes().map(function (s) { return s.id; });
  old.forEach(function (id) { if (have.indexOf(id) > -1) api.removeEntity(id); });
  for (var i = 0; i < specs.length; i++) {
    var s = specs[i];
    if (s.type === 'line') ids.push(await api.createShape({ time: s.time, price: s.price }, { shape: 'horizontal_line', text: s.text,
      overrides: { linecolor: s.color, linewidth: 2, linestyle: 0, showLabel: true, textcolor: s.color, fontsize: 12, bold: true, horzLabelsAlign: 'left', vertLabelsAlign: s.label === 'below' ? 'top' : 'bottom' } })); // 'bottom' = text above the line
    else ids.push(await api.createMultipointShape([{ time: s.from, price: s.top }, { time: s.to, price: s.bottom }], { shape: 'rectangle', text: s.text,
      overrides: { color: s.color, backgroundColor: s.fill, fillBackground: true, linewidth: 1, extendLeft: false, extendRight: false,
        textColor: s.color, fontSize: 12, bold: true, horzLabelsAlign: 'right', vertLabelsAlign: s.label === 'above' ? 'bottom' : 'top' } }));
  }
  return ids;
})()`;

async function openChart(s) {
  const tabs = (await CDP.List({ host: 'localhost', port: PORT })).filter(t => /tradingview\.com\/chart\//.test(t.url));
  const candidates = s.chart ? tabs.filter(t => t.url.includes(`/chart/${s.chart}/`)) : tabs;
  for (const t of candidates) {
    const c = await CDP({ host: 'localhost', port: PORT, target: t.id });
    try {
      await c.Runtime.enable();
      if (await evaluate(c, `${API}.symbol()`) === SYMBOL) return { c, id: t.url.match(/\/chart\/([^/]+)\//)[1] };
    } catch { /* not a chart page */ }
    await c.close();
  }
  return null;
}

// Redraw only when the picture changed. Returns what happened, for the coach state
async function syncChart(s, levels, price, T) {
  const shapes = layout(levels, price, T, s);
  const key = JSON.stringify([STYLE, ...shapes.map(x => [x.type, x.color, Math.round(x.price ?? x.top), Math.round(x.bottom ?? 0), x.from ?? 0, x.to ?? 0, x.text])]);
  if (s.drawn?.key === key) return 'unchanged';
  const lock = await acquireLock(10_000, 'btc-coach-draw'); // the coach retries next minute, so no long wait here
  if (!lock) return 'tradingview busy';
  let chart = null;
  try {
    chart = await openChart(s);
    if (!chart) return 'no BTCUSDT.P chart';
    s.chart = chart.id;
    s.drawn = { key, ids: await evaluate(chart.c, pageScript(s.drawn?.ids || [], shapes)) };
    return `drew ${shapes.length}`;
  } finally {
    try { await chart?.c.close(); } catch { /* already closed */ }
    releaseLock(lock);
  }
}

// ── 4h wave counts (wave-detect.js), a second shape set with its own ids in s.waves ─────────────────────────────────
// Each turning point gets an arrow marker: TradingView draws its arrow and text a fixed number of pixels from the
// point, so they stay on the candle tip at any zoom. Text shapes, used for the hand-drawn Nov 29 count, sit at a price
// offset that drifts off the point as the chart zooms (checked by screenshots at three zoom levels on 1h and 4h).
// TradingView keeps a shape's time snapped to the chart's timeframe when it was drawn, so points carry the exact 5m
// time of their extreme (x) and a drawing made on a coarser chart is redrawn once the chart is finer, down to 15m.
// A learning label is a dotted level at its "wrong if" price (the wave-5 or C extreme) ending just before that point, with
// the text on the far side: the wave leaves that space empty, and the text shows in full the moment it is drawn. Checked
// against a marker at the confirming candle (overprinted the 1h candles), a level from the confirming candle (cut off by
// the chart's right edge when new) and text stacked under the point (fell off the bottom of the chart).
const STYLE_WAVES = 1;
const ORANGE = '#ff9800', PURPLE = '#e040fb', GREY = '#9598a1', FINEST = 15;
const HAND_DRAWN = ['hAyBWx', 'RLLXvL', '8uamII', 'toUxOW', 'qCB0jZ', 'UHzhWz', '2q4Gfq', 'uAPX9R', 'hfmlY9', 'SICIbn',
  'LHRKQU', 'Pd9tj6', 'iJQngl', 'g5nSA2', 'mMPkRO', 'Om7RQl']; // the waves drawn by hand on Nov 29, replaced by these

// Lines between the turning points, 1-5 and A-B-C marks (highs from above, lows from below), and one learning label
// per finish, at the price that would prove it wrong: BUY or SELL only when wave-odds.json's measured record earns it,
// else PRACTICE; a count that failed keeps its label in place, greyed as INVALID
function layoutWaves(structures, cells) {
  const sec = ms => Math.floor(ms / 1000), shapes = [];
  for (const s of structures) {
    const u = s.dir === 'down' ? 1 : -1, pts = [...s.imp, ...(s.abc || [])], at = p => ({ time: sec(p.x ?? p.t), price: p.price });
    pts.forEach((p, k) => {
      if (k > 0) shapes.push({ type: 'line', from: at(pts[k - 1]), to: at(p), color: k <= 5 ? ORANGE : PURPLE });
      // In a drop P0 is a high and the ends alternate; the A-B-C continues the alternation from P5
      if (k > 0) shapes.push({ type: 'mark', ...at(p), text: k <= 5 ? String(k) : 'ABC'[k - 6], color: k <= 5 ? ORANGE : PURPLE, above: (k % 2 === 0) === (u > 0) });
    });
    for (const ev of s.events.filter(e => e.type.endsWith('-finished'))) {
      const abc = ev.type === 'abc-finished', type = abc ? `abc-after-${s.dir}` : `impulse-${s.dir}`, long = ev.side === 'BUY';
      const failed = s.events.some(e => e.type === (abc ? 'abc-invalid' : 'impulse-invalid'));
      const earned = (cells || []).find(c => c.type === type)?.label === ev.side;
      const text = failed ? 'INVALID' : `${earned ? '' : 'PRACTICE: '}${ev.side}\nwrong ${long ? 'under' : 'over'} ${fmt(ev.wrongIf)}`;
      const end = at(abc ? s.abc[2] : s.imp[5]).time - 8 * 3600;
      shapes.push({ type: 'level', from: { time: end - 2 * 86400, price: ev.wrongIf }, to: { time: end, price: ev.wrongIf }, text, above: !long,
        color: failed || !earned ? GREY : long ? GREEN : RED });
    }
  }
  return shapes;
}

// The exact 5m time of each turning point's extreme inside its 4h candle, cached by point
async function exactTimes(structures, cache) {
  for (const p of structures.flatMap(s => [...s.imp, ...(s.abc || [])])) {
    const k = `${p.t}|${p.price}`;
    if (!(k in cache)) {
      const r = await fetch(`https://fapi.binance.com/fapi/v1/klines?symbol=BTCUSDT&interval=5m&limit=48&startTime=${p.t}`);
      if (!r.ok) throw new Error(`binance 5m http ${r.status}`);
      cache[k] = +((await r.json()).find(b => +b[2] === p.price || +b[3] === p.price)?.[0] ?? p.t);
    }
    p.x = cache[k];
  }
}

const wavesScript = (oldIds, shapes) => `(async function () {
  var api = ${API}, old = ${JSON.stringify(oldIds)}, specs = ${JSON.stringify(shapes)}, ids = [];
  var have = api.getAllShapes().map(function (s) { return s.id; });
  old.forEach(function (id) { if (have.indexOf(id) > -1) api.removeEntity(id); });
  for (var i = 0; i < specs.length; i++) {
    var s = specs[i];
    if (s.type === 'line') ids.push(await api.createMultipointShape([s.from, s.to], { shape: 'trend_line', lock: true,
      overrides: { linecolor: s.color, linewidth: 2, linestyle: 0, extendLeft: false, extendRight: false, showLabel: false } }));
    // A level's text ends at the line's right end; vertLabelsAlign 'bottom' puts it above the line, 'top' below
    else if (s.type === 'level') ids.push(await api.createMultipointShape([s.from, s.to], { shape: 'trend_line', text: s.text, lock: true,
      overrides: { linecolor: s.color, linewidth: 2, linestyle: 2, extendLeft: false, extendRight: false, showLabel: true, textcolor: s.color,
        fontsize: 13, bold: true, horzLabelsAlign: 'right', vertLabelsAlign: s.above ? 'bottom' : 'top' } }));
    else ids.push(await api.createShape({ time: s.time, price: s.price }, { shape: s.above ? 'arrow_down' : 'arrow_up', text: s.text, lock: true,
      overrides: { color: s.color, arrowColor: s.color, fontsize: 13, bold: true, showLabel: true } }));
  }
  return ids;
})()`;
const minutes = res => /^\d+$/.test(res) ? +res : /^\d*D$/.test(res) ? 1440 * (+res.slice(0, -1) || 1) : 10080; // '60', '1D', 'W'

// Redraw the waves when the picture changed, or when the chart is now finer than the timeframe they were drawn on.
// ws is the coach's s.waves; returns what happened, for its status
async function syncWaves(ws, structures, cells) {
  await exactTimes(structures, ws.exact ??= {});
  const shapes = layoutWaves(structures, cells), key = JSON.stringify([STYLE_WAVES, shapes]);
  if (ws.key === key && (ws.res ?? Infinity) <= FINEST) return 'unchanged';
  const lock = await acquireLock(10_000, 'btc-coach-waves');
  if (!lock) return 'tradingview busy';
  let chart = null;
  try {
    chart = await openChart(ws);
    if (!chart) return 'no BTCUSDT.P chart';
    ws.chart = chart.id;
    const res = minutes(await evaluate(chart.c, `${API}.resolution()`));
    if (ws.key === key && res >= ws.res) return 'unchanged';
    const old = [...(ws.ids || []), ...(ws.handRemoved ? [] : HAND_DRAWN)];
    Object.assign(ws, { key, res, ids: await evaluate(chart.c, wavesScript(old, shapes)), handRemoved: true });
    return `drew ${shapes.length}`;
  } finally {
    try { await chart?.c.close(); } catch { /* already closed */ }
    releaseLock(lock);
  }
}

module.exports = { syncChart, layout, layoutWaves, syncWaves, exactTimes, minutes };
