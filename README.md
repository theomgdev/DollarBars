# DollarBars

A professional, open-source market-structure microscope: candles whose horizontal axis is
**traded dollar volume**, not time. Instead of "one candle per minute," DollarBars gives you
"one candle per fixed dollar amount traded" — so a liquidation cascade stretches into dozens
of detailed candles while a quiet overnight session compresses into one or two. It is the
closest thing to a volume fisheye lens for price action.

**Live demo:** https://dollarbars.cahitkarahan.com/

Turkish version: [README_TR.md](README_TR.md)

DollarBars is also a full trading workspace built on those candles: multi-chart layouts,
indicators, drawings, paper trading, JavaScript strategies that use each other as building
blocks, news impact, a flow screener, market comparison and replay practice. It is a static
site with no backend; everything runs in your browser.

## Why volume bars instead of time bars

A time-based candle (1m, 1h, 1d) tells you what happened *in a fixed duration*, regardless of
how much actually traded. That means:

- A violent, high-volume liquidation event and a dead, illiquid hour both get exactly one
  candle on a 1h chart — even though one contains 100x more information.
- Classic statistical assumptions behind many indicators (roughly i.i.d., closer-to-normal
  returns) hold up better when bars are sampled by *activity* instead of by the clock
  — a long-known idea in market microstructure research (dollar/volume bars).

DollarBars instead asks: *"how much 1-minute source data does it take, in dollar terms, to
reach a fixed volume budget?"* and emits a candle exactly when that budget is reached. High-flow
periods zoom in; quiet periods zoom out. Nothing about the underlying price action is invented —
every bar is built strictly from real, already-closed 1-minute OHLCV candles.

## How a volume bar is built

1. **Source resolution.** We pull 1-minute OHLCV candles, the finest granularity the public
   market APIs serve, for the chosen window.
2. **The volume unit.** For the loaded history we find the single 1-minute candle with the
   **largest executed quote (dollar) volume**. That value becomes our indivisible unit — by
   construction no other minute in the dataset can exceed it, so a dollar bar is *never* forced
   to split a source minute into a synthetic sub-candle.
3. **Accumulation.** Starting an empty bar, we add 1-minute candles in chronological order,
   tracking running OHLC and summed quote volume. The instant accumulated volume reaches the
   target threshold (`unit × scale multiplier`), the bar closes and a new one begins.
4. **No fabrication.** A single minute is always kept whole. If it pushes a bar over its
   threshold, the bar simply closes slightly over target rather than being sliced — we do not
   invent an intra-minute price path, because 1-minute OHLCV carries no tick-level ordering
   information to split correctly.

See `src/domain/volumeBars.ts` for the full algorithm and `src/domain/volumeBars.test.ts` for
the behavioral proofs (conservation of volume, OHLC-extreme correctness, chronological
ordering, boundary handling).

## Data sources

Everything runs in the browser; there is no backend. Each source is a small adapter in
`src/data/providers/` that returns closed 1-minute candles and, where it can, live updates.

| Source | Markets | 1-minute history | Turnover | Live | Setup |
|---|---|---|---|---|---|
| Binance | Spot crypto | 90 days (app limit) | Native (quote volume) | WebSocket stream | None. Falls back to `data-api.binance.vision` on regional blocks |
| Bybit | Spot crypto | 90 days (app limit) | Native | Polls every 10 s | None |
| OKX | Spot crypto | 30 days (app limit) | Native | Polls every 10 s | None |
| Coinbase Exchange | Spot crypto | 30 days (app limit) | Estimated | Polls every 10 s | None |
| Yahoo Finance | Stocks, ETFs, indices, futures, FX, worldwide (e.g. `AAPL`, `^GSPC`, `XU100.IS`) | About 30 days | Estimated | Polls every 15 s (exchange delays apply) | Your own CORS proxy, see below |
| Twelve Data | Stocks, ETFs, indices, FX, crypto | Depends on plan | Estimated | Polls every 60 s | Free API key from twelvedata.com |

"Estimated" means the source reports shares or coins rather than money, so turnover is
approximated as `volume × (high + low + close) / 3` and the app labels it as an estimate.

