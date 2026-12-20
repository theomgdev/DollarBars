/** Where the best fixed fraction of a 90-day stretch landed, across markets, in the training years only. */
import { loadSeries, symbols } from './data';
import { simulate } from './metrics';
const dir = process.argv[2] ?? '/home/claude/data';
const DAY = 86_400_000;
const hist = new Array(11).fill(0);
for (const sym of symbols(dir)) for (const s of loadSeries(dir, sym, 'dollar')) {
  const bars = s.bars;
  const logs = Array.from({ length: 11 }, (_, k) => simulate(bars, new Float64Array(bars.length).fill(k / 10), 0.001).logG);
  for (let start = Date.UTC(2020, 2, 1); start + 90 * DAY <= Date.UTC(2023, 0, 1); start += 30 * DAY) {
    const i0 = bars.findIndex((b) => b.time >= start);
    if (i0 < 0) continue;
    let i1 = i0;
    while (i1 < bars.length && bars[i1].time < start + 90 * DAY) i1 += 1;
    if (i1 - i0 < 1000) continue;
    let best = 0, bestG = -Infinity;
    for (let k = 0; k <= 10; k += 1) {
      let g = 0;
      for (let t = i0 + 1; t < i1; t += 1) g += logs[k][t];
      if (g > bestG) { bestG = g; best = k; }
    }
    hist[best] += 1;
  }
}
const total = hist.reduce((a, b) => a + b, 0);
console.log(JSON.stringify(hist.map((h) => +(h / total).toFixed(3))), total);
