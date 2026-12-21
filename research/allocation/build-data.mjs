// Builds causal dollar bars (adaptive threshold, ~48 a day) with taker-buy turnover and trade counts from Binance 1m kline zips.
// Usage: node research/allocation/build-data.mjs <folder with SYMBOL-1m-YYYY-MM.zip files> <SYMBOL> <out folder>
// The zips come from https://data.binance.vision/data/spot/monthly/klines/<SYMBOL>/1m/ (needs the unzip command).
import { spawnSync } from 'node:child_process';
import { readdirSync, writeFileSync, mkdirSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
const [,, dir, sym, out] = process.argv;
const BARS_PER_DAY = 48;
const files = readdirSync(dir).filter(f => f.startsWith(sym + '-1m-') && f.endsWith('.zip')).sort();
const dollar = ['t,o,h,l,c,qv,min,thr,tbq,n'];
const timeb = ['t,o,h,l,c,qv'];
const dayVols = []; let dayKey = -1, dayVol = 0;
let thr = NaN; let a = null; let tb = null; let lastT = 0; let n = 0;
const f6 = x => +x.toPrecision(8);
function emitDollar(){ dollar.push([a.t, f6(a.o), f6(a.h), f6(a.l), f6(a.c), Math.round(a.qv), a.m, Math.round(thr), Math.round(a.tbq), a.n].join(',')); a = null; }
function emitTime(){ timeb.push([tb.t, f6(tb.o), f6(tb.h), f6(tb.l), f6(tb.c), Math.round(tb.qv)].join(',')); tb = null; }
for (const f of files) {
  const r = spawnSync('unzip', ['-p', `${dir}/${f}`], { maxBuffer: 1 << 30 });
  const lines = r.stdout.toString().split('\n');
  for (const line of lines) {
    const p = line.split(',');
    if (p.length < 8) continue;
    let t = Number(p[0]); if (!Number.isFinite(t)) continue;
    if (t > 1e14) t = Math.floor(t / 1000);
    if (t <= lastT) continue; lastT = t;
    const o = +p[1], h = +p[2], l = +p[3], c = +p[4], qv = +p[7]; const nt = +p[8] || 0; const tbq = +p[10] || 0;
    if (!(o > 0 && h > 0 && l > 0 && c > 0) || !(qv >= 0)) continue;
    n++;
    const d = Math.floor(t / 86400000);
    if (d !== dayKey) {
      if (dayKey >= 0) dayVols.push(dayVol);
      dayKey = d; dayVol = 0;
      const w = dayVols.slice(-30);
      if (w.length >= 7) thr = w.reduce((x, y) => x + y, 0) / w.length / BARS_PER_DAY;
    }
    dayVol += qv;
    // time bars (30m)
    const slot = Math.floor(t / 1800000) * 1800000;
    if (tb && tb.t !== slot) emitTime();
    if (!tb) tb = { t: slot, o, h, l, c, qv }; else { tb.h = Math.max(tb.h, h); tb.l = Math.min(tb.l, l); tb.c = c; tb.qv += qv; }
    if (!Number.isFinite(thr)) continue; // warm-up: no dollar bars until a threshold exists
    if (!a) a = { t, o, h, l, c, qv, m: 1, tbq, n: nt }; else { a.h = Math.max(a.h, h); a.l = Math.min(a.l, l); a.c = c; a.qv += qv; a.m++; a.t = t; a.tbq += tbq; a.n += nt; }
    if (a.qv >= thr) emitDollar();
  }
}
if (tb) emitTime();
mkdirSync(out, { recursive: true });
const packed = gzipSync(dollar.join('\n'));
// Round 2 reads dollar48f (with tbq and n); round 1 reads dollar48 (extra columns are ignored) and time30.
writeFileSync(`${out}/${sym}.dollar48f.csv.gz`, packed);
writeFileSync(`${out}/${sym}.dollar48.csv.gz`, packed);
writeFileSync(`${out}/${sym}.time30.csv.gz`, gzipSync(timeb.join('\n')));
console.log(sym, 'minutes', n, 'dollarBars', dollar.length - 1, 'timeBars', timeb.length - 1);
