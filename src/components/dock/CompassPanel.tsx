import { useMemo, useState } from 'react';
import type { Instrument } from '../../domain/types';
import type { ProviderSettings } from '../../data/providers/types';
import { quoteKey } from '../../data/priceHub';
import { readBasket, type BasketReading } from '../../domain/basket';
import { TempoCompass, type TempoPoint } from '../../domain/allocation';
import { formatPercent } from '../../domain/format';
import { useCompareCandles } from '../../hooks/useCompare';
import { useStore } from '../../state/store';
import { activeList, watchlists } from '../../state/watchlist';
import { runtimes, workspace } from '../../state/workspace';

interface CompassPanelProps {
  settings: ProviderSettings;
  onOpenMarket: (instrument: Instrument) => void;
}

const MAX_OTHERS = 7;
const COLORS = ['#2fa38b', '#4a90d9', '#d9a21b', '#b06ad0', '#e2694f', '#d45d93', '#7a9a2e', '#8c939c'];
function tempoWords(z: number): string {
  if (z > 1.5) return 'much faster than usual (money is rushing in)';
  if (z > 0.4) return 'faster than usual';
  if (z < -1.5) return 'much slower than usual (money is drying up)';
  if (z < -0.4) return 'slower than usual';
  return 'at their usual pace';
}

const pct = (value: number | undefined) => (value === undefined || !Number.isFinite(value) ? '—' : `${Math.round(value * 100)}%`);

/** A half dial: the needle is the share to hold, the arc around it how much the rules disagree. */
function Dial({ value, ghost, best }: { value: number; ghost?: number; best?: number }) {
  const low = Math.min(0.5, value);
  const high = Math.max(0.5, value);
  const r = 64;
  const cx = 80;
  const cy = 76;
  const at = (f: number) => {
    const a = Math.PI * (1 - Math.min(1, Math.max(0, f)));
    return [cx + r * Math.cos(a), cy - r * Math.sin(a)];
  };
  const arc = (from: number, to: number, radius = r) => {
    const [x1, y1] = at(from).map((v, i) => (i ? cy - ((cy - v) * radius) / r : cx + ((v - cx) * radius) / r));
    const [x2, y2] = at(to).map((v, i) => (i ? cy - ((cy - v) * radius) / r : cx + ((v - cx) * radius) / r));
    return `M${x1.toFixed(2)} ${y1.toFixed(2)} A${radius} ${radius} 0 0 1 ${x2.toFixed(2)} ${y2.toFixed(2)}`;
  };
  const [nx, ny] = at(value);
  const [bx, by] = best === undefined ? [NaN, NaN] : at(best);
  const [gx, gy] = ghost === undefined ? [NaN, NaN] : at(ghost);
  return (
    <svg className="compass-dial" viewBox="0 0 160 92" role="img" aria-label={`Hold ${Math.round(value * 100)} percent`}>
      <path d={arc(0, 1)} className="dial-track" />
      {high - low > 0.005 && <path d={arc(low, high)} className="dial-band" />}
      {[0, 0.25, 0.5, 0.75, 1].map((tick) => {
        const [x, y] = at(tick);
        const [x2, y2] = [cx + ((x - cx) * 0.86), cy - ((cy - y) * 0.86)];
        return <line key={tick} x1={x} y1={y} x2={x2} y2={y2} className="dial-tick" />;
      })}
      {Number.isFinite(gx) && <line x1={cx} y1={cy} x2={gx} y2={gy} className="dial-ghost" />}
      {Number.isFinite(bx) && <circle cx={bx} cy={by} r="3.2" className="dial-best" />}
      <line x1={cx} y1={cy} x2={nx} y2={ny} className="dial-needle" />
      <circle cx={cx} cy={cy} r="3.5" className="dial-hub" />
      <text x={cx - r} y={cy + 13} className="dial-label" textAnchor="middle">0</text>
      <text x={cx + r} y={cy + 13} className="dial-label" textAnchor="middle">100</text>
    </svg>
  );
}

/** The money clock's heartbeat over the window (grey: how fast candles fill) and the share held (green). */
function Heartbeat({ points }: { points: Array<TempoPoint | undefined> }) {
  const width = 300;
  const height = 54;
  const list = points.filter((p): p is TempoPoint => !!p);
  if (list.length < 10) return null;
  const step = Math.max(1, Math.floor(list.length / 240));
  const pick = list.filter((_, i) => i % step === 0);
  const x = (i: number) => (i / (pick.length - 1)) * width;
  const yTempo = (t: number) => height / 2 - (Math.max(-3, Math.min(3, t)) / 3) * (height / 2 - 2);
  const yHold = (f: number) => height - f * height;
  const tempoPath = pick.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${yTempo(p.tempo).toFixed(1)}`).join('');
  const holdPath = pick.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${yHold(p.held).toFixed(1)}`).join('');
  return (
    <svg className="compass-beat" viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" aria-hidden="true">
      <line x1="0" x2={width} y1={height / 2} y2={height / 2} className="stack-mid" />
      <path d={tempoPath} className="beat-tempo" />
      <path d={holdPath} className="beat-hold" />
    </svg>
  );
}