Whether a crypto exchange answers a web page directly (CORS) can change, and can depend on the
country. In a test from a US cloud browser on 11 Dec 2026, Binance and OKX loaded directly;
Bybit and Coinbase did not ("Failed to fetch"), which may be a regional block or missing CORS
headers. If a source is unreachable, the app says so and retries through your proxy when one
is set.

### Why not ccxt or yfinance?

- **yfinance** is a Python library; it can't run in a browser. Its data comes from Yahoo's chart
  API, which DollarBars calls directly through your proxy instead.
- **ccxt** does run in a browser, but it adds megabytes to the page and still can't get around an
  exchange's missing CORS headers. Small direct adapters do the same job for the few endpoints
  DollarBars needs.

### CORS proxy (stocks, indices and news)

Yahoo and most news feeds send no CORS headers, so the browser needs a relay.
`proxy/cloudflare-worker.js` is a ready Cloudflare Worker that forwards only the public,
read-only endpoints DollarBars uses: Yahoo chart and search, the exchanges' candle and ticker
endpoints, and the built-in news feeds (CoinDesk, Cointelegraph, Decrypt, Yahoo Finance
headlines, GDELT).

1. On a free Cloudflare account: Workers & Pages → Create → Worker, paste the file, Deploy.
2. In DollarBars → Settings → "CORS proxy for Yahoo Finance and news", paste
   `https://<your-worker>.workers.dev/?url={url}` and press "Test with S&P 500".
3. Optional worker variables:
   - `ALLOWED_ORIGIN`: your DollarBars address, so other sites can't use the worker.
   - `FEED_HOSTS`: extra RSS hosts you add in the News panel, comma separated
     (for example `www.ft.com,feeds.bbci.co.uk`).

Without a proxy, the News panel still shows the events you add and any feed that answers the
browser directly, and says plainly which sources need the proxy. Other sources also retry
through the proxy when your network blocks them. The proxy address is kept in your browser only.

## What you can do

Everything below runs on dollar candles. There are no timeframes: you change how much history
is loaded and how much money each candle holds, and zoom in or out with the mouse.

| Area | What it does | Where |
|---|---|---|
| Charts | 1, 2, 3 or 4 charts side by side, each with its own market, history and candle size. Optional linked crosshairs and "same market everywhere". While you hover, the price axis shows the hovered candle's close and each line's value there | Layout menu, top right |
| Growth Compass | How much of your money to hold for the fastest long-run growth after costs, leaning with how fast dollar candles fill, on one market (indicator) or a basket of the chart's market and your watchlist (panel). Tested on 65 Binance markets, 44 of them never used while building it | `I` → Allocation, `G` |
| Liquidity Map | Shades the chart where money has changed hands: each dollar candle is laid over the prices it traded through and carried forward in time, so dark bands show where buyers and sellers kept meeting and light gaps where price slid through | `I` → Liquidity |
| Buyers and sellers | On Binance, how much of each dollar candle takers bought and sold: in the candle details, as *Buyers vs sellers*, *Cumulative delta* and *Backed move* (the part of a move the flow paid for and the part it did not), in the flow screener and in scripts | `I` → Buyers and sellers |
| Indicators | 28 built-in studies (Growth Compass, Liquidity Map, Buyers vs sellers, Cumulative delta, Backed move, SMA, EMA, WMA, Hull, VWAP, Bollinger, Keltner, Donchian, SAR, SuperTrend, Ichimoku, ADX/DMI, Aroon, RSI, MACD, Stochastic, Stoch RSI, CCI, Williams %R, ROC, ATR, MFI, OBV). Several copies of one study can run at once | `I` |
| Drawings | Trend line, ray, horizontal and vertical lines, box, Fibonacci, measure (move, time and money traded), anchored VWAP, notes. Drag, restyle, lock, hide; kept per market | Left rail, `Alt` + letter |
| Paper trading | Pretend money at live prices: market, limit and stop orders, take profit and stop loss, fees, slippage and leverage you set. Orders sit on the chart and can be dragged. A journal keeps why you took each trade | `T` |
| Scripts | Your own JavaScript indicators and strategies, run off the main thread. Scripts call each other as building blocks, trade one market or many, are tested on history with a full report, and can run live on paper as bots | `E` |
| Alerts | Price crosses, rises to, falls to, touches a drawn line, or "money rushes in" (a candle filled faster than a set number of minutes). Browser notifications when allowed | `A` |
| News and flow | Headlines from crypto and stock feeds plus GDELT world news, and events you add yourself. Each item gets the move after it and how much faster money arrived, ranked against that market's own ordinary moves. Bursts mark stretches where candles filled several times faster than usual. The moment you pick is drawn larger and orange on the chart, and clicking a news mark on the chart picks its row | `N` |
| Flow screener | Scans a list of markets for where money is arriving fastest right now, with the move and the bursts behind it | `S` |
| Compare | Up to three other markets drawn under the chart as % change, read at the close of this chart's dollar candles, with how closely each moves in step | `C` |
| Replay | Hides the future and steps through the past one candle at a time, or plays it at 1× to 10×. Buy, sell, flip and close along the way to practise; your calls are scored | `R`, then `Space`, `←` `→` |
| Watchlist | Lists with live last price, 24 h change and turnover. Drag rows to reorder | `W` |
| Command palette | Every market and every command in one search box | `Ctrl` `K` |
| Backup | Saves every script, drawing, alert, watchlist, paper account and layout to one file, and restores it in any browser | Settings |
| Install as an app | The site can be installed from the browser's menu and opens in its own window. Its own files are cached so it opens without a network; market data is never cached by the worker | Browser menu → Install |
| Script links | Puts a script inside a link (compressed, after the `#`, so no server ever sees it). The person who opens it reads the code before adding it | Script editor → Copy link |

