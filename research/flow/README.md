# Buyers and sellers: research note

Turkish version: [README_TR.md](README_TR.md)

**Idea (Cahit's).** Binance reports, for every minute, how much money takers bought (lifting the ask) and how much they
sold (hitting the bid). DollarBars used neither. On a dollar chart every candle holds the same money, so this split is the
only part of "volume" that still tells candles apart. Cahit's question: can a candle where, say, sellers dominated but the
price did not fall as far as usual tell us what the people waiting with orders (on the book and in their heads) think?

**Data.** Dollar candles of about 48 a day with the money bought by takers, from Binance 1-minute klines, 2020–26:

| Set | Markets | Use |
|---|---|---|
| First 21 | BTC, ETH, SOL, BNB, XRP, DOGE, ADA, LINK, AVAX, DOT, TRX, LTC, ATOM, BCH, ETC, FIL, FTT, LUNA, MATIC, UNI, XLM | exploring |
| Fresh A (22) | AAVE, ALGO, AXS, CHZ, COMP, CRV, DASH, EGLD, ENJ, EOS, GALA, HBAR, ICP, INJ, MANA, NEAR, NEO, SAND, SUSHI, THETA, VET, ZEC | checking, used before for other questions |
| Fresh B (22) | XTZ, KSM, RUNE, ZIL, ONE, IOTA, QTUM, ICX, BAT, ZRX, KAVA, GRT, 1INCH, SNX, MKR, YFI, LRC, CELO, IOTX, ANKR, RVN, ONT | checking, never used for anything before this study |

Every rule below was written down (`.task-notes`, then this file) after exploring the first 21 and before either fresh set
was read for it. Fresh B was downloaded for this study by the job on the `research/flow-data` branch.

**The model.** For each candle, the move (log close/open, in units of the market's usual move) is compared with its
imbalance (bought minus sold, as a share of the candle, −1 … +1). A running fit on earlier candles only says what move a
given imbalance usually brings (about 1.8 usual moves per unit). The **paid** part of a move is what the fit expects from
the flow; the **unpaid** part is the rest. `src/domain/orderFlow.ts` (`FlowSplitter`) is the same code the app uses.

## What held

**1. The unpaid part of a move is given back more than the paid part.** Over the last 96 candles (about two days),
partial rank correlation with the move over the next 24 candles (about half a day), each part controlling for the other:

| Set | Period | Unpaid part | Paid part | Markets where unpaid < 0 |
|---|---|---|---|---|
| First 21 | 2020–22 / 2023–26 | −2.40 / −1.88 | −0.89 / −0.79 | 20 of 22 / 16 of 21 |
| Fresh A | 2020–22 / 2023–26 | **−2.58 / −2.51** | −1.92 / −0.28 | **20 / 22 of 22** |
| Fresh B | 2020–22 / 2023–26 | **−3.30 / −3.04** | −1.70 / −1.21 | **22 / 21 of 22** |

(Correlations ×100.) Moves are partly given back over the next hours, and the part with no flow behind it most of all.
Cahit's intuition, turned around: when price got further than its buyers paid for (sellers stepped away), that ground is
the first to be lost.

**2. At the extremes it is worth something after costs.** The bundled strategy *Unpaid move fade*: buy when the unpaid
part is unusually negative (z below −1.5 over 500 candles), step out when it is back above its average; next-open fills,
10 bp fee and 2 bp slippage a side, in the market about a quarter of the time. Compared with the same rule on the whole
move, and with holding the market for the same share of time (yearly log growth):

| Set | Period | Unpaid fade, excess | Whole-move fade, excess | Markets where unpaid fade won |
|---|---|---|---|---|
| First 21 | 2020–22 / 2023–26 | +0.231 / +0.054 | −0.171 / +0.029 | 14 / 12 |
| Fresh A | 2020–22 / 2023–26 | **+0.100 / +0.118** | +0.059 / +0.068 | 12 / 16 of 22 |
| Fresh B | 2020–22 / 2023–26 | **+0.151 / +0.086** | +0.049 / +0.030 | 17 / 15 of 22 |

The rule (written before the fresh runs): the split counts as helping only if the unpaid version beats the whole-move
version in both periods on both fresh sets. It did. It is still a modest edge that wins on 12–17 of 22 markets, not all.

## What did not hold

| Idea | Result | Why it is not in the app |
|---|---|---|
| Absorption events (Cahit's): imbalance far from normal while the candle moved the other way or not at all | The next move went with the absorbed side about half the time; the sign flipped between periods | No direction in it |
| Flow on top of the move, for direction (linear) | Partial correlation +0.2 to +0.4 on the first 21, +0.23 / +0.42 (10 and 11 of 22) on Fresh A, +1.05 / −0.33 on Fresh B | Failed its rule (positive in both periods, 13 of 22 markets, both sets) |
| One-sided flow → calmer or wilder hours ahead | Adding imbalance to a forecast from recent range, fill speed and move lowered out-of-sample R² on most markets | Range and speed already say it |
| Tempo Compass + flow (imbalance, CVD-minus-price divergence) | First 21, 2023–26: +0.055 and +0.053 vs tempo alone +0.056; worse in 2020–22; Fresh B: worse again | Adds nothing to tempo |
| Liquidity Map weighted by absorbed flow | First 21 +5.3 vs +5.9 default; Fresh A +3.5 = +3.5; Fresh B +1.6 vs +1.3 | Not better where it counted |
| Liquidity Map weighted by "followed through" (price did more than its flow, in the flow's direction) | First 21 +6.3 vs +5.9; Fresh A +4.3 vs +3.5 (both periods); Fresh B +1.6 vs +1.3 but 2020–22 +4.3 vs +4.4 | Failed its rule by a hair |
| Liquidity Map laid toward the passive side (below on selling, above on buying) | First 21 +5.2 / +4.9; Fresh A +3.5 / +3.3; Fresh B +1.6 / +1.8 | Worse on the first two sets |

## Earlier findings, checked on Fresh B

Cahit asked whether anything from earlier rounds should be looked at again. Fresh B is the first set none of them ever saw.

| Earlier finding | First 21 | Fresh A | Fresh B | Verdict |
|---|---|---|---|---|
| Liquidity Map: price takes 2–3× longer through dark bands than light gaps (pace-adjusted, leave / through) | 2.1–2.9 / 2.6–2.7, 21 of 21 | 2.1–5.6 / 2.4–4.4, 22 of 22 | **2.0–6.6 / 2.4–5.2, 22 of 22** | Holds on all 65 markets |
| Liquidity Map: dark bands turn price back more than light ones (default, held-rate gap) | +5.9 (21 of 21) | +3.5 (19 of 22) | +1.3 (14 of 22); 2020–22 +4.4, **2023–26 −0.8** | Weak; help text now says to lean on speed |
| Liquidity Map: range only instead of range + body | +6.1 vs +5.9 | +3.6 vs +3.5 | +1.6 vs +1.3, 2020–22 tie | Not adopted (tie) |
| Tempo Compass vs fixed 50%, long history (2020–26 / 2023–26 / 2020–22) | | +0.048 / +0.073 (15 of 22) / +0.005 | +0.018 / **+0.046** (12 of 22) / −0.029 | Ahead in 2023–26 on all sets, behind in 2020–22 on Fresh B |
| Tempo Compass as the chart sees it, 90 days | | +0.016 / +0.042 / −0.026 | +0.009 / +0.025 (13 of 22) / −0.019 | Same pattern, smaller |

## What shipped

- The split flows through the app wherever Binance gives it: REST and live minutes, the saved history (re-downloaded once
  for markets saved before), dollar candles, replay and scripts. Other venues do not report it, and nothing pretends.
- **Candle details:** bought vs sold for the hovered, the forming and the whole view.
- **Indicators** (Buyers and sellers): *Buyers vs sellers* (per candle and its average), *Cumulative delta*, *Backed move*
  (paid and unpaid parts, in percent).
- **Flow screener:** share bought in the last hour, a *Buyers* sort, and *Buyers absorbed* / *Sellers absorbed* instead of
  a plain *Absorbing* when the split says which side kept pushing (descriptive; no direction is claimed).
- **Scripts:** `bar.buy`, `bar.sell`, `ta.delta()`, `ta.cvd()`, `ta.backed(length)`; examples *Unpaid move fade* (new) and
  *Effort vs result* (now names the absorbed side).

## Reproduce

```
npx vite-node research/flow/partial.ts -- <dir> 24 96         # result 1 and the "flow on top" check
npx vite-node research/flow/fade.ts -- <dir>                   # result 2
npx vite-node research/flow/events.ts -- <dir> 1 1.5           # absorption events
npx vite-node research/flow/vol.ts -- <dir> 6                  # calm or wild hours ahead
npx vite-node research/liquidity/flow.ts -- <dir>              # map weighted by flow
FLOW=1 npx vite-node research/allocation/v2.ts -- <dir> 0.001 out.json   # compass + flow
```
