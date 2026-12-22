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

## Round 3: fill time, a money clock, robust settings, buyers and sellers again

Cahit's idea: a candle that filled in minutes is a crowd acting at once, so the money behind it should be stronger and
its trace on the map heavier; a candle that took hours is scattered, doubtful money. `harness.ts` holds the shared test,
`speed.ts` scales each candle's weight (or the fade clock), `robust.ts` sweeps the settings, `roles.ts` revisits who built
a band using real taker buy volume and fill speed. Everything else is the shipped default (patience 3 days, 20% used).

| Way of building the map | First 21 | Fresh 22 |
|---|---|---|
| **Equal weights (default)** | **+5.9 (21/21)** | **+3.5 (19/22)** |
| Faster candles count more (speed^0.5) | +4.7 (18/21) | +3.1 (17/22) |
| Faster candles count more (speed^1) | +3.0 (16/21) | |
| Slower candles count more | +4.6 (21/21) | +3.2 (17/22) |
| Money clock (fade with money traded, not hours) | +5.1 (20/21) | +2.6 (18/22) |
| Half money clock | +5.6 (20/21) | |
| Bigger average trade counts more | +5.2 (20/21) | |
| Fast fill with a small move counts more (effort vs result) | +4.3 (18/21) | |
| One-sided aggressive flow counts more | +5.3 (20/21) | |
| Aggressive buyer money counts twice | +5.7 (21/21) | |

Speed reads as aggression, not resting orders: a fast candle is often money running through a thin book, and those
prices do not hold better later. Each dollar candle is the same money, and counting it the same works best. The wall
clock beats the money clock, which fits the patience idea: people give up with hours and days, not with turnover.

**Settings sweep.** Score by memory (days) and share used up on return, patience fade:

| Memory | 0% | 10% | 20% | 30% | 50% | (first 21 / fresh 22) |
|---|---|---|---|---|---|---|
| 1 | +4.9 / +2.1 | +6.1 / +3.3 | +6.0 / +3.4 | +6.3 / +2.8 | +5.5 / +2.6 | |
| 2 | +3.9 / +1.9 | +5.8 / +3.5 | +5.9 / +3.9 | +5.7 / +2.8 | +5.2 / +2.6 | |
| **3** | +3.5 / +2.2 | +5.5 / +3.5 | **+5.9 / +3.5** | +5.3 / +2.9 | +4.9 / +2.6 | |
| 5 | +3.4 / +2.3 | +5.3 / +3.6 | +5.4 / +3.6 | +5.2 / +3.3 | +4.6 / +2.7 | |
| 7 | +2.9 / +2.2 | +5.3 / +3.7 | +5.4 / +3.5 | +5.1 / +3.3 | +4.5 / +2.8 | |
| 14 | +2.5 / +2.6 | +4.8 / +3.7 | +4.8 / +3.6 | +4.7 / +3.4 | +3.9 / +2.6 | |

Using up some money on return matters most (0% is worst everywhere); 10–20% is the sweet spot on both sets and memory
from 2 to 7 days barely matters. The default sits inside that flat area, so it was kept.

**Who built a band.** Dense rows split into thirds per market by a money-weighted reading of their builders:

| Reading (top third minus bottom third, held rate) | First 21 | Fresh 22 |
|---|---|---|
| Builders now at a loss (buyers above price, sellers below) | +0.0 (13/21) | +1.1 (13/22) |
| Built by fast candles | +0.2 (12/21) | −0.3 (9/22) |
| Built by aggressive buyers | +2.8 (15/21) | +0.1 (8/22) |

The buyer reading was written down as a rule before the fresh run (pooled, above and below all > 0, 12 of 22 markets) and
failed. None of the three is in the app.

```
npx vite-node research/liquidity/speed.ts -- <dir>[,<dir>] ["variant,variant"]
npx vite-node research/liquidity/robust.ts -- <dir>[,<dir>] [memory:consume,...]
npx vite-node research/liquidity/roles.ts -- <dir>[,<dir>]
```

## Round 4: bodies or wicks?

Cahit's question: where in a candle does the money that later holds price sit? `wicks.ts` lays each candle's money over
its whole range, its body, its wicks (the prices traded and given back) or the outer third of its wicks in different
shares; `rejection.ts` asks whether a band built mostly by wicks, or by wicks pointing at today's price (price turned away
from there before), holds better. Everything else is the shipped default.

| Where a candle's money goes | First 21 | Fresh 22 |
|---|---|---|
| Whole range only | +6.1 (21/21) | +3.6 (19/22; 2020–22 +4.1, 2023–26 +3.3) |
| **Half range, half body (default)** | **+5.9 (21/21)** | **+3.5 (19/22; +4.3, +3.0)** |
| Range 75, body 25 | +5.9 (21/21) | |
| Range 50, wicks 50 / body 50, wicks 50 / body 40, range 40, tips 20 | +5.8 / +5.7 / +5.8 | |
| Range 25, body 75 | +5.5 (19/21) | |
| Body only | +5.3 (19/21) | +3.3 (18/22) |
| Wicks only | +5.1 (19/21) | +3.1 (19/22) |
| Wick tips only | +4.4 (18/21) | |