### Growth Compass

The platform's own study, built for dollar candles. It answers one question: **how much of your money should be in
this market for the fastest long-run growth, after trading costs?**

- **How it decides.** It starts from half your money, the share that earns the most from rebalancing when nothing is
  known, and reads the money clock: how fast each dollar candle fills against its usual pace. As candles close it
  learns, by Online Newton Step on log growth, how far to lean in when money rushes in and lean out when it dries up.
  It trades through the growth-optimal no-trade band for your cost, and holds exactly 50% until it has seen 20 days.
- **On the chart** (`I` → Allocation): one line, the share to hold now, against a dotted 50%. Above 50% it holds more
  because money is arriving faster than usual; below, less. Its settings explain how to read it, and three extra
  lines (target, universal, best fixed) can be turned on there for comparison. Hover a value for what it means.
- **For a basket** (`G`): a dial and the money clock's heartbeat for the chart's market, then the chart's market plus up
  to seven from your watchlist, mixed by how much each recipe grew (cash, equal and calm baskets, each market alone).
- **In scripts:** `use('Growth Compass').allocation` (0–100), plus `.target`, `.universal` and `.best`. The editor
  ships *Ride the compass* and *Compass basket*.

What the tests found, on 22 Binance markets it had never seen, with a 0.1% cost per trade (gain in yearly log growth
over a rebalanced 50% with the same band, and how many markets it won):

| Fresh markets | 2020–26 | 2023–26 | 2020–22 |
|---|---|---|---|
| Growth Compass, long history | +0.048 | +0.073 (15 of 22) | +0.005 |
| As the chart sees it, 90 days | +0.016 | +0.042 (17 of 22) | −0.026 |

On a third set of 22 markets added later (none used before), it was again ahead of 50% in 2023–26 (+0.046, 12 of 22;
+0.025 as the chart sees it) and behind in 2020–22 (−0.029), +0.018 over 2020–26. Twelve engines were tried, including
order-flow, liquidity-sweep, absorption and "smart money" learners; only the money clock's speed held up on fresh markets,
and adding buyers/sellers flow to it made it worse on both sets it was tried on. The edge is small, mostly from 2023–26, and halves when the chart loads
only 90 days. The full study, every engine that lost and the sources are in
[research/allocation/README.md](research/allocation/README.md). It is a research tool, not financial advice.

### Liquidity Map

A dollar candle is a fixed slice of money, so the prices it traded through are where buyers and sellers met for that
slice. The Liquidity Map lays every candle over its range (half over the whole high–low, half over the body) and carries
it forward in time like a ray, so the background darkens where money keeps meeting and stays light where price slid
through. To the right of the last candle, today's map is carried forward. It is drawn from dollar candles alone, not from
an order book.

