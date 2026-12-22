import { useEffect } from 'react';
import { LogoMark } from './Logo';

export function HelpDialog({ onClose }: { onClose: () => void }) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="overlay" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <article className="help" role="dialog" aria-modal="true" aria-labelledby="help-title">
        <header className="drawer-head">
          <h2 id="help-title">Reading the chart</h2>
          <button type="button" className="icon-text" onClick={onClose}>Close <kbd>Esc</kbd></button>
        </header>
        <div className="help-figure"><LogoMark size={44} /><p>Same money, different amounts of time.</p></div>
        <p>
          Every candle here holds the <strong>same amount of traded money</strong>, not the same amount of time.
          When trading is frantic, a few minutes fill a candle and the chart stretches out so you can see the detail.
          When the market is quiet, hours collapse into a single candle.
        </p>
        <p>
          The bottom axis shows when each candle <em>started</em>. Gaps between those times are uneven on purpose.
          The strip under the chart shows how long each candle took to fill; amber marks the fast ones.
        </p>
        <h3>Candle size</h3>
        <p>
          <strong>1×</strong> is the busiest single minute in the loaded history, so no minute ever has to be split.
          2×, 5× and 10× make each candle hold that much more, for a calmer, longer view.
        </p>
        <h3>Indicators</h3>
        <p>
          RSI, MACD, moving averages, bands and the rest are worked out on these dollar candles, not on clock time.
          RSI 14 looks back over 14 equal slices of money traded, so a quiet night can't stretch it out and a busy hour
          gets the weight its trading deserves. Add, hide and tune them under <strong>Indicators</strong>, or click a
          reading on the chart.
        </p>
        <h3>Live updates</h3>
        <p>
          The last candle keeps filling as trades arrive. Its dashed outline in the side panel means the current minute
          is still trading and may change. Binance streams; other sources refresh every few seconds.
        </p>
        <h3>Paper trading</h3>
        <p>
          The <b>Paper trade</b> panel buys and sells with pretend money at live prices: market, limit and stop orders,
          take profit and stop loss, and a journal of why you took each trade. Orders show on the chart, and you can drag
          them. Everything stays in this browser.
        </p>
        <h3>Scripts</h3>
        <p>
          The script editor (<kbd>E</kbd>) runs your own JavaScript indicators and strategies on dollar candles, off the
          main thread. A script can use another one as a building block, read several markets at once, and be tested on
          history before it trades on paper.
        </p>
        <h3>Growth Compass</h3>
        <p>
          <b>Growth Compass</b> reads how much of your money to hold in a market for the fastest long-run growth after
          costs. It starts from half and leans in when dollar candles fill faster than usual, out when they slow. It is
          an indicator (<kbd>I</kbd>, under Allocation) and a panel (<kbd>G</kbd>) that also weighs the chart’s market
          against your watchlist. It learns from the history the chart has loaded, so 90 days reads best. A research
          tool, not financial advice.
        </p>
        <h3>Liquidity Map</h3>
        <p>
          <b>Liquidity Map</b> (<kbd>I</kbd>, under Liquidity) shades the chart where money has changed hands. Each dollar
          candle is laid over the prices it traded through and carried forward in time. Old money fades the way people let
          go of a position, and part of it leaves when price comes back through its level. Dark bands are where buyers and
          sellers kept meeting; price tends to slow down there and slide through the light gaps. Bars on the right edge show
          the same money price by price for the last candle on screen. It is drawn from dollar candles, not from an order
          book, and it is a map rather than a signal.
        </p>
        <h3>Buyers and sellers</h3>
        <p>
          Every dollar candle holds the same money, so on Binance the part that still differs is who pushed: how much of it
          takers bought (lifting the ask) and how much they sold (hitting the bid). The candle details show the split, and
          three indicators (<kbd>I</kbd>, under Buyers and sellers) read it: <b>Buyers vs sellers</b> per candle,
          <b> Cumulative delta</b>, and <b>Backed move</b>, which splits a move into the part the flow paid for and the part
          it did not. In tests on 65 markets the unpaid part was given back more than the paid part. Other sources do not
          report the split, so these stay empty there.
        </p>
        <h3>News and flow</h3>
        <p>
          <b>News &amp; flow</b> measures what happened after each headline or event you note: the move, and how much faster
          money came in. Bursts are the stretches where candles filled several times faster than usual. The
          <b> Flow screener</b> finds the markets where that is happening now.
        </p>
        <h3>Compare and replay</h3>
        <p>
          <b>Compare</b> draws other markets under the chart, read at the close of this market’s dollar candles, with how
          closely each moves in step. <b>Replay</b> hides the future and steps through the past one candle at a time; buy
          or sell along the way to practise your calls.
        </p>
        <h3>Your data</h3>
        <p>
          Everything you make stays in this browser. <b>Settings → Backup</b> saves it all to one file and restores it
          anywhere. <b>Copy link</b> in the script editor puts a script inside a link, so you can send it to someone with no
          server in between; they see the code before adding it.
        </p>
        <h3>Keyboard</h3>
        <dl className="keys">
          <dt><kbd>/</kbd></dt><dd>Choose a market</dd>
          <dt><kbd>Ctrl</kbd> <kbd>K</kbd></dt><dd>Search commands and markets</dd>
          <dt><kbd>1</kbd>–<kbd>5</kbd></dt><dd>History window</dd>
          <dt><kbd>F</kbd></dt><dd>Fit the whole history</dd>
          <dt><kbd>L</kbd></dt><dd>Jump to the latest candles</dd>
          <dt><kbd>I</kbd></dt><dd>Indicators</dd>
          <dt><kbd>E</kbd></dt><dd>Script editor</dd>
          <dt><kbd>C</kbd></dt><dd>Compare with another market</dd>
          <dt><kbd>R</kbd></dt><dd>Replay; then <kbd>Space</kbd> plays, <kbd>←</kbd> <kbd>→</kbd> step</dd>
          <dt><kbd>W</kbd> <kbd>T</kbd> <kbd>N</kbd> <kbd>A</kbd> <kbd>S</kbd></dt><dd>Watchlist, paper trade, news, alerts, screener</dd>
          <dt><kbd>G</kbd></dt><dd>Growth Compass: how much to hold</dd>
          <dt><kbd>Alt</kbd> + letter</dt><dd>Drawing tools (<kbd>Alt</kbd> <kbd>T</kbd> trend line)</dd>
          <dt><kbd>Esc</kbd></dt><dd>Close any panel</dd>
        </dl>
        <p className="help-small">Not investment advice. <a href="https://cahitkarahan.com/projects/dollarbars/" target="_blank" rel="noopener noreferrer">How volume bars work · Cahit Karahan</a> · <a href="https://tradeevo.cahitkarahan.com/" target="_blank" rel="noopener noreferrer">Explore Trade-Evo Lab</a>. Source code on <a href="https://github.com/theomgdev/DollarBars" target="_blank" rel="noreferrer">GitHub</a>.</p>
      </article>
    </div>
  );
}
