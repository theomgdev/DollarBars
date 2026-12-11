# DollarBars

A professional, open-source market-structure microscope: candles whose horizontal axis is
**traded dollar volume**, not time. Instead of "one candle per minute," DollarBars gives you
"one candle per fixed dollar amount traded" — so a liquidation cascade stretches into dozens
of detailed candles while a quiet overnight session compresses into one or two. It is the
closest thing to a volume fisheye lens for price action.

**Live demo:** https://theomgdev.github.io/DollarBars/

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
   to split a source minute into a synthetic sub-candle. This is the "unit" the spec asked for:
   "mum başına maksimum hacim... bizim hacim birimimiz."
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

### Yahoo Finance proxy (stocks and indices)

Yahoo sends no CORS headers, so the browser needs a relay. `proxy/cloudflare-worker.js` is a
ready Cloudflare Worker that forwards only the public market-data endpoints DollarBars uses
(Yahoo chart and search, plus the exchanges' candle and ticker endpoints):

1. On a free Cloudflare account: Workers & Pages → Create → Worker, paste the file, Deploy.
2. In DollarBars → Settings → "CORS proxy for Yahoo Finance", paste
   `https://<your-worker>.workers.dev/?url={url}` and press "Test with S&P 500".
3. Optionally set the worker variable `ALLOWED_ORIGIN` to your DollarBars address.

The proxy setting is kept in your browser only. Other sources also retry through it if your
network blocks them.

## Using it

- **Choose a market:** click the market name or press `/`. Pick a source on the left; search or
  type any symbol the source supports.
- **History** (1D to 90D) and **candle size** (1× to 25× the busiest minute) are in the toolbar.
  Your choice is kept in the address, so a link reopens the same view.
- **Live:** the status next to the price says whether data is streaming, polling, reconnecting,
  paused (hidden tab) or offline. The candle that is still filling is shown in the side panel.
- **Indicators:** press `I` or the Indicators button. 23 studies in five groups: SMA, EMA, WMA,
  Hull and rolling VWAP; Bollinger, Keltner and Donchian; Parabolic SAR, SuperTrend, Ichimoku, ADX/DMI
  and Aroon; RSI, MACD, Stochastic, Stochastic RSI, CCI, Williams %R and rate of change; ATR, MFI and
  OBV. Each one can be switched on and off, tuned and recoloured, and several copies can run side by
  side (EMA 21 and EMA 50, say). Overlays sit on the price; oscillators get their own pane, and the
  pane edges can be dragged. Click a reading on the chart to edit that study.
  Every length counts **dollar candles**, not minutes: RSI 14 is the last 14 equal slices of money
  traded. Volume-weighted studies (MFI, OBV, VWAP) are offered too, with a note that they mostly track
  price here, since every candle holds about the same money.
- **Settings:** ink or paper theme, candle colours, local time or UTC, the time-per-candle strip,
  the proxy, the Twelve Data key, and clearing downloaded history.
- **Keys:** `/` market, `1`–`5` history, `F` fit all, `L` latest, `I` indicators, `?` help, `Esc` close.

## Stack

- React 19 + TypeScript, Vite build
- [`lightweight-charts`](https://github.com/tradingview/lightweight-charts) (TradingView's own
  open-source charting library) rendering the candles on an **ordinal** (volume-bucket) axis
- Vitest for the domain logic and data-pagination test suites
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
  domain/      volume-bar algorithm, live-minute merge, formatting, and their tests
  data/        HTTP errors, session history cache and paging, provider adapters
  hooks/       market data + live updates, settings, recents, URL state
  components/  chart, market picker, settings, help, loading/error states, side panel
  styles/      the ink and paper themes
  App.tsx      the dashboard
proxy/         Cloudflare Worker for Yahoo Finance
```

## Deployment

Pushing to `main` runs `.github/workflows/deploy.yml`, which lints, tests, builds, and
publishes `dist/` to GitHub Pages automatically. Enable Pages → **Source: GitHub Actions** once
in the repo settings; no further manual steps are needed.

## Disclaimer

DollarBars is a market-structure visualization tool. Nothing here is investment advice.
