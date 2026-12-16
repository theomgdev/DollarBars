import { useEffect, useMemo, useState } from 'react';
import { formatDateTime, formatPrice, pairLabel, priceDecimals } from '../../domain/format';
import { quoteKey, useQuotes } from '../../data/priceHub';
import { alerts, clearLog, CONDITIONS, createAlert, describeAlert, linePriceNow, removeAlert, updateAlert, type AlertCondition, type PriceAlert } from '../../state/alerts';
import { useStore } from '../../state/store';
import { activePaneView, runtimes, updatePane, workspace } from '../../state/workspace';

function parse(text: string): number | undefined {
  const n = Number(text.replace(/,/g, ''));
  return text.trim() !== '' && Number.isFinite(n) ? n : undefined;
}

function since(time: number): string {
  const minutes = Math.round((Date.now() - time) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours} h ago`;
  return `${Math.round(hours / 24)} days ago`;
}

/** Price, line and fast-candle alerts for any market, created for the active chart. */
export default function AlertsPanel() {
  const ws = useStore(workspace);
  const view = activePaneView(ws);
  const runtime = useStore(runtimes, (all) => all[view.id]);
  const state = useStore(alerts);
  const instrument = runtime?.instrument ?? view.instrument;
  const key = quoteKey(instrument);
  const list = useMemo(() => [instrument], [instrument]);
  const last = useQuotes(list)[key]?.price ?? runtime?.lastPrice;
  const decimals = runtime?.decimals ?? priceDecimals(last ?? 1);

  const [condition, setCondition] = useState<AlertCondition>('crosses');
  const [level, setLevel] = useState('');
  const [minutes, setMinutes] = useState('3');
  const [repeat, setRepeat] = useState<'once' | 'every'>('once');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string>();
  const permission = typeof Notification === 'undefined' ? 'unsupported' : Notification.permission;
  const [, rerender] = useState(0);

  useEffect(() => {
    setLevel(last ? formatPrice(last, decimals).replace(/,/g, '') : '');
    setError(undefined);
    // Only when the market changes, or the first price arrives: ticks must not overwrite a typed level.
  }, [key, last === undefined]); // eslint-disable-line react-hooks/exhaustive-deps

  const nudge = (pct: number) => {
    const base = parse(level) ?? last;
    if (base) setLevel(formatPrice(base * (1 + pct / 100), decimals).replace(/,/g, ''));
  };

  const create = () => {
    if (condition === 'fast') {
      const value = parse(minutes);
      if (!value || value <= 0) {
        setError('Enter the minutes.');
        return;
      }
      createAlert({ instrument, condition, minutes: value, repeat: 'every', note: note.trim() });
    } else {
      const price = parse(level);
      if (!price || price <= 0) {
        setError('Enter a price.');
        return;
      }
      createAlert({ instrument, condition, price, repeat, note: note.trim() });
    }
    setError(undefined);
    setNote('');
  };

  const toggleDesktop = async () => {
    if (state.desktop) {
      alerts.patch({ desktop: false });
      return;
    }
    if (typeof Notification === 'undefined') return;
    const answer = Notification.permission === 'default' ? await Notification.requestPermission() : Notification.permission;
    alerts.patch({ desktop: answer === 'granted' });
    rerender((n) => n + 1);
  };

  const active = state.alerts.filter((item) => item.status !== 'done');
  const done = state.alerts.filter((item) => item.status === 'done');
  const hint = CONDITIONS.find((item) => item.id === condition)?.hint;
  const typicalMinutes = runtime && runtime.bars.length
    ? Math.max(1, Math.round(runtime.bars.slice(-50).reduce((sum, bar) => sum + bar.minuteCount, 0) / Math.min(50, runtime.bars.length)))
    : undefined;

  const row = (alert: PriceAlert) => {
    const linePrice = alert.condition === 'line' ? linePriceNow(alert) : undefined;
    return (
      <li key={alert.id} className={`alert-row is-${alert.status}`}>
        <div className="alert-main">
          <button type="button" className="link" onClick={() => updatePane(view.id, { instrument: alert.instrument })} title={`Open ${pairLabel(alert.instrument)} on the chart`}>
            {describeAlert(alert)}
          </button>
          <small>
            {alert.status === 'paused' ? 'Paused' : alert.status === 'done' ? 'Fired' : alert.repeat === 'every' ? 'Every time' : 'Once'}
            {alert.condition === 'line' && alert.status === 'active' && (linePrice !== undefined ? ` · line now at ${formatPrice(linePrice)}` : ' · open this market on a chart to follow the line')}
            {alert.fired.length > 0 && ` · last ${since(alert.fired[alert.fired.length - 1])}`}
            {alert.note && ` · ${alert.note}`}
          </small>
        </div>
        <div className="alert-actions">
          {alert.status === 'done'
            ? <button type="button" className="button ghost mini" onClick={() => updateAlert(alert.id, { status: 'active' })}>Re-arm</button>
            : <button type="button" className="button ghost mini" onClick={() => updateAlert(alert.id, { status: alert.status === 'paused' ? 'active' : 'paused' })}>{alert.status === 'paused' ? 'Resume' : 'Pause'}</button>}
          <button type="button" className="button ghost mini" onClick={() => removeAlert(alert.id)} aria-label={`Remove alert: ${describeAlert(alert)}`}>Remove</button>
        </div>
      </li>
    );
  };

  return (
    <div className="ticket alerts">
      <div className="ticket-market">
        <strong>{instrument.base}</strong><small>/{instrument.quote}</small>
        <span className="ticket-last">{last ? formatPrice(last, decimals) : '—'}</span>
      </div>

      <label className="ticket-field">
        <span>When</span>
        <select value={condition} onChange={(event) => setCondition(event.target.value as AlertCondition)}>
          {CONDITIONS.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
        </select>
      </label>
      {hint && <p className="ticket-hint">{hint}</p>}

      {condition === 'fast' ? (
        <label className="ticket-field">
          <span>A candle fills within (minutes)</span>
          <input inputMode="decimal" value={minutes} onChange={(event) => setMinutes(event.target.value)} />
          {typicalMinutes !== undefined && <small>Lately one candle on this chart takes about {typicalMinutes} min.</small>}
        </label>
      ) : (
        <label className="ticket-field">
          <span>Price</span>
          <input inputMode="decimal" value={level} onChange={(event) => setLevel(event.target.value)} />
          <span className="steps">
            {[-2, -1, 1, 2].map((pct) => <button key={pct} type="button" onClick={() => nudge(pct)}>{pct > 0 ? '+' : '−'}{Math.abs(pct)}%</button>)}
          </span>
        </label>
      )}

      {condition !== 'fast' && (
        <div className="segmented mini full" role="radiogroup" aria-label="How often">
          <button type="button" role="radio" aria-checked={repeat === 'once'} className={repeat === 'once' ? 'on' : ''} onClick={() => setRepeat('once')}>Once</button>
          <button type="button" role="radio" aria-checked={repeat === 'every'} className={repeat === 'every' ? 'on' : ''} onClick={() => setRepeat('every')}>Every time</button>
        </div>
      )}

      <label className="ticket-field">
        <span>Message (optional)</span>
        <input value={note} onChange={(event) => setNote(event.target.value)} placeholder="Check the order book" />
      </label>
      {error && <p className="ticket-error" role="alert">{error}</p>}
      <button type="button" className="button ticket-go" onClick={create}>Create alert</button>
      <p className="ticket-hint">Select a trend line or a horizontal line on the chart and tap its bell to alert on the line. Drag an alert line to move its price.</p>

      <div className="alert-settings">
        <label><input type="checkbox" checked={state.sound} onChange={(event) => alerts.patch({ sound: event.target.checked })} /> Sound</label>
        <label title={permission === 'denied' ? 'This browser blocks notifications for the site. Allow them in the site settings, then turn this on.' : undefined}>
          <input type="checkbox" checked={state.desktop && permission === 'granted'} disabled={permission === 'unsupported' || permission === 'denied'} onChange={toggleDesktop} /> System notifications
          {permission === 'denied' && <small> (blocked in this browser)</small>}
        </label>
      </div>

      <section className="alert-list">
        <h3>Watching <span>{active.length}</span></h3>
        {active.length ? <ul>{active.map(row)}</ul> : <p className="alert-empty">No alerts yet.</p>}
        {done.length > 0 && (
          <>
            <h3>Fired <span>{done.length}</span></h3>
            <ul>{done.map(row)}</ul>
          </>
        )}
      </section>

      <section className="alert-list">
        <h3>
          History <span>{state.log.length}</span>
          {state.log.length > 0 && <button type="button" className="link" onClick={clearLog}>Clear</button>}
        </h3>
        {state.log.length ? (
          <ul className="alert-log">
            {[...state.log].reverse().slice(0, 40).map((event) => (
              <li key={event.id}><time>{formatDateTime(event.time, 'local')}</time> {event.text}</li>
            ))}
          </ul>
        ) : <p className="alert-empty">Alerts that fire show here, and as small purple squares on the chart.</p>}
      </section>

      <p className="alert-empty">Alerts are checked in this tab while DollarBars is open. There is no server, so they pause when every DollarBars tab is closed.</p>
    </div>
  );
}
