import { useMemo, useState } from 'react';
import { formatDateTime, formatMoney, formatNotional, formatPercent, formatPrice } from '../../domain/format';
import { useQuotes } from '../../data/priceHub';
import type { Instrument } from '../../domain/types';
import { equity, grossExposure, openPnl } from '../../trade/paper';
import { stopAllBots } from '../../state/bots';
import { cancel, closeAt, currentPrices, paper, resetAccount } from '../../state/paper';
import { useStore } from '../../state/store';
import { activePaneView, updatePane, workspace } from '../../state/workspace';

type View = 'positions' | 'orders' | 'history' | 'account';

function money(value: number): string {
  return formatMoney(value, true);
}

function openChart(instrument: Instrument) {
  updatePane(activePaneView(workspace.get()).id, { instrument });
}

/** Paper positions, open orders and fills for every market. */
export default function Orders() {
  const account = useStore(paper);
  const [view, setView] = useState<View>('positions');
  const [confirmReset, setConfirmReset] = useState(false);
  const [startText, setStartText] = useState(String(account.start));
  const instruments = useMemo(() => Object.values(account.positions).map((position) => position.instrument), [account.positions]);
  useQuotes(instruments);
  const prices = currentPrices();
  const eq = equity(account, prices);
  const positions = Object.values(account.positions);
  const totalOpen = positions.reduce((sum, position) => sum + openPnl(position, prices), 0);
  // Same figure as the journal: closed trades, after fees.
  const realized = account.trades.reduce((sum, trade) => (trade.closed !== undefined ? sum + trade.realized - trade.fees : sum), 0);
  const fees = account.fills.reduce((sum, fill) => sum + fill.fee, 0);

  const setNumber = (field: 'feeBps' | 'slippageBps' | 'leverage', value: string) => {
    const n = Number(value);
    if (!Number.isFinite(n) || n < 0) return;
    paper.patch({ [field]: field === 'leverage' ? Math.min(20, Math.max(0.1, n)) : Math.min(500, n) });
  };

  return (
    <div className="orders">
      <div className="orders-bar">
        <div className="segmented mini" role="tablist">
          {(['positions', 'orders', 'history', 'account'] as View[]).map((item) => (
            <button key={item} type="button" role="tab" aria-selected={view === item} className={view === item ? 'on' : ''} onClick={() => setView(item)}>
              {item === 'positions' ? `Positions ${positions.length}` : item === 'orders' ? `Orders ${account.orders.length}` : item === 'history' ? 'Fills' : 'Account'}
            </button>
          ))}
        </div>
        <dl className="orders-sum">
          <div><dt>Equity</dt><dd>{formatMoney(eq)}</dd></div>
          <div><dt>Open P&amp;L</dt><dd className={totalOpen >= 0 ? 'up' : 'down'}>{money(totalOpen)}</dd></div>
          <div title="Trades that have closed, after fees, as in the journal"><dt>Closed P&amp;L</dt><dd className={realized >= 0 ? 'up' : 'down'}>{money(realized)}</dd></div>
          <div><dt>Exposure</dt><dd>{eq > 0 ? `${((grossExposure(account, prices) / eq) * 100).toFixed(0)}%` : '—'}</dd></div>
        </dl>
      </div>

      {view === 'positions' && (positions.length ? (
        <table className="trades">
          <thead><tr><th>Market</th><th>Side</th><th className="num">Size</th><th className="num">Entry</th><th className="num">Last</th><th className="num">Value</th><th className="num">P&amp;L</th><th>Since</th><th /></tr></thead>
          <tbody>
            {positions.map((position) => {
              const last = prices[position.key];
              const pnl = openPnl(position, prices);
              return (
                <tr key={position.key}>
                  <td><button type="button" className="link-cell" onClick={() => openChart(position.instrument)}>{position.instrument.base}<small>/{position.instrument.quote}</small></button></td>
                  <td className={position.qty > 0 ? 'up' : 'down'}>{position.qty > 0 ? 'long' : 'short'}</td>
                  <td className="num">{Math.abs(position.qty).toLocaleString('en-US', { maximumSignificantDigits: 6 })}</td>
                  <td className="num">{formatPrice(position.avg)}</td>
                  <td className="num">{last ? formatPrice(last) : '—'}</td>
                  <td className="num">{formatNotional(Math.abs(position.qty * (last ?? position.avg)))}</td>
                  <td className={`num ${pnl >= 0 ? 'up' : 'down'}`}>{money(pnl)} <small>{last ? formatPercent(((last / position.avg - 1) * 100) * Math.sign(position.qty), 1) : ''}</small></td>
                  <td>{formatDateTime(position.opened, 'local')}</td>
                  <td><button type="button" className="button ghost small" onClick={() => closeAt(position.key)}>Close</button></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      ) : <p className="bench-note pad">No open positions. Use Trade in the side panel (or press T) to place a paper order.</p>)}

      {view === 'orders' && (account.orders.length ? (
        <table className="trades">
          <thead><tr><th>Market</th><th>Order</th><th className="num">Size</th><th className="num">Price</th><th className="num">Distance</th><th>Placed</th><th>By</th><th /></tr></thead>
          <tbody>
            {account.orders.map((order) => {
              const last = prices[order.key];
              return (
                <tr key={order.id}>
                  <td><button type="button" className="link-cell" onClick={() => openChart(order.instrument)}>{order.instrument.base}<small>/{order.instrument.quote}</small></button></td>
                  <td className={order.side === 'buy' ? 'up' : 'down'}>{order.label ?? `${order.side} ${order.type}`}</td>
                  <td className="num">{order.qty.toLocaleString('en-US', { maximumSignificantDigits: 6 })}</td>
                  <td className="num">{formatPrice(order.price ?? 0)}</td>
                  <td className="num">{last && order.price ? formatPercent((order.price / last - 1) * 100, 2) : '—'}</td>
                  <td>{formatDateTime(order.created, 'local')}</td>
                  <td>{order.source === 'manual' ? 'you' : 'strategy'}</td>
                  <td><button type="button" className="text-button" onClick={() => cancel(order.id)}>Cancel</button></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      ) : <p className="bench-note pad">No open orders. Limit and stop orders, and the take profit and stop loss of a position, wait here until price reaches them. Drag their lines on the chart to move them.</p>)}

      {view === 'history' && (account.fills.length ? (
        <table className="trades">
          <thead><tr><th>Time</th><th>Market</th><th>Side</th><th className="num">Size</th><th className="num">Price</th><th className="num">Fee</th><th className="num">Result</th><th>By</th></tr></thead>
          <tbody>
            {[...account.fills].reverse().slice(0, 300).map((fill) => (
              <tr key={fill.id}>
                <td>{formatDateTime(fill.time, 'local')}</td>
                <td>{fill.symbol}</td>
                <td className={fill.side === 'buy' ? 'up' : 'down'}>{fill.side}</td>
                <td className="num">{fill.qty.toLocaleString('en-US', { maximumSignificantDigits: 6 })}</td>
                <td className="num">{formatPrice(fill.price)}</td>
                <td className="num">{formatMoney(fill.fee)}</td>
                <td className={`num ${fill.realized > 0 ? 'up' : fill.realized < 0 ? 'down' : ''}`}>{fill.realized ? money(fill.realized) : ''}</td>
                <td>{fill.source === 'manual' ? 'you' : 'strategy'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : <p className="bench-note pad">No fills yet.</p>)}

      {view === 'account' && (
        <div className="account-form">
          <p className="bench-note">A pretend dollar account kept in this browser. It started {formatDateTime(account.created, 'local')} with {formatMoney(account.start)}. Fees paid so far: {formatMoney(fees)}.</p>
          <div className="cost-grid">
            <div className="cost-field"><label htmlFor="pa-fee">Fee per trade</label><span className="with-suffix"><input id="pa-fee" type="number" min={0} step={1} defaultValue={account.feeBps} onBlur={(event) => setNumber('feeBps', event.target.value)} /><small>bps</small></span></div>
            <div className="cost-field"><label htmlFor="pa-slip">Slippage</label><span className="with-suffix"><input id="pa-slip" type="number" min={0} step={1} defaultValue={account.slippageBps} onBlur={(event) => setNumber('slippageBps', event.target.value)} /><small>bps</small></span></div>
            <div className="cost-field"><label htmlFor="pa-lev">Max leverage</label><span className="with-suffix"><input id="pa-lev" type="number" min={0.1} max={20} step={0.5} defaultValue={account.leverage} onBlur={(event) => setNumber('leverage', event.target.value)} /><small>×</small></span></div>
          </div>
          <h4>Start over</h4>
          <div className="reset-row">
            <label htmlFor="pa-start" className="visually-hidden">Starting cash</label>
            <span className="with-suffix"><small>$</small><input id="pa-start" type="number" min={100} step={1000} value={startText} onChange={(event) => setStartText(event.target.value)} /></span>
            {confirmReset ? (
              <>
                <button type="button" className="button danger small" onClick={() => { stopAllBots(); resetAccount(Math.max(100, Number(startText) || 10_000)); setConfirmReset(false); }}>Erase positions, orders and journal</button>
                <button type="button" className="button ghost small" onClick={() => setConfirmReset(false)}>Keep</button>
              </>
            ) : <button type="button" className="button ghost small" onClick={() => setConfirmReset(true)}>Reset account</button>}
          </div>
        </div>
      )}
    </div>
  );
}
