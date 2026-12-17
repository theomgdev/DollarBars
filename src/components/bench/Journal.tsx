import { useState } from 'react';
import { formatDateTime, formatMoney, formatPrice } from '../../domain/format';
import { byMood, insights } from '../../trade/journal';
import { MOODS, type Mood, type PaperTrade } from '../../trade/paper';
import { paper, updateTrade } from '../../state/paper';
import { useStore } from '../../state/store';

function money(value: number): string {
  return formatMoney(value, true);
}

function held(trade: PaperTrade): string {
  const ms = (trade.closed ?? Date.now()) - trade.opened;
  const m = ms / 60_000;
  if (m < 90) return `${Math.max(1, Math.round(m))}m`;
  if (m < 2880) return `${(m / 60).toFixed(1)}h`;
  return `${(m / 1440).toFixed(1)}d`;
}

function TradeRow({ trade }: { trade: PaperTrade }) {
  const [open, setOpen] = useState(false);
  const result = trade.realized - trade.fees;
  const done = trade.closed !== undefined;
  return (
    <li className={`jrow ${open ? 'open' : ''}`}>
      <button type="button" className="jrow-head" onClick={() => setOpen(!open)} aria-expanded={open}>
        <span className={trade.side === 'long' ? 'up' : 'down'}>{trade.side}</span>
        <span className="jsym">{trade.symbol}</span>
        <span className="jtime">{formatDateTime(trade.opened, 'local')}</span>
        <span className="jheld">{held(trade)}</span>
        <span className={`num ${done ? (result >= 0 ? 'up' : 'down') : ''}`}>{done ? money(result) : 'open'}</span>
        <span className="jtags">
          {trade.mood && <em>{MOODS.find((item) => item.id === trade.mood)?.label}</em>}
          {trade.afterLoss && <em className="warn">after a loss</em>}
          {trade.source !== 'manual' && <em>strategy</em>}
          {trade.note && <span className="jnote">{trade.note}</span>}
        </span>
      </button>
      {open && (
        <div className="jrow-body">
          <p className="bench-note">
            {trade.side === 'long' ? 'Bought' : 'Sold short'} up to {trade.maxQty.toLocaleString('en-US', { maximumSignificantDigits: 6 })} at {formatPrice(trade.entryAvg)}
            {trade.exitAvg !== undefined && `, out at ${formatPrice(trade.exitAvg)}`}. Fees {formatMoney(trade.fees)}.
          </p>
          <label className="jfield">
            <span>Why I took it</span>
            <textarea rows={2} defaultValue={trade.note} onBlur={(event) => updateTrade(trade.id, { note: event.target.value })} />
          </label>
          <div className="jfield">
            <span>How I felt</span>
            <div className="mood-chips" role="group" aria-label="How I felt">
              {MOODS.map((item) => (
                <button key={item.id} type="button" aria-pressed={trade.mood === item.id} className={trade.mood === item.id ? 'on' : ''} onClick={() => updateTrade(trade.id, { mood: trade.mood === item.id ? undefined : (item.id as Mood) })}>{item.label}</button>
              ))}
            </div>
          </div>
          {done && (
            <>
              <div className="jfield">
                <span>Did I follow my plan?</span>
                <div className="segmented mini" role="group" aria-label="Did I follow my plan?">
                  <button type="button" aria-pressed={trade.followedPlan === true} className={trade.followedPlan === true ? 'on' : ''} onClick={() => updateTrade(trade.id, { followedPlan: trade.followedPlan === true ? undefined : true })}>Yes</button>
                  <button type="button" aria-pressed={trade.followedPlan === false} className={trade.followedPlan === false ? 'on' : ''} onClick={() => updateTrade(trade.id, { followedPlan: trade.followedPlan === false ? undefined : false })}>No</button>
                </div>
              </div>
              <label className="jfield">
                <span>What I learned</span>
                <textarea rows={2} defaultValue={trade.lesson ?? ''} onBlur={(event) => updateTrade(trade.id, { lesson: event.target.value || undefined })} />
              </label>
            </>
          )}
        </div>
      )}
    </li>
  );
}

/** Every paper round trip with the reason and mood behind it, and what the patterns say. */
export default function Journal() {
  const account = useStore(paper);
  const trades = [...account.trades].reverse();
  const closed = account.trades.filter((trade) => trade.closed !== undefined);
  const notes = insights(account.trades);
  const moods = byMood(account.trades);
  const total = closed.reduce((sum, trade) => sum + trade.realized - trade.fees, 0);
  const wins = closed.filter((trade) => trade.realized - trade.fees > 0).length;

  if (!trades.length) {
    return (
      <div className="journal empty">
        <p>Your trading journal fills itself as you trade on paper.</p>
        <p className="bench-note">Each trade keeps its reason and how you felt when you took it. After a few trades, this page shows what the numbers say about your habits: whether you hold losers longer than winners, how trades placed right after a loss turn out, and which moods your best and worst trades come from.</p>
      </div>
    );
  }

  return (
    <div className="journal">
      <div className="journal-top">
        <dl className="orders-sum">
          <div><dt>Closed trades</dt><dd>{closed.length}</dd></div>
          <div><dt>Won</dt><dd>{closed.length ? `${Math.round((wins / closed.length) * 100)}%` : '—'}</dd></div>
          <div><dt>Net after fees</dt><dd className={total >= 0 ? 'up' : 'down'}>{money(total)}</dd></div>
        </dl>
        {notes.length > 0 ? (
          <ul className="insights">
            {notes.map((note) => <li key={note.id} className={note.tone}>{note.text}</li>)}
          </ul>
        ) : <p className="bench-note">After three closed trades, patterns in your habits show here.</p>}
        {moods.length > 1 && (
          <table className="metrics mood-table">
            <thead><tr><th>Mood</th><th>Trades</th><th>Won</th><th>Average</th></tr></thead>
            <tbody>
              {moods.map((item) => (
                <tr key={item.label}><th scope="row">{item.label}</th><td>{item.count}</td><td>{item.winRate.toFixed(0)}%</td><td className={item.avgPnl >= 0 ? 'up' : 'down'}>{money(item.avgPnl)}</td></tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      <ul className="jlist">
        {trades.map((trade) => <TradeRow key={trade.id} trade={trade} />)}
      </ul>
    </div>
  );
}
