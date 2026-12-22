# Growth Compass: research note

Turkish version: [README_TR.md](README_TR.md)

**Question.** On any chart, how much of your money should sit in the market for the fastest long-run growth, and how
should money be split across several candidate markets? Everything below is causal (no look-ahead), net of trading
costs, and tested on years that were never used for tuning. It is research, not financial advice.

**Update, round 2 (Dec 21, 2026).** The shipped engine is now Tempo Compass, which leans away from 50% with how fast
dollar candles fill. It was the only one of twelve new engines to beat a rebalanced 50% on 22 markets never used before.
See [Round 2](#round-2-a-creative-adaptive-engine-december-21-2026). Round 1 below is kept as it was.

**Answer to round 1, in one paragraph.** No method we tested picks the best share in every market and every year, and the
literature says none can. The one that came closest is a *universal portfolio over fixed shares*: it scores holding
0%, 10%, … 100% of equity on the same dollar candles, net of costs, and holds the average share weighted by how much
each grew. Out of sample (2023 to Nov 2026, 21 Binance markets) it grew faster than buy-and-hold in 15 of 21 markets with
about a third less drawdown, and it stayed within 0.085 log-growth per year of the best fixed share chosen *in
hindsight*. It does not beat a plain, rebalanced 50% holding in those years; its edge over that came in 2020–22, when it
stepped away from markets that collapsed (LUNA, FTT). Everything that tried to time the market more actively (trend
rules, plug-in Kelly, volatility timing) lost out of sample once costs were paid.

## Data

- Binance spot, 1-minute klines from `data.binance.vision`, Jan 2020 to Nov 2026, 21 markets: BTC, ETH, BNB, XRP, ADA,
  SOL, DOGE, DOT, LTC, LINK, TRX, AVAX, BCH, ETC, XLM, FIL, UNI, ATOM, LUNA, FTT, MATIC (all against USDT). LUNA, FTT
  and MATIC are kept on purpose: they collapsed or were delisted, which keeps survivorship bias out. A halt longer
  than three days splits a ticker into separate histories (LUNA's relaunch under the same ticker is a new market).
- Dollar candles are built causally, the way the app builds them: whole minutes, a candle closes once its turnover
  reaches the threshold. The threshold is the trailing 30-day average daily turnover divided by 48, so a candle is about
  half an hour of an average day's money (the app uses the busiest minute × the candle size; both are scale choices).
- 30-minute time candles from the same minutes, for the time-versus-dollar comparison.
- Training window: Mar 2020 to Dec 2022. Test window: Jan 2023 to Nov 2026. Settings were only ever compared on the
  training window; the test window was read once per method.

Costs: 10 basis points per unit of equity traded (Binance taker fee, no discount), and a 20 bp stress run. Every
method trades with a no-trade band (it only rebalances when its share is off by more than the band).

The harness is in this folder (`single.ts`, `multi.ts`, `dsr.ts`, `metrics.ts`, `data.ts`) and imports the shipped
engine from `src/domain/allocation.ts`, so the numbers below are for the exact code the app runs.

## Candidates (one market)

| Method | Idea | Source |
|---|---|---|
| Buy & hold | 100% always | – |
| Volatility target 60% | share = min(1, 60% ÷ current annualised volatility) | Moreira & Muir 2017; Harvey et al. 2018 |
| Plug-in Kelly | share = drift ÷ variance, 30-day EWMA drift, 2-day variance, capped 0–100% | Kelly 1956; Thorp 2006 |
| Trend on/off | 100% above the 16-day EMA, else 0% | Moskowitz, Ooi & Pedersen 2012 |
| Compass, trend rules | universal mixture of trend-following sizing rules (4/16/64-day, several gains) | Cover 1991; Blum & Kalai 1999 |
| Compass, calm rules | mixture of volatility-managed fixed shares | Moreira & Muir 2017 |
| Compass, all rules | fixed shares + trend + vol-managed Kelly + calm rules | – |
| **Compass, fixed shares (shipped)** | universal portfolio over 0%, 10%, … 100%, Bayes weights, 90-day memory, 5% band | Cover 1991; Cover & Ordentlich 1996 |
| Hold 30/50/70% | constant share, rebalanced outside a 5% band | – |

The shipped engine's guarantee: without costs or forgetting, the wealth of the mixture equals the prior-weighted
average of the fixed shares' wealths, so its log-wealth trails the best fixed share in hindsight by at most log(11)
(checked in `src/domain/allocation.test.ts`). With a 90-day memory it tracks the best share of the recent past instead
of all time.

## Results: one market

Mean over markets of the annual log growth (0.10 ≈ +10.5% a year), mean regret against the best fixed share in
hindsight for that market and window, median worst drawdown, mean turnover per year (in units of equity), and how many
markets beat buy-and-hold.

**Test, Jan 2023 to Nov 2026 (21 histories, 10 bp)**

| Method | Log growth/yr | Median | Regret vs best fixed | Median max DD | Turnover/yr | Beats B&H |
|---|---|---|---|---|---|---|
| Buy & hold | −0.083 | −0.041 | 0.213 | 81% | 0 | – |
| Volatility target 60% | −0.029 | 0.015 | 0.159 | 72% | 21 | 9/21 |
| Plug-in Kelly 30d | −0.183 | −0.155 | 0.314 | 74% | 124 | 6/21 |
| Trend 16d on/off | −0.385 | −0.279 | 0.515 | 87% | 356 | 4/21 |
| Compass, trend rules | −0.095 | −0.083 | 0.226 | 47% | 123 | 8/21 |
| Compass, calm rules | −0.130 | −0.181 | 0.260 | 74% | 7 | 6/21 |
| Compass, all rules | −0.029 | 0.000 | 0.159 | 54% | 56 | 11/21 |
| **Compass, fixed shares (shipped)** | **0.045** | **0.071** | **0.085** | **52%** | **0.2** | **15/21** |
| Hold 50%, 5% band | 0.065 | 0.090 | 0.066 | 49% | 1.0 | 15/21 |
| Hold 30%, 5% band | 0.066 | 0.090 | 0.064 | 32% | 0.7 | 12/21 |
| Hold 70%, 5% band | 0.032 | 0.065 | 0.098 | 64% | 0.7 | 17/21 |

**Training, Mar 2020 to Dec 2022 (22 histories, 10 bp)**

| Method | Log growth/yr | Median | Regret vs best fixed | Median max DD | Turnover/yr | Beats B&H |
|---|---|---|---|---|---|---|
| Buy & hold | −0.117 | 0.183 | 0.505 | 92% | 0 | – |
| Volatility target 60% | 0.221 | 0.247 | 0.167 | 70% | 33 | 9/22 |
| Plug-in Kelly 30d | 0.319 | 0.211 | 0.069 | 75% | 92 | 9/22 |
| Trend 16d on/off | 0.095 | 0.001 | 0.294 | 81% | 347 | 5/22 |
| Compass, all rules | 0.358 | 0.204 | 0.031 | 60% | 51 | 13/22 |
| **Compass, fixed shares (shipped)** | **0.377** | **0.312** | **0.011** | **67%** | **0.7** | **15/22** |
| Hold 50%, 5% band | 0.220 | 0.281 | 0.169 | 63% | 2.4 | 15/22 |

Per market, test window (log growth/yr, max drawdown):

| Market | Buy & hold | Compass | Compass's average share |
|---|---|---|---|
| BTC | 0.328, −56% | 0.196, −33% | 53% |
| ETH | 0.085, −69% | 0.093, −42% | 51% |
| SOL | 0.508, −80% | 0.343, −50% | 52% |
| BNB | 0.207, −63% | 0.139, −38% | 52% |
| XRP | 0.262, −76% | 0.223, −48% | 51% |
| DOGE | −0.041, −89% | 0.071, −63% | 50% |

In training, LUNA went from 100× up to −99.99% and FTT collapsed: buy-and-hold made −4.77 and −0.23 log per year,
the Compass +0.96 and +0.28.

### Robustness

| Check | Compass, test | Compass, training | Note |
|---|---|---|---|
| Costs 20 bp instead of 10 | 0.045 | 0.377 | Unchanged: it trades about 0.2–0.7× its equity a year. Trend on/off falls to −0.74. |
| 30-minute time candles instead of dollar candles | 0.039 | 0.350 | Dollar candles a little better, not decisively. Volatility targeting gains most from them (−0.029 vs −0.142). |
| The chart only sees the last 90 / 30 / 7 days | 0.044 / 0.055 / 0.051 | – | The in-app reading, rebuilt from the loaded window only, keeps the result. |
| Prior learned from training (most mass at 0% and 100%) | 0.018 | 0.420 | Better in training, worse in test: dropped. |

### Overfitting checks

- 36 settings of memory (30/90/180/365 days), learning rate η (0.5/1/2) and band (2/5/10%) were compared on training
  only. Their training rank and test rank are *negatively* related (Spearman −0.62), and the best training setting
  (η = 2, 10% band) ranked last in test. So the shipped default is not the training winner: it is the textbook choice
  (η = 1 is Bayes' rule, 90 days is the chart's longest window, 5% band) and sits in the middle of the test range
  (0.009 to 0.057).
- An equal-money book of the shipped default across all markets had a test Sharpe ratio of 0.43 a year. Its
  probabilistic Sharpe ratio (chance the true Sharpe is above zero) is 0.80; deflated for the roughly 90
  configurations tried across the study it is 0.75 (`dsr.ts`). That is encouraging, not proof: by the usual 0.95 bar
  the test years alone cannot rule out luck.

## Candidates (several markets)

Small baskets, like a person would put in the panel, read on the first market's dollar clock: BTC+ETH; BTC+ETH+SOL;
BTC+ETH+BNB+XRP+ADA; ETH+SOL+AVAX+DOT; BTC+DOGE+LTC; LINK+UNI+FIL+ATOM; BTC+ETH+SOL+BNB+XRP+DOGE; SOL+LUNA+FTT+AVAX.
Averages over the eight baskets:

| Method | Test log growth/yr | Test max DD | Training log growth/yr | Training max DD |
|---|---|---|---|---|
| Hold the chart's market | 0.295 | 63% | 0.299 | 82% |
| Equal weight 1/N | 0.163 | 72% | 0.586 | 85% |
| Inverse volatility | 0.146 | 71% | 0.655 | 82% |
| **Basket compass (shipped)** | **0.136** | **51%** | **0.601** | **64%** |
| Each market at its own compass ÷ N (`Compass basket` example) | 0.131 | 44% | 0.527 | 57% |
| Kelly mean-variance on compass drifts, shrunk covariance, cap 50% | 0.084 | 69% | 0.647 | 83% |

The shipped basket engine is a universal mixture of recipes (cash; equal and inverse-volatility baskets at 25–100%;
each market alone at 50% and 100%; each market at its own compass share), each scored by its log-wealth net of costs.
It matched the equal basket in training with a quarter less drawdown, and kept 83% of its growth in test with
nearly a third less drawdown. Holding the chart's market alone (mostly BTC here) beat every basket method in 2023–26: the
mixture is too slow to concentrate fully on one market inside a 90-day memory. Mean-variance Kelly with estimated
drifts was the worst: it concentrates on whatever looked best and rides it into crashes, as the literature on
estimation error predicts (DeMiguel, Garlappi & Uppal 2009).

## Where it fails

- **A market that only goes up.** The compass rarely holds more than 60–70% without months of evidence, so it trails a
  strong bull market (BTC 2023–26: 0.196 against 0.328).
- **A constant 50% did better in 2023–26.** The compass's lead comes from stepping away from collapses; in calmer years
  its moves toward recent winners cost a little.
- **Short history.** It learns from what the chart has loaded; on 1–7 days the reading stays near the middle and the
  panel says so.
- **Drawdowns are smaller, not small.** Median worst drawdown is still around 50%.
- **One basket winner.** In a year where one market dominates, no basket method keeps up with holding it.

## Round 2: a creative, adaptive engine (December 21, 2026)

The owner asked for something beyond Kelly-style sizing: an engine that adapts to every regime and chart, with
liquidity and "smart money" ideas as one strand, and an honest account of what adaptation costs (lag, whipsaw,
overfitting). The survey behind this round is summarised below; the harness is `v2.ts`.

**New data.** The same 21 markets rebuilt with two more fields per dollar candle: the turnover bought by aggressive
buyers (Binance's taker-buy quote volume) and the number of trades. Every round-2 feature is computed causally from
these: order-flow imbalance (signed VPIN over 50 candles), CVD-minus-price divergence, tempo (how fast the candle
filled, against its usual pace), whale size (turnover per trade), liquidity sweeps (a candle takes the last 50 candles'
high or low and closes back inside) and absorption (a fast candle that barely moved, signed against the side that
pushed).

**A cleaner fight.** Every engine names a target share and trades through the same growth-optimal no-trade band for a
0.1% cost (half-width (¾·b²(1−b)²·cost)^⅓, Gerhold, Muhle-Karbe & Schachermayer). Fixed 50% gets the same band.

**Honesty about the test years.** Round 1 showed that a rebalanced 50% won in 2023–26, and that knowledge shaped
round 2's designs, so 2023–26 on the original markets is no longer clean. Before reading them, we downloaded **22 new
markets never used before** (NEAR, AAVE, ALGO, VET, SAND, MANA, AXS, CRV, EOS, THETA, ICP, HBAR, INJ, NEO, ZEC, DASH,
COMP, SUSHI, CHZ, ENJ, GALA, EGLD) and wrote the decision rule down: a new engine replaces the shipped one only if, on
the fresh markets, it beats both the shipped Growth Compass and fixed 50% over 2020–26 and over 2023–26, with a paired
t-statistic against fixed 50% above 1.5.

### Engines tried (original 21 markets, against fixed 50% with the same band)

| Engine | Idea | 2023–26 vs 50% (t) | 2020–22 vs 50% |
|---|---|---|---|
| Growth Compass (round 1) | universal portfolio over fixed shares | −0.023 (−5.5) | +0.127 |
| E1 Anchored timescale mixture | Fixed-Share over universal portfolios of 7/30/90/365-day/∞ memory and fixed 25/50/75%, half the prior on 50% | −0.010 (−3.3) | +0.071 |
| E2 Flow-state universal portfolio | Cover–Ordentlich: one universal portfolio per order-flow state | −0.234 (−7.0) | −0.173 |
| E3 Tempo-state universal portfolio | the same with tempo states | −1.242 | −0.702 |
| E4 ONS flow policy | Online Newton Step learning a tilt around 50% from all seven flow features | −2.345 | −1.676 |
| E6 Flow-gated mixture | E1, but only adapts when order flow is unusual | −0.005 (−4.7) | +0.031 |
| E7 Smart-money tilt experts | Fixed-Share over 50% ± 25% experts, one per feature (flow, divergence, trend, tempo, whale, sweep, absorption) | −0.002 (−4.0) | +0.013 |
| X1 Crash guard | 50%, cut only when both fast and slow universal readings fall below 30% | −0.002 (−2.2) | +0.078 |
| E3h, E4s (repairs, written after E3/E4 failed) | the same with features and the target smoothed over a day | +0.006, +0.047 (2.0) | +0.051, +0.141 |

E2, E3 and E4 are the downside of adaptation in plain numbers: an engine that can change its mind every candle pays
costs every candle. Smoothing over a day fixed that.

**Which features carry the edge?** Ablations of E4s, one feature group at a time:

| E4s with only… | 2023–26 vs 50% (t, markets won) | 2020–22 vs 50% |
|---|---|---|
| all seven features | +0.047 (2.0, 12/21) | +0.141 |
| liquidity: flow, CVD divergence, whale, sweep, absorption | −0.017 (−0.8, 3/21) | +0.090 |
| sweep + absorption | +0.001 (1.1, 11/21) | +0.010 |
| flow + divergence | −0.008 (−0.3, 5/21) | +0.001 |
| whale size | −0.010 (−2.3, 5/21) | +0.097 |
| trend | −0.005 (−0.4, 6/21) | +0.139 |
| **tempo** | **+0.056 (4.7, 19/21)** | +0.054 |

The liquidity and smart-money features did not improve sizing out of sample at this horizon, which matches the
literature: order flow predicts direction for seconds to minutes (a few basis points, below a 10 bp cost) and
volatility beyond that. The money clock's own speed was the one feature that held.

### The fresh markets (never used before; 10 bp; the decision rule above)

| Engine | 2020–26 vs 50% (t) | 2023–26 vs 50% (t, won) | 2020–22 vs 50% |
|---|---|---|---|
| Growth Compass (round 1) | −0.001 (−0.2) | −0.021 (−6.5, 3/22) | +0.035 |
| E1 Anchored timescale mixture | −0.007 | −0.011 | +0.003 |
| X1 Crash guard | −0.005 | −0.004 | −0.006 |
| E4s all features | −0.027 | −0.002 | −0.067 |
| E4s liquidity only | −0.026 | −0.032 | −0.013 |
| **Tempo Compass** (tempo-only learner) | **+0.027 (2.2)** | **+0.037 (2.0, 14/22)** | +0.009 |

Tempo Compass passed the rule; everything else failed it, including the all-features learner that looked best on the
original markets (an overfit, caught by the fresh set).

### What shipped: Tempo Compass

Start at 50%, the share that earns the most rebalancing premium when nothing is known. Each candle, measure how fast it
filled against the usual pace (z-score of −log minutes over a 10-day memory, smoothed over a day). Lean by θ × tempo/3,
and learn θ online by Online Newton Step on the log growth the last target earned. Smooth the target over a day and
trade through the no-trade band. θ starts at 0.45, the median value it reached by the end of 2020–22 on the original
markets (a prior learned without the test years), and it holds exactly 50% until it has seen 20 days of candles.

What it learned (run without the prior): θ ended positive in 39 of 45 market histories. **Hold more when dollar candles fill faster than usual,
less when they slow down.** Money arriving fast has, on average, carried price with it; a market whose money dries up
has, on average, drifted lower.

| Shipped engine, 10 bp | 2020–26 vs 50% (t) | 2023–26 vs 50% (t, won) | 2020–22 vs 50% |
|---|---|---|---|
| Fresh markets, long history | +0.048 (2.5) | +0.073 (3.3, 15/22) | +0.005 |
| Fresh markets, chart sees 90 days | +0.016 (1.3) | +0.042 (3.5, 17/22) | −0.026 |
| Fresh markets, chart sees 30 days | −0.005 | +0.022 (2.0) | −0.052 |
| Fresh markets, chart sees 7 days | 0 (holds 50%) | 0 | 0 |
| Original markets, long history | +0.048 (3.1) | +0.067 (4.8, 19/21) | +0.053 |
| Original markets, chart sees 90 days | +0.008 | +0.027 (3.6, 18/21) | +0.016 |
| Fresh markets, long history, 20 bp | +0.032 (2.0) | +0.056 (2.8) | −0.011 |

Pooled test-year Sharpe (equal money in every market): 0.60 against 0.36 for fixed 50% on the fresh markets; deflated
Sharpe ratio 0.77 counting every engine tried.

### What we could not prove

- **It is a small edge.** About +3 to +7% a year over a rebalanced 50%, mostly from 2023–26. In 2020–22 it was about
  level with 50%, and behind the round-1 compass, which stepped out of collapses better.
- **Short history hurts it.** The chart loads at most 90 days; with 90 days the edge is about half, with 30 days it
  is gone over the full period. The engine would do better if it could keep what it learned between visits.
- **Not significant everywhere.** Deflated Sharpe 0.77 is below the usual 0.95 bar, and 2020–22 shows no edge on the
  fresh markets.
- **The why is a hypothesis.** "Fast money carries price" fits the data and the volume-return literature, but we did
  not prove the mechanism.
- **Liquidity and smart-money signals:** none helped sizing at this horizon in our tests. They may still help a
  faster strategy or a different decision (entries, stops), which we did not test.

## Round 3: buyers and sellers, and a third market set (Dec 22)

Tempo Compass was run with taker flow added (signed imbalance and CVD-minus-price divergence, the same learner) and,
unchanged, on a third set of 22 markets never used before (`FLOW=1` and `SHIP=1` in `v2.ts`). Gain over a rebalanced 50%:

| | First 21, 2020–22 / 2023–26 | Fresh B, 2020–22 / 2023–26 / 2020–26 |
|---|---|---|
| Tempo Compass (shipped) | +0.053 / +0.067 (19 of 21) | −0.029 / **+0.046 (12 of 22)** / +0.018 |
| Tempo learner alone | +0.054 / +0.056 | −0.014 / +0.026 / +0.011 |
| + divergence | +0.024 / +0.055 | −0.029 / +0.030 / +0.007 |
| + flow + divergence | +0.030 / +0.053 | −0.042 / +0.020 / −0.005 |
| Shipped, as the chart sees it (90 days) | | −0.019 / +0.025 (13 of 22) / +0.009 |

Flow made the learner worse on both sets, so the compass is unchanged. On the third set it again led in 2023–26 and
lagged in 2020–22; the edge is real but small and uneven. Details of the flow study: [research/flow](../flow/README.md).

## Why dollar candles

On a time clock a quiet night and a crash each count as one step, so a few violent candles dominate every rule's score.
On a dollar clock each candle holds the same money, which makes returns closer to identically distributed (Clark
1973; Ané & Geman 2000; Easley, López de Prado & O'Hara 2012; López de Prado 2018). Measured on this data, over the
whole 2020–26 sample with the same number of candles:

| Market | Excess kurtosis, dollar candles | Excess kurtosis, 30-min candles |
|---|---|---|
| BTC | 19 | 64 |
| ETH | 17 | 41 |
| SOL | 10 | 28 |
| XRP | 31 | 73 |

Dollar candles cut the fat tails by a factor of 2.4 to 3.4, but they are still far from normal, and volatility still
clusters (the autocorrelation of squared returns is 0.2 to 0.4 on both clocks). In this study that helped volatility
estimates most and the compass a little: dollar candles make the problem cleaner, not easy.

## Sources

- J. L. Kelly (1956), A New Interpretation of Information Rate, Bell System Technical Journal.
- T. Cover (1991), Universal Portfolios, Mathematical Finance; T. Cover & E. Ordentlich (1996), Universal portfolios
  with side information, IEEE Trans. Information Theory.
- A. Blum & A. Kalai (1999), Universal portfolios with and without transaction costs, Machine Learning.
- D. Helmbold et al. (1998), On-line portfolio selection using multiplicative updates (EG), Mathematical Finance.
- A. Agarwal, E. Hazan, S. Kale, R. Schapire (2006), Algorithms for portfolio management based on the Newton method, ICML.
- B. Li & S. Hoi (2014), Online portfolio selection: a survey, ACM Computing Surveys.
- L. MacLean, E. Thorp, W. Ziemba (2011), The Kelly Capital Growth Investment Criterion.
- C. Baker & I. McHale (2013), Optimal betting under parameter uncertainty, Decision Analysis.
- E. Busseti, E. Ryu, S. Boyd (2016), Risk-constrained Kelly gambling, Journal of Investing.
- Q. Sun & S. Boyd (2018), Distributional robust Kelly gambling, arXiv:1812.10371.
- A. Moreira & T. Muir (2017), Volatility-managed portfolios, Journal of Finance.
- C. Harvey et al. (2018), The impact of volatility targeting, Journal of Portfolio Management.
- O. Ledoit & M. Wolf (2004), Honey, I shrunk the sample covariance matrix, Journal of Portfolio Management.
- M. López de Prado (2016), Building diversified portfolios that outperform out of sample (HRP), JPM; (2018) Advances
  in Financial Machine Learning, ch. 2.
- D. Easley, M. López de Prado, M. O'Hara (2012), The volume clock, Journal of Portfolio Management.
- T. Ané & H. Geman (2000), Order flow, transaction clock and normality of asset returns, Journal of Finance.
- P. Clark (1973), A subordinated stochastic process model with finite variance for speculative prices, Econometrica.
- T. Moskowitz, Y. Ooi, L. Pedersen (2012), Time series momentum, Journal of Financial Economics.
- V. DeMiguel, L. Garlappi, R. Uppal (2009), Optimal versus naive diversification, Review of Financial Studies.
- D. Bailey & M. López de Prado (2012), The Sharpe ratio efficient frontier (PSR); (2014) The deflated Sharpe ratio,
  Journal of Portfolio Management.
- M. Davis & A. Norman (1990), Portfolio selection with transaction costs (no-trade region), Math. of Operations Research.

## Reproduce

Download the monthly 1-minute zips for each market from `data.binance.vision`, then build the candles with
`node research/allocation/build-data.mjs <zips> <SYMBOL> <dataDir>` (one run per market).

```bash
npx vite-node research/allocation/single.ts -- <dataDir> 0.001 dollar core    # one market, main table
npx vite-node research/allocation/single.ts -- <dataDir> 0.001 dollar window  # what the chart sees
FAMS=fixed npx vite-node research/allocation/single.ts -- <dataDir> 0.001 dollar grid
BASKET=BTCUSDT,ETHUSDT,SOLUSDT npx vite-node research/allocation/multi.ts -- <dataDir> 0.001
npx vite-node research/allocation/dsr.ts -- <dataDir> 90
npx vite-node research/allocation/v2.ts -- <dataDir with dollar48f files> 0.001          # round 2, all engines
ABLATION=1 npx vite-node research/allocation/v2.ts -- <dataDir> 0.001                   # which features carry it
FRESH=1 npx vite-node research/allocation/v2.ts -- <fresh dataDir> 0.001                # the decision run
SHIP=1 npx vite-node research/allocation/v2.ts -- <dataDir> 0.001                       # the shipped engine, chart windows
```

Round 2's data adds taker-buy turnover and trade counts (Binance kline columns 9 and 11) to every dollar candle; the
builder writes them as `tbq` and `n`.
