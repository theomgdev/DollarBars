import { useEffect, useMemo, useState } from 'react';
import { formatDateTime, formatNotional, formatPercent, formatPrice, relativeAge } from '../../domain/format';
import { quoteKey } from '../../data/priceHub';
import { runStrategyTest } from '../../script/tester';
import type { BacktestResult, InputValue, Metrics, TradeRecord } from '../../script/types';
import { findScript, listScripts, scripts, testRun, type TestSettings } from '../../state/scripts';
import { useStore } from '../../state/store';
import { activePaneView, runtimes, workspace } from '../../state/workspace';
import { Icon } from '../Icon';
import { EquityChart } from './EquityChart';
import { bots, startBot, stopBot } from '../../state/bots';
import { tradable } from '../../trade/paper';
import { InputsForm } from './InputsForm';

type View = 'overview' | 'trades' | 'allocation' | 'log';

interface Row {
  label: string;
  hint: string;
  get: (m: Metrics) => number;
  format: (value: number) => string;
  /** Higher is better (for colouring the comparison). */
  better?: 'high' | 'low';
}

const pct = (value: number) => formatPercent(value, 1);
const plain = (digits: number) => (value: number) => (Number.isFinite(value) ? value.toFixed(digits) : value > 0 ? '∞' : '—');

const ROWS: Row[] = [
  { label: 'Return', hint: 'Change in account value over the test.', get: (m) => m.totalReturn, format: pct, better: 'high' },
  { label: 'Per year', hint: 'The return scaled to a year. Unreliable on tests shorter than a few weeks.', get: (m) => m.annualReturn, format: pct, better: 'high' },
  { label: 'Worst fall', hint: 'Largest drop from a high point to a later low.', get: (m) => m.maxDrawdown, format: pct, better: 'high' },
  { label: 'Sharpe', hint: 'Return per unit of ups and downs, yearly. Above 1 is good, above 2 is rare.', get: (m) => m.sharpe, format: plain(2), better: 'high' },
  { label: 'Sortino', hint: 'Like Sharpe, but only falls count as risk.', get: (m) => m.sortino, format: plain(2), better: 'high' },
  { label: 'Volatility', hint: 'How much the account swings, yearly.', get: (m) => m.volatility, format: (v) => `${v.toFixed(1)}%`, better: 'low' },
  { label: 'In the market', hint: 'Share of the time with a position open.', get: (m) => m.exposure, format: (v) => `${v.toFixed(0)}%` },
  { label: 'Per $1B traded', hint: 'Return earned for each billion dollars the market traded during the test. Compares strategies across calm and busy periods.', get: (m) => m.returnPerBillion, format: (v) => formatPercent(v, 3), better: 'high' },
];

const TRADE_ROWS: Row[] = [
  { label: 'Trades', hint: 'Round trips: in, then out (a flip counts as two).', get: (m) => m.trades, format: (v) => String(v) },
  { label: 'Won', hint: 'Share of closed trades that made money.', get: (m) => m.winRate, format: (v) => `${v.toFixed(0)}%` },
  { label: 'Profit factor', hint: 'Money won divided by money lost.', get: (m) => m.profitFactor, format: plain(2) },
  { label: 'Average trade', hint: 'Mean return of a closed trade.', get: (m) => m.avgTrade, format: (v) => formatPercent(v, 2) },
  { label: 'Fees paid', hint: 'Commission, in account currency. Slippage is already in the fill prices.', get: (m) => m.fees, format: (v) => formatNotional(v) },
  { label: 'Turnover', hint: 'Money traded, as multiples of the starting capital.', get: (m) => m.turnover, format: (v) => `${v.toFixed(1)}×` },
];

