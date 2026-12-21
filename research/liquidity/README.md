# Liquidity Map: research note

Turkish version: [README_TR.md](README_TR.md)

**Idea (Cahit's).** A dollar candle is a fixed slice of money. Lay each one over the prices it traded through, carry it
forward in time like a ray and let the rays overlap: the background darkens where money keeps meeting, which should hint
at where resting orders sit, read from dollar candles alone.

**What the map does.** `src/domain/liquidity.ts`. Each candle adds one unit: half spread evenly over high–low, half over
the body. The grid (160 price rows, linear, over the loaded window) decays with a half-life in real time (7 days by
default), so column *i* is what was known once candle *i* closed. It never looks back.

**Question tested.** When price reaches a dark band, does it turn back more often than at a light band?

**Method.** `levels.ts`. 90-day windows of dollar bars (about 48 a day), as the chart loads them. Every 24 bars after a
14-day warm-up, each price row 1–8 typical moves away from the close (a typical move X = 3 median candle ranges of that
window) is labelled from that column: *dense* = a local peak at ≥60% of the column's densest row, *light* = ≤20%. We wait
up to 3 days for price to reach the row, then ask which comes first: a pull back of X against the approach (*held*) or a
push of X through it (*broke*). Nothing is fitted. Half-lives 2, 7 and 30 days were looked at on the first 21 markets;
7 days was kept for the chart before the 22 fresh markets were run.

**Results** (share of touches that held; dense vs light at the same distance).

| Markets | Period | 1–2 X away | 2–4 X away | 4–8 X away |
|---|---|---|---|---|
| First 21 | 2020–22 | 52.2% vs 50.6% | 55.2% vs 52.6% | **61.5% vs 56.1%** |
| First 21 | 2023–26 | 50.8% vs 50.4% | 55.1% vs 52.1% | **59.0% vs 53.2%** |
| Fresh 22 | 2020–22 | 53.3% vs 51.7% | 55.4% vs 53.9% | **62.0% vs 57.5%** |
| Fresh 22 | 2023–26 | 50.3% vs 51.8% | 53.5% vs 53.3% | **60.6% vs 55.2%** |

About 3,000–3,500 dense far touches per row; touches overlap in time, so treat the counts as larger than the evidence.

**Reading.**
- A dark band far from the price turned price back first about 5 points more often than a light band at the same
  distance, on both market sets and in both periods.
- Near the price (1–2 X) there was no difference; at 2–4 X it was small and not reliable on the fresh markets.
- Pooled over all distances there is almost no edge (53.0% vs 52.0% on 2023–26, first 21), because most touches are near.
- An earlier finding, "price lingers longer in dense zones", disappeared once distance was matched: it came from dense rows
  sitting closer to the price.

**What it is not.** Not an order book (that needs depth data the app does not read), and not a buy or sell signal. It is
a map of where money met, with a modest, repeatable tendency for far dark bands to act as turning points.

## Round 2: how old money fades (Dec 21, Cahit's idea)

Cahit asked for fading that follows how people holding a position behave: they wait, lose patience, and the ones still
waiting get out when price comes back to their entry. Two pieces were added to `liquidity.ts`:

- **Patience fade**: a power law (weight ≈ 1/√ of time, built as a blend of six half-lives from a tenth of the setting to
  thirty times it), the shape found in human forgetting and delay discounting. Most of the weight goes within days; a
  long thin tail stays for weeks.
- **Used up on return**: when a candle trades through a row, that share of what waited there is removed before the
  candle adds its own money (the disposition effect: holders of a losing position exit at break-even).

Score: dense-minus-light held rate averaged over the three distance bands (so near and far count equally), 2020–26.

| Fade rule (first 21 markets) | Score | 1–2 / 2–4 / 4–8 X | Markets with score > 0 |
|---|---|---|---|
| Half-life 7d (first version) | +3.1 | +0.9 / +2.8 / +5.7 | 15/21 |
| Half-life 30d | +2.0 | −0.6 / +0.9 / +5.6 | 15/21 |
| Patience 3d | +3.5 | +1.2 / +3.0 / +6.4 | 18/21 |
| Patience 7d | +2.9 | +0.4 / +2.2 / +6.1 | 18/21 |
| Half-life 7d, 50% used | +4.6 | +2.8 / +4.5 / +6.5 | 18/21 |
| Half-life 7d, 20% used | +5.0 | +3.2 / +5.1 / +6.7 | 20/21 |
| Patience 7d, 10% / 20% / 30% / 50% / 100% used | +5.3 / +5.4 / +5.1 / +4.5 / +3.0 | | 21 / 20 / 20 / 19 / 15 |
| Patience 14d, 20% used | +4.8 | +2.5 / +4.5 / +7.4 | 19/21 |
| **Patience 3d, 20% used** | **+5.9** | **+4.1 / +5.9 / +7.6** | **21/21** |

Thirteen rules were tried, so the winner is flattered. Before running the 22 fresh markets the rule was written down: ship
it only if it beats the first version there in both periods.

| Fresh 22 markets | Score | 1–2 / 2–4 / 4–8 X | 2020–22 | 2023–26 | Markets > 0 |
|---|---|---|---|---|---|
| Half-life 7d (first version) | +1.8 | −0.2 / +0.8 / +5.0 | +2.5 | +1.4 | 15/22 |
| **Patience 3d, 20% used** | **+3.5** | **+1.6 / +3.3 / +5.7** | **+4.3** | **+3.0** | **19/22** |

It passed and is the default. Consumption did most of the work; patience added a little on top.

**Buyers vs sellers (Cahit's second idea).** `sides.ts` splits dark rows by whether up candles (≥60%) or down candles
(≥60%) built them. On the first 21 markets, up-built rows above the price held more (55–56% vs 51–52%), as if buyers who
were now losing sold at break-even. On the fresh 22 it reversed in 2020–22 (49% vs 56%) and the rows below price showed no
steady pattern. The rule written beforehand (both sides, both periods, fresh markets) failed, so it is not in the app.

**Reproduce.** Data comes from the same job as the Growth Compass study (`research/allocation/build-data.mjs`).

```
npx vite-node research/liquidity/levels.ts -- <dir>[,<dir>] 2,7,30
npx vite-node research/liquidity/fade.ts -- <dir>[,<dir>] ["variant,variant"]
npx vite-node research/liquidity/sides.ts -- <dir>[,<dir>]
```