/** Weights over the window, stacked, with cash as the empty space on top. */
function Stack({ reading, colors }: { reading: BasketReading; colors: string[] }) {
  const width = 300;
  const height = 64;
  const n = reading.times.length;
  if (n < 2) return null;
  const step = Math.max(1, Math.floor(n / 240));
  const idx: number[] = [];
  for (let i = 0; i < n; i += step) idx.push(i);
  if (idx[idx.length - 1] !== n - 1) idx.push(n - 1);
  const x = (k: number) => (k / (idx.length - 1)) * width;
  const base = idx.map(() => 0);
  const paths = reading.history.map((series, m) => {
    const lower = [...base];
    const upper = idx.map((i, k) => {
      const v = Number.isFinite(series[i]) ? series[i] : 0;
      base[k] += v;
      return base[k];
    });
    const top = upper.map((v, k) => `${x(k).toFixed(1)},${(height - v * height).toFixed(1)}`).join(' L');
    const bottom = lower.map((v, k) => `${x(k).toFixed(1)},${(height - v * height).toFixed(1)}`).reverse().join(' L');
    return <path key={m} d={`M${top} L${bottom} Z`} fill={colors[m]} opacity={0.82} />;
  });
  return (
    <svg className="compass-stack" viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" aria-hidden="true">
      <line x1="0" x2={width} y1={height / 2} y2={height / 2} className="stack-mid" />
      {paths}
    </svg>
  );
}

/**
 * Growth Compass for a basket: the chart's market and up to seven from the watchlist, read on
 * the chart's own dollar clock. Shows the weights with the best long-run growth found so far,
 * each market's reading on its own, and how the weights moved over the window.
 */