function NumberField({ label, value, onChange, step, min, suffix }: { label: string; value: number; onChange: (value: number) => void; step: number; min: number; suffix?: string }) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);
  const id = `cost-${label.replace(/\W+/g, '-').toLowerCase()}`;
  const commit = () => {
    const n = Number(draft);
    if (!Number.isFinite(n) || draft.trim() === '') { setDraft(String(value)); return; }
    onChange(Math.max(min, n));
  };
  return (
    <div className="cost-field">
      <label htmlFor={id}>{label}</label>
      <span className="with-suffix">
        <input id={id} type="number" inputMode="decimal" step={step} min={min} value={draft} onChange={(event) => setDraft(event.target.value)} onBlur={commit} onKeyDown={(event) => event.key === 'Enter' && commit()} />
        {suffix && <small>{suffix}</small>}
      </span>
    </div>
  );
}

export default function StrategyReport() {
  const state = useStore(scripts);
  const run = useStore(testRun);
  const rts = useStore(runtimes);
  const ws = useStore(workspace);
  const [view, setView] = useState<View>('overview');
  const running = useStore(bots).list;
  const [, tick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => tick((n) => n + 1), 30_000);
    return () => clearInterval(timer);
  }, []);

  const strategies = useMemo(() => listScripts(state).filter((item) => item.kind === 'strategy'), [state]);
  const selectedId = state.strategyId && strategies.some((item) => item.id === state.strategyId) ? state.strategyId : strategies[0]?.id;
  const selected = findScript(selectedId, state);
  const runtime = rts[activePaneView(ws).id];
  const meta = run.scriptId === selectedId ? run.meta : undefined;
  const result = run.scriptId === selectedId && run.status === 'done' ? run.result : undefined;
  const overrides = (selectedId && state.testSettings[selectedId]) || {};
  const costs: TestSettings = {
    execution: overrides.execution ?? meta?.execution ?? 'next',
    feeBps: overrides.feeBps ?? meta?.feeBps ?? 10,
    slippageBps: overrides.slippageBps ?? meta?.slippageBps ?? 2,
    initialCapital: overrides.initialCapital ?? meta?.initialCapital ?? 10_000,
    maxLeverage: overrides.maxLeverage ?? meta?.maxLeverage ?? 1,
  };
  const setCost = (patch: Partial<TestSettings>) => {
    if (!selectedId) return;
    scripts.patch({ testSettings: { ...state.testSettings, [selectedId]: { ...overrides, ...patch } } });
  };
  const inputs = (selectedId && state.strategyInputs[selectedId]) || {};
  const setInputs = (next: Record<string, InputValue>) => selectedId && scripts.patch({ strategyInputs: { ...state.strategyInputs, [selectedId]: next } });

  const busy = run.status === 'loading' || run.status === 'running';
  const multi = Boolean(result && Object.keys(result.allocations[0]?.weights ?? {}).length > 1);
  const start = () => selectedId && void runStrategyTest(selectedId);

  if (!strategies.length) return <p className="dock-empty">No strategies yet. Open the script editor and start one.</p>;

  const capital = costs.initialCapital;
  const scope = result && run.threshold
    ? `${run.label} · candles of ${formatNotional(run.threshold)} · ${run.windowDays} days · ${relativeAge(Date.now() - (run.finishedAt ?? Date.now()))}`
    : runtime ? `Tests on ${meta?.universe.length ? meta.universe.join(', ') : runtime.instrument.symbol}, the last ${runtime.windowDays} days of the active chart's candles` : 'Waiting for the chart';

  return (
    <div className="report">
      <div className="report-bar">
        <label className="visually-hidden" htmlFor="strategy-pick">Strategy</label>
        <select id="strategy-pick" value={selectedId} onChange={(event) => scripts.patch({ strategyId: event.target.value })}>
          {strategies.map((item) => <option key={item.id} value={item.id}>{item.name}{item.example ? ' (example)' : ''}</option>)}
        </select>
        <button type="button" className="button small" onClick={start} disabled={busy || !runtime}><Icon name="play" /> {busy ? 'Testing…' : result ? 'Run again' : 'Run test'}</button>
        <button type="button" className="button ghost small" onClick={() => { scripts.patch({ openId: selectedId }); workspace.patch({ drawerTab: 'editor' }); }}><Icon name="editor" /> Edit</button>
        <span className="report-scope">{scope}</span>
        {selected && runtime && (() => {
          const key = quoteKey(runtime.instrument);
          const live = running.find((bot) => bot.scriptId === selectedId && bot.key === key);
          if (live) return <button type="button" className="button ghost small" onClick={() => stopBot(live.id)} title={live.status}><Icon name="stop" /> Stop paper trading</button>;
          const multiMarket = Boolean(meta?.universe.length);
          const other = running.find((bot) => bot.key === key);
          const blocked = multiMarket ? 'Strategies that trade several markets can only be tested for now.'
            : !tradable(runtime.instrument) ? 'Paper trading needs a market priced in dollars.'
              : other ? `${other.name} already trades ${runtime.instrument.symbol} on paper. Stop it first, so the two don't undo each other's orders.` : undefined;
          return (
            <button type="button" className="button ghost small" disabled={Boolean(blocked)} title={blocked ?? `Let ${selected.name} trade ${runtime.instrument.symbol} on your paper account as candles close`} onClick={() => startBot(selected.id, selected.name, runtime.instrument, inputs)}>
              <Icon name="orders" /> Trade on paper
            </button>
          );
        })()}
        <label className="toggle">
          <input type="checkbox" checked={state.showTrades} onChange={(event) => scripts.patch({ showTrades: event.target.checked })} /> Trades on chart
        </label>
      </div>

      {running.length > 0 && (
        <ul className="bot-strip">
          {running.map((bot) => (
            <li key={bot.id}><span className="live-dot" aria-hidden /> <strong>{bot.name}</strong> on {bot.instrument.symbol}: {bot.status} <button type="button" className="text-button" onClick={() => stopBot(bot.id)}>Stop</button></li>
          ))}
        </ul>
      )}
      <div className="report-grid">
        <section className="report-setup" aria-label="Test settings">
          <h4>Costs and fills</h4>
          <div className="segmented mini" role="radiogroup" aria-label="Fill price">
            <button type="button" role="radio" aria-checked={costs.execution === 'next'} className={costs.execution === 'next' ? 'on' : ''} onClick={() => setCost({ execution: 'next' })}>Next minute open</button>
            <button type="button" role="radio" aria-checked={costs.execution === 'close'} className={costs.execution === 'close' ? 'on' : ''} onClick={() => setCost({ execution: 'close' })}>Candle close</button>
          </div>
          <div className="cost-grid">
            <NumberField label="Fee" suffix="bps" step={1} min={0} value={costs.feeBps} onChange={(feeBps) => setCost({ feeBps })} />
            <NumberField label="Slippage" suffix="bps" step={1} min={0} value={costs.slippageBps} onChange={(slippageBps) => setCost({ slippageBps })} />
            <NumberField label="Capital" suffix="$" step={1000} min={1} value={costs.initialCapital} onChange={(initialCapital) => setCost({ initialCapital })} />
            <NumberField label="Max leverage" suffix="×" step={0.5} min={0.1} value={costs.maxLeverage} onChange={(maxLeverage) => setCost({ maxLeverage })} />
          </div>
          {Object.keys(overrides).length > 0 && <button type="button" className="text-button" onClick={() => selectedId && scripts.patch({ testSettings: { ...state.testSettings, [selectedId]: {} } })}>Use the script's own costs</button>}
          {meta && Object.keys(meta.inputs).length > 0 && <>
            <h4>Settings</h4>
            <InputsForm idPrefix={`st-${selectedId}`} specs={meta.inputs} values={inputs} onChange={setInputs} />
          </>}
          {!meta && <p className="bench-note">Run the test once to see this strategy's settings here.</p>}
        </section>

        <section className="report-main" aria-live="polite">
          {busy && <div className="report-wait"><span className="spinner" aria-hidden /> {run.message ?? 'Testing…'}</div>}
          {run.status === 'error' && run.scriptId === selectedId && (
            <div className="report-error" role="alert">
              <strong>The test stopped.</strong> {run.error?.line ? `Line ${run.error.line}: ` : ''}{run.error?.message}
              {run.error?.index !== undefined && ' '}
              <button type="button" className="text-button" onClick={() => { scripts.patch({ openId: selectedId }); workspace.patch({ drawerTab: 'editor' }); }}>Open in the editor</button>
            </div>
          )}
          {!busy && !result && run.status !== 'error' && (
            <div className="report-empty">
              <p>Press <strong>Run test</strong> to replay {selected?.name ?? 'this strategy'} over the chart's history, one dollar candle at a time.</p>
              <p className="bench-note">Orders fill at the open of the next 1-minute candle, so a strategy can't trade on a price it has only just seen. Fees and slippage are charged on every change in position.</p>
            </div>
          )}
          {result && !busy && (
            <>
              {result.liquidated !== undefined && <div className="report-error" role="alert"><strong>The account was wiped out</strong> on {formatDateTime(result.liquidated, 'local')}. The test stopped there.</div>}
              <div className="report-tabs segmented mini" role="tablist">
                {(['overview', 'trades', ...(multi ? ['allocation'] : []), 'log'] as View[]).map((item) => (
                  <button key={item} type="button" role="tab" aria-selected={view === item} className={view === item ? 'on' : ''} onClick={() => setView(item)}>
                    {item === 'overview' ? 'Overview' : item === 'trades' ? `Trades ${result.trades.length}` : item === 'allocation' ? 'Allocation' : `Log${run.logs.length ? ` ${run.logs.length}` : ''}`}
                  </button>
                ))}
              </div>
              {view === 'overview' && (
                <div className="overview">
                  <div className="headline">
                    <div><span>Strategy</span><strong className={result.metrics.totalReturn >= 0 ? 'up' : 'down'}>{formatPercent(result.metrics.totalReturn, 1)}</strong><small>{formatNotional(result.metrics.finalEquity)}</small></div>
                    <div><span>Buy &amp; hold</span><strong className="muted">{formatPercent(result.benchmarkMetrics.totalReturn, 1)}</strong><small>{multi ? 'equal weights' : 'same market'}</small></div>
                    <div><span>Worst fall</span><strong className="down">{formatPercent(result.metrics.maxDrawdown, 1)}</strong><small>{result.metrics.maxDrawdownDays.toFixed(1)} days under water</small></div>
                  </div>
                  <EquityChart result={result} capital={capital} />
                  <table className="metrics">
                    <thead><tr><th /><th>Strategy</th><th>Buy &amp; hold</th></tr></thead>
                    <tbody>
                      {ROWS.map((row) => {
                        const a = row.get(result.metrics);
                        const b = row.get(result.benchmarkMetrics);
                        const wins = row.better && Number.isFinite(a) && Number.isFinite(b) && (row.better === 'high' ? a > b : a < b);
                        return <tr key={row.label} title={row.hint}><th scope="row">{row.label}</th><td className={wins ? 'win' : ''}>{row.format(a)}</td><td>{row.format(b)}</td></tr>;
                      })}
                    </tbody>
                  </table>
                  <dl className="trade-stats">
                    {TRADE_ROWS.map((row) => <div key={row.label} title={row.hint}><dt>{row.label}</dt><dd>{row.format(row.get(result.metrics))}</dd></div>)}
                  </dl>
                  <p className="bench-note">Tested {result.metrics.days.toFixed(1)} days in {run.elapsed} ms. Hover a figure to see what it means.</p>
                </div>
              )}
              {view === 'trades' && <TradesTable trades={result.trades} />}
              {view === 'allocation' && <Allocation result={result} />}
              {view === 'log' && (run.logs.length ? <pre className="log">{run.logs.join('\n')}</pre> : <p className="bench-note">Nothing logged. Call log(…) in the strategy to see values here.</p>)}
            </>
          )}
        </section>
      </div>
    </div>
  );
}

function TradesTable({ trades }: { trades: TradeRecord[] }) {
  const [limit, setLimit] = useState(200);
  if (!trades.length) return <p className="bench-note">The strategy never took a position.</p>;
  const shown = [...trades].reverse().slice(0, limit);
  return (
    <div className="trades-wrap">
      <table className="trades">
        <thead><tr><th>Market</th><th>Side</th><th>In</th><th>Out</th><th className="num">Entry</th><th className="num">Exit</th><th className="num">Size</th><th className="num">Result</th><th className="num">P&amp;L</th><th className="num">Candles</th></tr></thead>
        <tbody>
          {shown.map((trade, k) => (
            <tr key={`${trade.symbol}-${trade.entryTime}-${k}`}>
              <td>{trade.symbol}</td>
              <td className={trade.side === 'long' ? 'up' : 'down'}>{trade.side}</td>
              <td>{formatDateTime(trade.entryTime, 'local')}</td>
              <td>{trade.open ? 'open' : formatDateTime(trade.exitTime, 'local')}</td>
              <td className="num">{formatPrice(trade.entryPrice)}</td>
              <td className="num">{formatPrice(trade.exitPrice)}</td>
              <td className="num">{formatNotional(trade.size)}</td>
              <td className={`num ${trade.returnPct >= 0 ? 'up' : 'down'}`}>{formatPercent(trade.returnPct, 2)}</td>
              <td className={`num ${trade.pnl >= 0 ? 'up' : 'down'}`}>{formatNotional(trade.pnl)}</td>
              <td className="num">{trade.candles}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {trades.length > limit && <button type="button" className="text-button" onClick={() => setLimit(limit + 500)}>Show {Math.min(500, trades.length - limit)} more</button>}
    </div>
  );
}

const ALLOC_COLORS = ['#e8b931', '#4a90d9', '#5fbf8f', '#c77dff', '#e5583f', '#46c2c2', '#d98c4a', '#9b9384'];

function Allocation({ result }: { result: BacktestResult }) {
  const symbols = Object.keys(result.allocations[0]?.weights ?? {});
  const width = 1000;
  const height = 160;
  const n = result.allocations.length;
  // Stacked areas of the absolute weights; the scale grows past 100% for leveraged books.
  const maxGross = Math.max(1, ...result.allocations.map((point) => symbols.reduce((sum, symbol) => sum + Math.abs(point.weights[symbol] ?? 0), 0)));
  const paths = symbols.map((symbol, s) => {
    const top: string[] = [];
    const bottom: string[] = [];
    result.allocations.forEach((point, k) => {
      const x = (k / Math.max(1, n - 1)) * width;
      const below = symbols.slice(0, s).reduce((sum, other) => sum + Math.abs(point.weights[other] ?? 0), 0);
      const above = below + Math.abs(point.weights[symbol] ?? 0);
      top.push(`${x.toFixed(1)},${(height - Math.min(1, above / maxGross) * height).toFixed(1)}`);
      bottom.unshift(`${x.toFixed(1)},${(height - Math.min(1, below / maxGross) * height).toFixed(1)}`);
    });
    return { symbol, d: `M${top.join('L')}L${bottom.join('L')}Z`, color: ALLOC_COLORS[s % ALLOC_COLORS.length] };
  });
  const last = result.allocations.at(-1)?.weights ?? {};
  return (
    <div className="allocation">
      <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" role="img" aria-label="Share of equity in each market over time">
        {paths.map((path) => <path key={path.symbol} d={path.d} fill={path.color} fillOpacity={0.55} stroke={path.color} strokeWidth={1} vectorEffect="non-scaling-stroke" />)}
      </svg>
      <ul className="alloc-legend">
        {symbols.map((symbol, s) => (
          <li key={symbol}><span style={{ background: ALLOC_COLORS[s % ALLOC_COLORS.length] }} /> {symbol} <small>{formatPercent((last[symbol] ?? 0) * 100, 0).replace('+', '')} now</small></li>
        ))}
      </ul>
      <p className="bench-note">Share of equity held in each market through the test (shorts shown by size).</p>
    </div>
  );
}