Old money fades the way people let go of a position. **Patience** (the default) fades like human memory and willpower:
quickly at first, then ever more slowly (a power law, built from many half-lives from hours to months), so most holders
are gone within days and a stubborn few wait for weeks. When price trades back through a level, 20% of the money waiting
there leaves, like holders getting out at break-even, so a band that survives several visits is a strong one. **Half-life**,
the classic steady decay, is one click away in the settings, as are the memory and the share used up on a return.

Tested on 43 Binance markets in 90-day windows as the chart loads them: when price reached a row, did it turn back first?
Thirteen fading rules were compared on 21 markets; the default was then checked once on 22 others it had never seen.

| Dark minus light band, share that turned price back (all 2020–26) | First 21 | Fresh 22 |
|---|---|---|
| Half-life 7 days (first version) | +3.1 points | +1.8 points (15 of 22 markets) |
| **Patience 3 days, 20% used on return (default)** | **+5.9 points** | **+3.5 points (19 of 22)** |

The gap is largest for bands far from the price (about 6 points). On a third set of 22 markets it shrank to +1.3 points
(+4.4 in 2020–22, −0.8 in 2023–26), so the bounce is weak. The effect that holds is on speed: allowing for how fast the
market was moving, price took about 2 to 3 times longer to get through a dark band than a light gap at the same distance,
on all 65 markets in all three sets (written down beforehand, confirmed on both fresh sets). Bars along the
right edge show the money price by price for the last candle on screen; they can be turned off in the settings. It is a map of where money
met, not a buy or sell signal. An idea to split bands by whether buyers or sellers won there looked promising on the
first 21 markets and did not hold on the fresh 22, so it is not in the app. Weighting candles by how fast they filled,
fading on a "money clock" instead of the wall clock, and telling bands apart by aggressive buyers or sellers were tried
next and all came out weaker than plain equal weights, on both sets. Bodies and wicks carry about the same information,
and a wick is no signal of its own; laying each candle over its whole range and its body together works as well as
anything tried. The default settings sit in the middle of a broad
flat area (memory 2–7 days, 10–20% used up on return all score about the same), so they are not a lucky point. Weighting
candles by real buyers/sellers flow (absorbed, followed through, laid toward the passive side) did not pass its tests
either. Details: [research/liquidity/README.md](research/liquidity/README.md).

### Buyers and sellers

Binance reports, minute by minute, the money takers bought (lifting the ask) apart from the money they sold (hitting the
bid). On a dollar chart every candle holds the same money, so this split is the part of volume that still tells candles
apart. DollarBars keeps it through the whole app: candle details, three indicators, the flow screener and scripts
(`bar.buy`, `bar.sell`, `ta.delta()`, `ta.cvd()`, `ta.backed()`). Other sources do not report it, and those views stay
empty there.

What the tests found on 65 markets (rules written before the two fresh sets were read):

| Question | Answer |
|---|---|
| Is the part of a move the flow did not pay for given back more than the part it did? | Yes, on 20–22 of 22 markets in each period of both fresh sets |
| Does buying large unpaid falls beat the same rule on the whole fall, after 12 bp a side? | Yes, in 2020–22 and 2023–26 on both fresh sets (+0.09 to +0.15 log growth a year over holding for the same time; 12–17 of 22 markets) |
| Do absorption candles (heavy one-sided flow, no move) point the next move? | No |
| Does the split, on top of the move, improve a plain direction or volatility forecast? | Barely, and not on every set |
| Does it help Tempo Compass or the Liquidity Map? | No |

Full note: [research/flow/README.md](research/flow/README.md).

### Scripts in one minute

An indicator runs once per candle, oldest first, and returns what to draw:

```js
indicator({
  name: 'Distance from fair',
  inputs: { length: 20 },
  levels: [0],
  onBar({ bar, ta, inputs }) {
    const fair = ta.ema(bar.close, inputs.length);
    return { distance: (bar.close / fair - 1) * 100 };
  },
});
```

