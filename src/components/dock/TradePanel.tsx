import { useEffect, useMemo, useState } from 'react';
import { formatMoney, formatPercent, formatPrice, priceDecimals } from '../../domain/format';
import { quoteKey, useQuotes } from '../../data/priceHub';
import { buyingPower, equity, MOODS, openPnl, tradable, type Mood, type OrderType, type Side } from '../../trade/paper';
import { cancel, closeAt, currentPrices, paper, submitOrder } from '../../state/paper';
import { useStore } from '../../state/store';
import { activePaneView, runtimes, workspace } from '../../state/workspace';

const RISK_STEPS = [10, 25, 50, 100];

function parse(text: string): number | undefined {
  const n = Number(text.replace(/,/g, ''));
  return text.trim() !== '' && Number.isFinite(n) ? n : undefined;
}

/** Paper order ticket for the active chart's market. */
export default function TradePanel() {
  const ws = useStore(workspace);
  const runtime = useStore(runtimes, (all) => all[activePaneView(ws).id]);
  const account = useStore(paper);
  const instrument = runtime?.instrument ?? activePaneView(ws).instrument;
  const key = quoteKey(instrument);
  const list = useMemo(() => [instrument], [instrument]);
  const quoteMap = useQuotes(list);
  const last = quoteMap[key]?.price ?? runtime?.lastPrice;
  const decimals = runtime?.decimals ?? priceDecimals(last ?? 1);

  const [side, setSide] = useState<Side>('buy');
  const [type, setType] = useState<OrderType>('market');
  const [unit, setUnit] = useState<'usd' | 'qty'>('usd');
  const [amount, setAmount] = useState('1000');
  const [price, setPrice] = useState('');
  const [tp, setTp] = useState('');
  const [sl, setSl] = useState('');
  const [why, setWhy] = useState('');
  const [mood, setMood] = useState<Mood | undefined>();
  const [error, setError] = useState<string>();

  // A new market starts with an empty price field.
  useEffect(() => {
    setPrice('');
    setError(undefined);
  }, [key]);

  const prices = currentPrices();
  const eq = equity(account, prices);
  const power = buyingPower(account, prices);
  const position = account.positions[key];
  const orders = account.orders.filter((order) => order.key === key);
  const entry = type === 'market' ? last : parse(price) ?? last;
  const raw = parse(amount);
  const qty = raw === undefined || !entry ? undefined : unit === 'usd' ? raw / entry : raw;
  const notional = qty !== undefined && entry ? qty * entry : undefined;
  const fee = notional ? notional * (account.feeBps / 10_000) : 0;
  const long = side === 'buy';
  const tpPct = parse(tp);
  const slPct = parse(sl);
  const tpPrice = tpPct && entry ? entry * (1 + (long ? tpPct : -tpPct) / 100) : undefined;
  const slPrice = slPct && entry ? entry * (1 - (long ? slPct : -slPct) / 100) : undefined;
  const riskDollars = slPct && notional ? (notional * slPct) / 100 : undefined;
  const lastTrade = [...account.trades].reverse().find((trade) => trade.closed !== undefined);
  const recentLoss = lastTrade && lastTrade.realized < 0 && Date.now() - (lastTrade.closed ?? 0) < 10 * 60_000 ? lastTrade : undefined;

  if (!tradable(instrument)) {
    return (
      <div className="ticket">
        <p className="dock-empty">Paper trading uses a dollar account, and {instrument.symbol} is priced in {instrument.quote || 'an unknown currency'}. Open a market priced in USD, USDT or USDC to trade it on paper.</p>
      </div>
    );
  }

  const submit = () => {
    if (qty === undefined) {
      setError('Enter an amount.');
      return;
    }
    const problem = submitOrder({
      instrument, key, side, type, qty,
      price: type === 'market' ? undefined : parse(price),
      takeProfit: tpPrice, stopLoss: slPrice,
      note: why.trim() || undefined, mood,
    });
    setError(problem);
    if (!problem) {
      // Brackets and notes belong to this order, not the next one.
      setWhy('');
      setMood(undefined);
      setTp('');
      setSl('');
    }
  };

  const fillShare = (pct: number) => {
    const money = (power * pct) / 100;
    setUnit('usd');
    setAmount(String(Math.floor(money * 100) / 100));
  };

  const switchUnit = () => {
    if (!entry || raw === undefined) {
      setUnit(unit === 'usd' ? 'qty' : 'usd');
      return;
    }
    if (unit === 'usd') {
      setAmount(String(+(raw / entry).toPrecision(6)));
      setUnit('qty');
    } else {
      setAmount(String(Math.round(raw * entry * 100) / 100));
      setUnit('usd');
    }
  };

  const pnl = position ? openPnl(position, prices) : 0;

  return (
    <div className="ticket">
      <div className="ticket-account">
        <div><span>Equity</span><strong>{formatMoney(eq)}</strong></div>
        <div><span>Since start</span><strong className={eq >= account.start ? 'up' : 'down'}>{formatPercent((eq / account.start - 1) * 100, 2)}</strong></div>
        <div><span>Free to use</span><strong>{formatMoney(power)}</strong></div>
      </div>

      <div className="ticket-market">
        <strong>{instrument.base}</strong><small>/{instrument.quote}</small>
        <span className="ticket-last">{last ? formatPrice(last, decimals) : '—'}</span>
      </div>

      <div className="side-switch" role="radiogroup" aria-label="Side">
        <button type="button" role="radio" aria-checked={long} className={long ? 'on buy' : ''} onClick={() => setSide('buy')}>Buy</button>
        <button type="button" role="radio" aria-checked={!long} className={!long ? 'on sell' : ''} onClick={() => setSide('sell')}>Sell</button>
      </div>

      <div className="segmented mini full" role="radiogroup" aria-label="Order type">
        {(['market', 'limit', 'stop'] as OrderType[]).map((item) => (
          <button
            key={item}
            type="button"
            role="radio"
            aria-checked={type === item}
            className={type === item ? 'on' : ''}
            onClick={() => {
              setType(item);
              if (item !== 'market' && !price && last) setPrice(formatPrice(last, decimals).replace(/,/g, ''));
            }}
          >
            {item === 'market' ? 'Market' : item === 'limit' ? 'Limit' : 'Stop'}
          </button>
        ))}
      </div>
      <p className="ticket-hint">
        {type === 'market' && 'Fills now at the last price.'}
        {type === 'limit' && (long ? 'Buys when price falls to your price or lower.' : 'Sells when price rises to your price or higher.')}
        {type === 'stop' && (long ? 'Buys when price rises to your price, to join a move.' : 'Sells when price falls to your price, to cut a loss or join a drop.')}
      </p>

      {type !== 'market' && (
        <label className="ticket-field">
          <span>{type === 'limit' ? 'Limit price' : 'Stop price'}</span>
          <input inputMode="decimal" value={price} onChange={(event) => setPrice(event.target.value)} />
        </label>
      )}

      <div className="ticket-field">
        <span>Amount</span>
        <div className="amount">
          <input inputMode="decimal" aria-label={unit === 'usd' ? 'Amount in dollars' : `Amount in ${instrument.base}`} value={amount} onChange={(event) => setAmount(event.target.value)} />
          <button type="button" className="unit" onClick={switchUnit} title="Switch between dollars and units">{unit === 'usd' ? 'USD' : instrument.base}</button>
        </div>
        <div className="steps" aria-label="Share of the money free to use">
          {RISK_STEPS.map((pct) => <button key={pct} type="button" onClick={() => fillShare(pct)}>{pct}%</button>)}
        </div>
      </div>

      <div className="ticket-brackets">
        <label className="ticket-field">
          <span>Take profit %</span>
          <input inputMode="decimal" placeholder="none" value={tp} onChange={(event) => setTp(event.target.value)} />
          {tpPrice && <small>at {formatPrice(tpPrice, decimals)}</small>}
        </label>
        <label className="ticket-field">
          <span>Stop loss %</span>
          <input inputMode="decimal" placeholder="none" value={sl} onChange={(event) => setSl(event.target.value)} />
          {slPrice && <small>at {formatPrice(slPrice, decimals)}</small>}
        </label>
      </div>

      <details className="ticket-mind">
        <summary>Why this trade?</summary>
        <textarea rows={2} placeholder="Your reason, in a line. The journal keeps it next to the result." value={why} onChange={(event) => setWhy(event.target.value)} />
        <div className="mood-chips" role="radiogroup" aria-label="How you feel">
          {MOODS.map((item) => (
            <button key={item.id} type="button" role="radio" aria-checked={mood === item.id} className={mood === item.id ? 'on' : ''} onClick={() => setMood(mood === item.id ? undefined : item.id)}>{item.label}</button>
          ))}
        </div>
      </details>

      {recentLoss && (
        <p className="ticket-nudge">Your last trade closed at {formatMoney(recentLoss.realized, true)} a few minutes ago. Trades opened right after a loss are marked in the journal, so you can see how they do.</p>
      )}

      <div className="ticket-preview">
        {qty !== undefined && entry ? (
          <>
            <span>{qty.toLocaleString('en-US', { maximumSignificantDigits: 6 })} {instrument.base} ≈ {formatMoney(notional ?? 0)}</span>
            <span>fee {formatMoney(fee)}{riskDollars ? ` · risks ${formatMoney(riskDollars)}${eq > 0 ? ` (${((riskDollars / eq) * 100).toFixed(1)}% of equity)` : ''}` : ''}</span>
          </>
        ) : <span>Enter an amount</span>}
      </div>
      {error && <p className="ticket-error" role="alert">{error}</p>}
      <button type="button" className={`button ticket-go ${long ? 'buy' : 'sell'}`} onClick={submit} disabled={!quoteMap[key]?.price}>
        {quoteMap[key]?.price ? <>{long ? 'Buy' : 'Sell'} {instrument.base}{type !== 'market' ? ` ${type}` : ''} <small>paper</small></> : 'Waiting for a live price…'}
      </button>

      {position && (
        <div className="ticket-position">
          <div>
            <span className={position.qty > 0 ? 'up' : 'down'}>{position.qty > 0 ? 'Long' : 'Short'}</span> {Math.abs(position.qty).toLocaleString('en-US', { maximumSignificantDigits: 6 })} {instrument.base} at {formatPrice(position.avg, decimals)}
          </div>
          {last && (
            <div className={pnl >= 0 ? 'up' : 'down'}>
              {formatMoney(pnl, true)} ({formatPercent(((last / position.avg - 1) * 100) * Math.sign(position.qty), 2)})
            </div>
          )}
          <button type="button" className="button ghost small" onClick={() => closeAt(key)}>Close</button>
        </div>
      )}
      {orders.length > 0 && (
        <ul className="ticket-orders">
          {orders.map((order) => (
            <li key={order.id}>
              <span>{order.label ?? `${order.side === 'buy' ? 'Buy' : 'Sell'} ${order.type}`}</span>
              <span>{order.qty.toLocaleString('en-US', { maximumSignificantDigits: 5 })} at {formatPrice(order.price ?? 0, decimals)}</span>
              <button type="button" className="text-button" onClick={() => cancel(order.id)}>Cancel</button>
            </li>
          ))}
        </ul>
      )}
      <p className="ticket-foot">
        Paper money only. Orders fill on live prices in this browser while DollarBars is open.{' '}
        <button type="button" className="text-button" onClick={() => workspace.patch({ drawerOpen: true, drawerTab: 'orders' })}>All positions</button>
      </p>
    </div>
  );
}
