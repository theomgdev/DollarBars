import type { DollarBar, Instrument, MinuteCandle } from '../domain/types';
import { formatCount, formatDateTime, formatDuration, formatNotional, formatPercent, formatPrice, type TimeZoneMode } from '../domain/format';
import type { Provider } from '../data/providers';
import { useNow } from '../hooks/useNow';
import { buyShare } from '../domain/orderFlow';

interface SidePanelProps {
  ready: boolean;
  bars: DollarBar[];
  hovered?: DollarBar;
  candles: MinuteCandle[];
  threshold: number;
  unit: number;
  multiplier: number;
  instrument: Instrument;
  provider: Provider;
  decimals: number;
  timeZone: TimeZoneMode;
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return <div className="row"><dt>{label}</dt><dd>{children}</dd></div>;
}

/** Bought vs sold by takers, as a split bar with both shares. */
function FlowSplit({ share, label }: { share: number; label?: string }) {
  const bought = Math.round(share * 100);
  return (
    <div className="flow-split" title="Money bought by takers (lifting the ask) against money sold by takers (hitting the bid)">
      {label && <span className="flow-split-label">{label}</span>}
      <div className="flow-split-bar" aria-hidden="true"><i style={{ width: `${share * 100}%` }} /></div>
      <span className="flow-split-figures"><b className="up">{bought}% bought</b> · <b className="down">{100 - bought}% sold</b></span>
    </div>
  );
}

/** Money-weighted share bought over a list of candles, or undefined without the split. */
function viewShare(bars: DollarBar[]): number | undefined {
  let bought = 0;
  let total = 0;
  for (const bar of bars) {
    if (bar.buyQuoteVolume === undefined) continue;
    bought += bar.buyQuoteVolume;
    total += bar.quoteVolume;
  }
  return total > 0 ? bought / total : undefined;
}

function FormingBar({ bar, threshold, currency, timeZone }: { bar?: DollarBar; threshold: number; currency: string; timeZone: TimeZoneMode }) {
  const now = useNow(5_000);
  if (!bar || bar.isComplete) {
    return (
      <section className="panel-block">
        <h3>Next candle</h3>
        <p className="panel-quiet">Starts with the next minute of trading.</p>
      </section>
    );
  }
  const share = threshold ? bar.quoteVolume / threshold : 0;
  const elapsedMinutes = Math.max(1, (now - bar.startTime) / 60_000);
  const pace = bar.quoteVolume / elapsedMinutes;
  const eta = share < 1 && pace > 0 ? ((threshold - bar.quoteVolume) / pace) * 60_000 : 0;
  return (
    <section className={`panel-block forming${bar.isProvisional ? ' provisional' : ''}`}>
      <h3>Candle filling now</h3>
      <p className="big-figure">{formatNotional(bar.quoteVolume, currency)}<span> of {formatNotional(threshold, currency)}</span></p>
      <div className="fill" aria-label={`${Math.round(share * 100)} percent filled`}><i style={{ width: `${Math.min(100, share * 100)}%` }} /></div>
      {buyShare(bar) !== undefined && <FlowSplit share={buyShare(bar)!} label="So far" />}
      <p className="panel-quiet">
        {share >= 1
          ? 'Full. It closes when the current minute ends.'
          : <>Open since {formatDateTime(bar.startTime, timeZone)}. At this pace it closes in about {formatDuration(eta)}.</>}
      </p>
    </section>
  );
}

export function SidePanel({ ready, bars, hovered, candles, threshold, unit, multiplier, instrument, provider, decimals, timeZone }: SidePanelProps) {
  const currency = instrument.quote;
  const last = bars.at(-1);
  const focus = hovered ?? [...bars].reverse().find((bar) => bar.isComplete);
  const change = focus && focus.open ? ((focus.close - focus.open) / focus.open) * 100 : undefined;
  const estimated = provider.quoteVolume === 'estimated';

  if (!ready) {
    return (
      <div className="side-panel" aria-label="Candle details">
        <section className="panel-block"><h3>Candle filling now</h3><p className="panel-quiet skeleton-line" /></section>
        <section className="panel-block"><h3>Candle details</h3><p className="panel-quiet skeleton-line" /><p className="panel-quiet skeleton-line short" /></section>
      </div>
    );
  }

  return (
    <div className="side-panel" aria-label="Candle details">
      <FormingBar bar={last} threshold={threshold} currency={currency} timeZone={timeZone} />

      <section className="panel-block">
        <h3>{hovered ? `Candle ${formatCount(hovered.bucket)} of ${formatCount(bars.length)}` : 'Last closed candle'}</h3>
        {focus ? (
          <dl className="facts">
            <Row label="Opened">{formatDateTime(focus.startTime, timeZone)}</Row>
            <Row label="Took">{formatDuration(focus.durationMs)} <span className="muted">({formatCount(focus.minuteCount)} min)</span></Row>
            <Row label="Traded">{formatNotional(focus.quoteVolume, currency)}{estimated && <span className="muted"> est.</span>}</Row>
            <Row label="Open">{formatPrice(focus.open, decimals)}</Row>
            <Row label="High">{formatPrice(focus.high, decimals)}</Row>
            <Row label="Low">{formatPrice(focus.low, decimals)}</Row>
            <Row label="Close">{formatPrice(focus.close, decimals)}</Row>
            <Row label="Move"><span className={change === undefined ? '' : change >= 0 ? 'up' : 'down'}>{formatPercent(change)}</span></Row>
          </dl>
        ) : <p className="panel-quiet">No candle has closed yet.</p>}
        {focus && buyShare(focus) !== undefined && <FlowSplit share={buyShare(focus)!} />}
        {focus && buyShare(focus) === undefined && provider.flowSplit !== true && (
          <p className="panel-hint">{provider.label} does not report buyers and sellers apart; Binance does.</p>
        )}
        {!hovered && focus && <p className="panel-hint">Point at any candle to inspect it.</p>}
      </section>

      <section className="panel-block">
        <h3>This view</h3>
        <dl className="facts">
          <Row label="Each candle">{formatNotional(threshold, currency)} <span className="muted">({multiplier}× busiest minute)</span></Row>
          <Row label="Busiest minute">{formatNotional(unit, currency)}</Row>
          <Row label="Candles">{formatCount(bars.length)}</Row>
          <Row label="From">{candles[0] ? formatDateTime(candles[0].time, timeZone) : '—'}</Row>
          <Row label="Minutes read">{formatCount(candles.length)}</Row>
          {viewShare(bars) !== undefined && <Row label="Bought by takers">{Math.round(viewShare(bars)! * 100)}% <span className="muted">of the money in view</span></Row>}
        </dl>
        {estimated && <p className="panel-hint">{provider.label} reports shares or coins, not money, so turnover is estimated as volume × average price.</p>}
        {provider.delayNote && <p className="panel-hint">{provider.delayNote}</p>}
      </section>
    </div>
  );
}
