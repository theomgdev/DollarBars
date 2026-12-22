/**
 * The bundled "Unpaid move fade" strategy, run on the research data: long when the unpaid part of the
 * last 96 candles' move is unusually negative (z < -1.5 over 500 candles), out when z > 0.
 * Fills at the next candle's open, 10 bp fee + 2 bp slippage per side. Compared with holding the
 * same share of time in the market at random (exposure-matched buy and hold).
 */
import { FlowSplitter } from '../../src/domain/orderFlow';
import { load, markets, name, segments, mean, SPLIT } from './common';

const COST = 0.0012;
const L = 96, Z = 500;
const SIGNALS = ['unpaid', 'move'] as const;
const rows: Record<string, number[]> = {};
for (const file of markets(process.argv[2])) {
  for (const seg of segments(load(file))) {
    for (const signal of SIGNALS) {
    const sp = new FlowSplitter(2000, 500, 200);
    const ring: number[] = [];
    let acc = 0;
    const zr: number[] = [];
    let zs1 = 0, zs2 = 0;
    const zs: number[] = [];
    for (const b of seg) {
      const part = sp.push({ open: b.open, close: b.close, quoteVolume: b.quote, buyQuoteVolume: b.buy });
      if (!part) { zs.push(NaN); continue; }
      const x = signal === 'unpaid' ? part.unpaid : part.move;
      ring.push(x); acc += x;
      if (ring.length > L) acc -= ring.shift()!;
      if (ring.length < L) { zs.push(NaN); continue; }
      zr.push(acc); zs1 += acc; zs2 += acc * acc;
      if (zr.length > Z) { const o = zr.shift()!; zs1 -= o; zs2 -= o * o; }
      if (zr.length < Z) { zs.push(NaN); continue; }
      const m = zs1 / Z, v = Math.max(zs2 / Z - m * m, 1e-18);
      zs.push((acc - m) / Math.sqrt(v));
    }
    for (const period of ['train', 'test'] as const) {
      let pos = 0, logG = 0, held = 0, n = 0, bh = 0, t0 = NaN, t1 = NaN;
      for (let i = 0; i < seg.length - 1; i += 1) {
        if ((seg[i].time < SPLIT) !== (period === 'train')) continue;
        if (!Number.isFinite(t0)) t0 = seg[i].time;
        t1 = seg[i].time;
        const z = zs[i];
        let want = pos;
        if (Number.isFinite(z)) { if (z < -1.5) want = 1; else if (z > 0) want = 0; } else want = 0;
        const r = Math.log(seg[i + 1].close / seg[i + 1].open);
        const gap = Math.log(seg[i + 1].open / seg[i].close);
        logG += pos * gap;
        if (want !== pos) logG += Math.log(1 - COST);
        pos = want;
        logG += pos * r;
        held += pos; n += 1; bh += gap + r;
      }
      if (n < 1000) continue;
      const years = (t1 - t0) / 86_400_000 / 365.25;
      const ex = held / n;
      (rows[`${period} ${signal} excess`] ??= []).push((logG - ex * bh) / years);
      (rows[`${period} ${signal} exposure`] ??= []).push(ex);
    }
    }
  }
  process.stderr.write(name(file) + ' ');
}
console.log();
for (const [k, xs] of Object.entries(rows)) console.log(k.padEnd(28), mean(xs).toFixed(3), `${xs.filter((x) => x > 0).length}/${xs.length}`);
