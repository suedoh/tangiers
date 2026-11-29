# Coach chart drawing fixes (Nov 21-23, committed 2026-11-29)

Three things the coach drew wrong on the learner's chart, found by screenshot.

1. **Missing box (Nov 21).** Only levels within 2.2% of price were drawn. The floor sat 4.4% below, so the chart
   showed a lone ceiling and no box, while the map message named both. Fix: the nearest floor and ceiling are always
   drawn, however far away.
2. **Sliver box (Nov 21-22).** The box started at the hour the daily lines moved, which was often after price had
   entered it. Then a 1h close above 60,978 at 4 AM EST on Nov 22, undone an hour later, cut the box to one candle.
   Fix: `drawChart` keeps the last 72 1h closes; the box starts after the last real break, and reaches back through
   fake breaks (1 to 3 closes outside, then back in - the coach's own rule).
3. **Overprinted labels (Nov 21-22).** Line labels sat above every line, so close lines printed on top of each other.
   Box text sat inside the box, over the candles, and vanished on thin boxes. Fix: line labels go on the side away
   from price (above a ceiling, below a floor), and the nearer of two close lines flips inward (`NEAR = 2%`). Box
   text sits outside the box edge. `MERGE` stays 0.2%: at 0.3% a zone label ran over the newest candles.

`STYLE` went 2 -> 5, so the next check redraws. Checked by screenshots of the live chart after each fix (Nov 21-23).