A strategy returns how much of your equity it wants in the market after each candle closes
(1 = all in long, 0 = flat, -0.5 = half short). Orders fill at the next minute's open, so a
strategy can't trade on a price it has just seen.

```js
strategy({
  name: 'Ensemble',
  onBar({ use }) {
    const trend = use('Trend rider').weight;     // another strategy
    const panic = use('Buy the panic').weight;   // and another
    const votes = [trend, panic].filter(Number.isFinite);
    if (votes.length) return votes.reduce((a, b) => a + b, 0) / 2;
  },
});
```

- `use(name, inputs)` runs a built-in indicator or another script on the same candles and hands
  back its latest values (`.weight` for a strategy).
- `universe: ['BTCUSDT', 'ETHUSDT', ...]` with `onTicker` and `onPortfolio` trades several markets
  at once; each market makes its candles at its own pace.
- `bar` carries `open`, `high`, `low`, `close`, `volume`, `baseVolume`, `duration` (how long the
  candle took to fill), `minutes` and `live`. `ta.tempo(n)` tells you how much faster than usual
  candles are filling: the heartbeat of the market.
- The backtest report has return, Sharpe, Sortino, Calmar, drawdown, win rate, profit factor,
  exposure, the equity curve against buy-and-hold, every trade and every fill.

The editor ships with examples (Tempo, Effort vs result, Crowd mood, RSI with tempo filter,
Trend rider, Buy the panic, Breakout with flow, Ensemble, Momentum rotation) and a full
reference.

### Keyboard

| Key | Action |
|---|---|
| `/` | Choose a market |
| `Ctrl` `K` | Search commands and markets |
| `1`–`5` | History: 1, 3, 7, 30 or 90 days |
| `F` / `L` | Fit all / jump to latest |
| `I` / `E` | Indicators / script editor |
| `C` / `R` | Compare / replay |
| `W` `T` `N` `A` `S` | Watchlist, paper trade, news, alerts, screener |
| `G` | Growth Compass: how much to hold |
| `Alt` + letter | Drawing tools (`Alt` `T` trend line, `Alt` `F` Fibonacci, ...) |
| `?` / `Esc` | Help / close |

### Your data stays in your browser

There is no account and no server. Settings, watchlists, drawings, scripts, paper accounts,
alerts and news notes are kept in this browser's local storage, and downloaded history is cached
in IndexedDB so the next visit loads faster. The only requests that leave the page go to the market and news sources you use,
and through your own proxy if you set one. Clearing site data removes everything, so keep a backup (Settings → Backup).

## Stack

- React 19 + TypeScript, Vite build
- [`lightweight-charts`](https://github.com/tradingview/lightweight-charts) (TradingView's own
  open-source charting library) rendering the candles on an **ordinal** (volume-bucket) axis
- CodeMirror for the script editor; scripts run in a Web Worker
- Vitest for the domain logic, script engine, paper trading and data-paging test suites
- Zero backend — pure static site, deployable to GitHub Pages as-is

## Running locally

```bash
npm install
npm run dev       # http://localhost:5173
npm run test      # domain + paging + axis-mapping tests
npm run build     # production build to dist/
npm run lint
```

## Project layout

```
src/
  domain/      dollar-bar algorithm, indicators, Growth Compass, drawings, flow, news impact, compare
  data/        HTTP with proxy fallback, history cache and paging, providers, news feeds
  script/      script engine, TA library, backtester, Web Worker runtime, examples
  trade/       paper trading engine and journal
  state/       stores: workspace, alerts, drawings, news, paper, bots, replay, screener
  hooks/       market data, live updates, chart layers, script studies, compare, news
  components/  charts, panes, dock panels, script editor, dialogs
  styles/      the ink and paper themes
  App.tsx      the workspace
proxy/         Cloudflare Worker for Yahoo Finance, exchanges and news feeds
research/      the Growth Compass study: data builder, backtest harness and results
```

## Deployment

Pushing to `main` runs `.github/workflows/deploy.yml`, which lints, tests, builds, and
publishes `dist/` to GitHub Pages automatically. Enable Pages → **Source: GitHub Actions** once
in the repo settings; no further manual steps are needed.

## Disclaimer

DollarBars is a market-structure visualization tool. Nothing here is investment advice.