Bodies and wicks carry about the same information; neither alone is as good as the whole candle, and the tips of the
wicks are the weakest place. The money of a dollar candle really is spread over all the prices it traded. Whole range only
was written down as the replacement before the fresh run if it beat the default overall, in both periods and in at least
as many markets; it tied overall (+3.6 vs +3.5) and lost in 2020–22, so the default stays.

| Reading (top third minus bottom third, held rate) | First 21 | Fresh 22 |
|---|---|---|
| Band built mostly by wicks | +0.2 (12/21) | +0.5 (13/22) |
| Band built by wicks pointing at the price now | −0.5 (10/21) | −0.6 (9/22) |

A wick is not a signal of its own here: price turned away from a level once says nothing about whether it will again.

```
npx vite-node research/liquidity/wicks.ts -- <dir>[,<dir>] ["variant,variant"]
npx vite-node research/liquidity/rejection.ts -- <dir>[,<dir>]
```

## Round 5: does price slide through light gaps?

The map's help used to say light gaps are prices the market moves through quickly. `linger.ts` checks it going forward:
for each touch of a dense or light row (same touches as the other tests), how many hours until price had moved X away
from it either way ("leave"), and, when it went through, how long that took ("through"). Hours are also divided by the
hours price would need to move X at the last three days' pace, so a quiet market can't pass for a sticky band.

| Dense ÷ light, median time | 1–2 X | 2–4 X | 4–8 X | 2020–22 | 2023–26 | Markets |
|---|---|---|---|---|---|---|
| First 21, leave (raw hours) | 1.48 | 1.34 | 1.07 | 1.95 | 2.89 | 21/21 |
| First 21, leave (pace-adjusted) | 2.14 | 2.50 | 2.94 | 2.87 | 3.99 | 21/21 |
| First 21, through (pace-adjusted) | 2.61 | 2.70 | 2.65 | 2.94 | 4.30 | 21/21 |
| **Fresh 22, leave (pace-adjusted)** | **2.05** | **2.54** | **5.63** | **3.37** | **3.68** | **22/22** |
| **Fresh 22, through (pace-adjusted)** | **2.44** | **2.75** | **4.35** | **3.77** | **3.81** | **22/22** |
| Fresh 22, leave / through (raw hours) | 1.44 / 1.80 | 1.46 / 1.60 | 2.46 / 1.93 | 2.40 / 2.89 | 2.74 / 2.93 | 22/22 |

The rule written before the fresh run (pace-adjusted ratio above 1.3 for both measures in every band and both periods,
in at least 18 of 22 markets) passed in all 22. This is the map's clearest effect: price slows down in dark bands and
slides through light gaps, two to three times over. The help text now says so.

```
npx vite-node research/liquidity/linger.ts -- <dir>[,<dir>]          # raw hours
NORM=1 npx vite-node research/liquidity/linger.ts -- <dir>[,<dir>]   # pace-adjusted
```

## Round 6: buyers and sellers, and a third market set (Dec 22)

`flow.ts` weights each candle by real taker flow (see [research/flow](../flow/README.md)) or lays it toward the side where
passive orders waited. A third set of 22 markets (Fresh B, never used before) was downloaded for this round, so every
earlier claim got a fresh check too.

| Way of building the map | First 21 | Fresh A | Fresh B |
|---|---|---|---|
| **Equal weights (default)** | **+5.9 (5.1 / 6.5)** | **+3.5 (4.3 / 3.0)** | **+1.3 (4.4 / −0.8)** |
| Absorbed candles count more | +5.3 | +3.5 | +1.6 |
| Absorbed candles count more, ×2 | +5.2 | +3.7 | +2.1 |
| Any surprise counts more | +5.9 | +4.1 | +1.7 |
| Followed-through candles count more | +6.3 (5.9 / 6.7) | +4.3 (5.2 / 3.7) | +1.6 (4.3 / −0.4) |
| Laid toward the passive side, ×1 / ×2 | +5.2 / +4.9 | +3.5 / +3.3 | +1.6 / +1.8 |
| Range only (round 4) | +6.1 | +3.6 | +1.6 (4.4 / −0.4) |

(Score as before; 2020–22 / 2023–26 in brackets.) The rule for "followed through" (beat the default pooled and in both
periods on both fresh sets) failed by 0.1 point in 2020–22 on Fresh B; range only tied there. The default stays.

On Fresh B the bounce effect nearly vanished in 2023–26. The speed effect did not: pace-adjusted dense ÷ light was
2.04 / 2.85 / 6.64 (leave) and 2.39 / 3.26 / 5.21 (through) by distance band, 3.6–4.5 in both periods, 22 of 22 markets.
So the help text now leans on speed and calls the bounce weak.
