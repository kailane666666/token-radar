# Token Radar (radar-5)

[![make.fun bounty](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/kailane666666/token-radar/rank.svg)](https://make.fun/bounty/token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/kailane666666/token-radar/reward.svg)](https://make.fun/bounty/token-radar-01)

A token launch radar for make.fun's "Build the best token launch radar" bounty.
It reads the sealed DefiLlama snapshot (758 protocols, 2026-11-14), ranks the
198 protocols that record no token and pass the house rule by **expected
value** — gross implied launch value × modelled two-year launch odds — and
accounts for every other protocol in a named ledger lane (128 token already
trades, 288 token recorded with no market cap, 43 bridge products, 43
staked/wrapped products, 42 centralised exchanges, 11 versioned re-deploys,
5 wrapped/staked by name; lanes sum to 758). The full 40-protocol watchlist
is covered, plus 158 early protocols below the $50M floor.

## Model

**Value** is the geometric mean of two independent calibrations fitted on the
119 live-token peers (market cap recorded, CEX excluded):

- **A — median-ratio:** effective TVL = √(TVL × $27.3M peer median), times the
  category's median mcap/effective-TVL multiple shrunk toward the global
  median in log space, times growth and maturity multipliers.
- **B — Huber size curve:** log market cap on log TVL by Huber regression
  (fitted slope 0.49 — value scales with roughly the square root of TVL),
  plus each category's shrunk median residual.

**Odds** are a logistic peer model of "token recorded" (category token rate,
TVL, age, 7d growth; 525 comparable protocols), converted to the conditional
chance of launching within two years given no token today, so odds fall with
age. Rank ranges come from 200 bootstrap refits of both models.

**Farm verdicts** net each plan to money: a community pool worth 10% of
expected value, shared pro-rata by capital against farming capital of about
4% of TVL, minus gas, time at $20/hour and a 4.5% T-bill capital cost.
10 farm, 57 thin, 131 skip at the stated capital tiers.

## Held-out evidence

Recomputed from the sealed snapshot on every run and shown on the dashboard.
Median factor error predicting the 119 peers' market caps:

| Model / test | Median error | Within 2× | Within 3× |
| --- | ---: | ---: | ---: |
| radar-5, leave-one-out | ×3.19 | 32.8% | 46.2% |
| radar-4, leave-one-out | ×3.36 | 31.1% | 47.1% |
| radar-5, repeated 5-fold (20 rounds) | ×3.31 | 32.9% | 46.8% |
| radar-4, repeated 5-fold | ×3.42 | 31.7% | 47.3% |

Odds model: repeated 5-fold AUC 0.790, Brier 0.182 vs 0.241 for the base
rate. Terms were kept only if they helped in both held-out tests; a
chain-breadth multiplier and a fitted age coefficient failed both and were
dropped, as did a shuffled-noise placebo term (the control).

## Run

```sh
mkdir -p out
MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json
```

Node 22.18+ (TypeScript runs as-is), standard library only. Writes
`board.json`, `data.js`, `dashboard/`, `screenshots/` and `dossier.json` to
the output directory. Two runs write identical bytes.

## Layout

- `main.ts` — entrypoint: fit, rank, evidence, write outputs
- `lib/model.ts` — value ensemble, odds model, ledger, farm economics,
  bootstrap rank ranges, held-out tests
- `dashboard/` — static page (board, live-token, market, model views),
  36 KB of source, renders with no network
- `screenshots/` — board, detail drawer, filtered view (1440×900)
- `vendor/makefun-board.ts` — the kit's dossier builder, unmodified

MIT licensed.