export default function CompassPanel({ settings, onOpenMarket }: CompassPanelProps) {
  const active = useStore(workspace, (ws) => ws.active);
  const runtime = useStore(runtimes, (all) => all[active]);
  const lists = useStore(watchlists);
  const [skipped, setSkipped] = useState<string[]>([]);
  const self = runtime?.instrument;
  const selfKey = self ? quoteKey(self) : '';
  const pool = useMemo(
    () => activeList(lists).items.filter((item) => quoteKey(item) !== selfKey).slice(0, MAX_OTHERS),
    [lists, selfKey],
  );
  const others = useMemo(() => pool.filter((item) => !skipped.includes(quoteKey(item))), [pool, skipped]);
  const windowDays = runtime?.windowDays ?? 7;
  const loaded = useCompareCandles(others, windowDays, settings);

  const reading = useMemo(() => {
    if (!runtime || runtime.phase !== 'ready' || !runtime.bars.length) return undefined;
    const markets = [
      { key: selfKey, candles: runtime.candles },
      ...others.map((item) => ({ key: quoteKey(item), candles: loaded[quoteKey(item)]?.candles ?? [] })),
    ];
    try {
      return readBasket(runtime.bars, markets, { multiplier: runtime.multiplier });
    } catch {
      return undefined;
    }
  }, [runtime, others, loaded, selfKey]);

  const tempoPoints = useMemo(() => {
    if (!runtime || runtime.phase !== 'ready') return [];
    const done = runtime.bars.filter((bar) => bar.isComplete);
    if (done.length < 2) return [];
    const span = done[done.length - 1].endTime - done[0].startTime;
    const engine = new TempoCompass({ barsPerDay: span > 0 ? (done.length * 86_400_000) / span : 24 });
    return done.map((bar) => engine.push({ time: bar.endTime, open: bar.open, high: bar.high, low: bar.low, close: bar.close, minutes: Math.max(1, bar.minuteCount) }));
  }, [runtime]);

  if (!runtime || !self) return <p className="dock-empty">The chart is still starting.</p>;
  const names = [self, ...others];
  const latest = reading?.latest;
  const own = reading?.markets[0]?.alone;
  const lean = tempoPoints.at(-1);
  const invested = latest ? 1 - latest.cash : undefined;
  const leader = latest?.leader.replace(/#(\d+)/, (_, i) => names[Number(i)]?.base ?? '?').replace('own compass', 'at its own reading');
  const waiting = others.filter((item) => !loaded[quoteKey(item)]);

  return (
    <div className="ticket compass">
      <section className="compass-hero" aria-label={`${self.base} on its own`}>
        <div>
          <span className="compass-kicker">{self.base} on its own</span>
          <strong className="compass-big">{lean ? pct(lean.held) : '…'}</strong>
          <small>
            {!lean
              ? runtime.phase !== 'ready' ? 'Reading the chart’s history…' : 'Warming up: the compass needs a few dozen candles.'
              : !lean.leaning
                ? `of your money, the rest in cash. It holds 50% until it has seen 20 days of candles; this chart has ${windowDays}.`
                : `of your money, the rest in cash. Candles are filling ${tempoWords(lean.tempo)}, so it ${lean.fraction > 0.505 ? 'leans in' : lean.fraction < 0.495 ? 'leans out' : 'stays at half'}.`}
            {own ? ` Universal reading ${pct(own.fraction)}; best fixed share of the window ${pct(own.bestFixed)}.` : ''}
          </small>
        </div>
        {lean && <Dial value={lean.held} ghost={own?.fraction} best={own?.bestFixed} />}
      </section>
      {tempoPoints.length > 0 && (
        <section aria-label="Heartbeat">
          <div className="compass-row-head"><span>Money clock</span><b>grey: fill speed · green: share held</b></div>
          <Heartbeat points={tempoPoints} />
        </section>
      )}

      {windowDays < 30 && (
        <div className="news-warn soft">
          <b>Reading {windowDays} {windowDays === 1 ? 'day' : 'days'} of history.</b>
          <span>The compass learns from what the chart has loaded. Press 5 for 90 days for a settled reading.</span>
        </div>
      )}

      <section aria-label="Basket">
        <div className="compass-row-head">
          <span>Basket</span>
          <b>{invested === undefined ? '…' : `${pct(invested)} in markets · ${pct(latest!.cash)} cash`}</b>
        </div>
        <ul className="compass-list">
          {names.map((item, m) => {
            const key = quoteKey(item);
            const weight = latest?.weights[m];
            const market = reading?.markets[m];
            return (
              <li key={key}>
                <i className="swatch" style={{ background: COLORS[m % COLORS.length] }} />
                <button type="button" className="compass-name" onClick={() => onOpenMarket(item)} title={`Open ${item.base} on the chart`}>
                  <b>{item.base}</b>
                  <small>{market?.alone ? `alone ${pct(market.alone.held)}` : m && !loaded[key] ? 'loading…' : loaded[key]?.error ? 'no data' : '—'}</small>
                </button>
                <span className="compass-bar" aria-hidden="true"><i style={{ width: `${Math.round((weight ?? 0) * 100)}%`, background: COLORS[m % COLORS.length] }} /></span>
                <span className="compass-weight">{pct(weight)}</span>
                <span className={`compass-move ${(market?.move ?? 0) >= 0 ? 'up' : 'down'}`}>{market ? formatPercent(market.move, 1) : ''}</span>
                {m > 0 && (
                  <button type="button" className="icon-button mini" title={`Leave ${item.base} out`} aria-label={`Leave ${item.base} out of the basket`} onClick={() => setSkipped((list) => [...list, key])}>×</button>
                )}
              </li>
            );
          })}
        </ul>
        {skipped.length > 0 && (
          <button type="button" className="button ghost mini" onClick={() => setSkipped([])}>Bring back {skipped.length} left out</button>
        )}
        {!pool.length && <p className="alert-empty">Add markets to your watchlist to read a basket. The chart’s market is always in it.</p>}
        {reading && <Stack reading={reading} colors={names.map((_, m) => COLORS[m % COLORS.length])} />}
        {latest && (
          <p className="compass-lead">
            {latest.confidence >= 0.15 ? `Leaning on: ${leader} (${pct(latest.confidence)} of the weight)` : 'No single recipe stands out yet, so the weights are a broad average.'}
            {waiting.length ? ` · ${waiting.length} still loading` : ''}
          </p>
        )}
      </section>

      <p className="news-note">
        On its own, Growth Compass starts from half your money and learns, as candles close, how far to lean in when dollar
        candles fill faster than usual and lean out when they slow down. In tests on 22 Binance markets it had never seen, it
        grew faster than a rebalanced 50% over 2020–26 and 2023–26. The basket mixes fixed shares, the equal and calm
        baskets and each market alone, by how much each grew. Neither can see the future. A research tool, not financial advice.
      </p>
    </div>
  );
}
