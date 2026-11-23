# DollarBars

A professional, open-source market-structure microscope: candles whose horizontal axis is
**traded dollar volume**, not time. Instead of "one candle per minute," DollarBars gives you
"one candle per fixed dollar amount traded" — so a liquidation cascade stretches into dozens
of detailed candles while a quiet overnight session compresses into one or two. It is the
closest thing to a volume fisheye lens for price action.

**Live demo:** https://theomgdev.github.io/DollarBars/

![DollarBars](docs/preview.png)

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

1. **Source resolution.** We pull native 1-minute OHLCV candles — the finest granularity
   Binance's public REST API serves, with maximum available history, paginated to the oldest
   candle the exchange has.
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

## Data source

- **Binance Spot public REST API** (`api.binance.com`, falling back to the public
  `data-api.binance.vision` mirror on regional blocks) — no API key, native
  `Access-Control-Allow-Origin: *`, so the app runs entirely client-side with zero backend.
- Binance's kline response already carries **native executed quote-asset volume** (index 7),
  so USDT/USDC pairs need no `price × base-volume` approximation.
- History is paginated in `1,000`-candle windows (Binance's REST cap) until the full requested
  window, or the pair's full available history, is loaded.
- The instrument list is pulled live from `exchangeInfo`, covering every actively trading
  USDT/USDC/FDUSD spot pair — hundreds of pairs across majors, L1s, DeFi, and more.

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
  domain/      pure volume-bar algorithm, formatting helpers, and their tests
  data/        Binance REST client: pagination, fallback host, instrument universe
  components/  the TradingView-chart wrapper (ordinal axis mapping lives here)
  styles/      the dashboard's visual design
  App.tsx      dashboard shell: symbol search, timeframe/scale controls, right rail
```

## Deployment

Pushing to `main` runs `.github/workflows/deploy.yml`, which lints, tests, builds, and
publishes `dist/` to GitHub Pages automatically. Enable Pages → **Source: GitHub Actions** once
in the repo settings; no further manual steps are needed.

## Disclaimer

DollarBars is a market-structure visualization tool. Nothing here is investment advice.
