const CTX: Array<[string, string]> = [
  ['bar', 'open, high, low, close, volume (money traded), buy and sell (money bought and sold by takers; NaN off Binance), baseVolume, duration (ms to fill), minutes, time (close), startTime, live'],
  ['past(n)', 'the candle n back, or undefined'],
  ['ta', 'indicators that keep their own memory: ta.ema(bar.close, 20)'],
  ['inputs', 'your settings, as declared in inputs: { … }'],
  ['state', 'an object kept between candles, for your own counters'],
  ['plot(key, value, { color, style })', "style: 'line', 'histogram' or 'dots'"],
  ['mark(text, { position, shape, color })', 'a label on this candle'],
  ['alert(message)', 'raised when a live candle closes'],
  ['use(name, inputs)', 'runs another script or a built-in indicator and returns its values for this candle'],
  ['position, equity', 'strategies: weight held now and account value'],
  ['log(…)', 'writes to the Log tab'],
];

const TA: Array<[string, string]> = [
  ['Averages', 'sma ema rma wma hma vwap(len)'],
  ['Range', 'highest lowest stdev atr(len) tr() bb(v,len,mult)'],
  ['Momentum', 'rsi roc change macd(v,f,s,sig) stoch(len,k,d)'],
  ['Signals', 'crossover crossunder cross rising falling'],
  ['Memory', 'prev(v,n) cum barssince valuewhen nz'],
  ['Statistics', 'zscore percentrank correlation linreg'],
  ['Structure', 'pivothigh(l,r) pivotlow(l,r)'],
  ['Money flow', 'tempo(lookback): fill speed vs normal; hours(): hours in the candle'],
];

/** Short cheat sheet for the script API. */
export function Reference() {
  return (
    <div className="reference">
      <p className="bench-note">A script calls <code>indicator(&#123; … &#125;)</code> or <code>strategy(&#123; … &#125;)</code>. <code>onBar(ctx)</code> runs once per candle, oldest first.</p>
      <dl>
        {CTX.map(([term, text]) => (<div key={term}><dt><code>{term}</code></dt><dd>{text}</dd></div>))}
      </dl>
      <h5>Indicators return</h5>
      <p className="bench-note">A number draws one line. An object draws one line per key: <code>return &#123; fast, slow &#125;</code>.</p>
      <h5>Strategies return</h5>
      <p className="bench-note">The share of equity to hold after this candle: 1 long, 0 flat, −1 short, 0.5 half. Return nothing to keep the position. Orders fill at the next minute's open.</p>
      <p className="bench-note">Several markets: add <code>universe: ['BTCUSDT', 'ETHUSDT']</code>. Then <code>onTicker(ctx)</code> scores each market, and <code>onPortfolio(&#123; raw &#125;)</code> turns those scores (by symbol) into weights by symbol.</p>
      <h5>ta functions</h5>
      <dl>
        {TA.map(([term, text]) => (<div key={term}><dt>{term}</dt><dd><code>{text}</code></dd></div>))}
      </dl>
      <h5>Building blocks</h5>
      <p className="bench-note"><code>use('rsi', &#123; length: 7 &#125;).value</code> reads a built-in. <code>use('Trend rider').weight</code> is the position another strategy holds now (its last wish; 0 when out), and <code>.signal</code> is what it returned on this candle, so one strategy can combine others. Call <code>ta</code> and <code>use()</code> before any <code>if</code>: they must run in the same order on every candle.</p>
    </div>
  );
}
