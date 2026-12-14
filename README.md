# Token Radar

**Which pre-token DeFi protocols are actually worth farming?** Token Radar
ranks 198 pre-token protocols by **expected value** — held-out-tested implied
launch value × modelled two-year launch odds — instead of by hype, and puts a
costed farm / thin / skip verdict on every row.

![Token Radar board](screenshots/1-board.png)

Every protocol in the input snapshot is accounted for: the 198 ranked rows
plus a named ledger lane for the rest (128 token already trades, 288 token
recorded with no market cap, 43 bridge products, 43 staked/wrapped products,
42 centralised exchanges, 11 versioned re-deploys, 5 wrapped/staked by name —
758 in total). The full 40-protocol watchlist is covered, plus 158 early
protocols below the $50M floor.

## Key results

All figures are recomputed from the input snapshot on every run and shown on
the dashboard — nothing is hard-coded.

| Model / test | Median error | Within 2× | Within 3× |
| --- | ---: | ---: | ---: |
| radar-5, leave-one-out | ×3.19 | 32.8% | 46.2% |
| radar-4, leave-one-out | ×3.36 | 31.1% | 47.1% |
| radar-5, repeated 5-fold (20 rounds) | ×3.31 | 32.9% | 46.8% |
| radar-4, repeated 5-fold | ×3.42 | 31.7% | 47.3% |

Median factor error predicting the 119 live-token peers' market caps. The
launch-odds model scores repeated 5-fold **AUC 0.790** (Brier 0.182 vs 0.241
for the base rate). Model terms were kept only if they helped in both
held-out tests; a chain-breadth multiplier and a fitted age coefficient
failed both and were dropped, as did a shuffled-noise placebo term (the
control).

## How it works

**Value** is the geometric mean of two independent calibrations fitted on the
119 live-token peers (market cap recorded, CEX excluded):

- **A — median-ratio:** effective TVL = √(TVL × $27.3M peer median), times
  the category's median mcap/effective-TVL multiple shrunk toward the global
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
10 farm, 57 thin, 131 skip at the stated capital tiers — most airdrop
farming does not pay once time and capital are costed, and the board says so.

## Run it

Node 22.18+ (TypeScript runs as-is), standard library only, no dependencies
to install:

```sh
node main.ts --input path/to/snapshot.json --output out
```

The input is a DefiLlama protocol snapshot (the committed `out/` was built
from the 2026-11-14 snapshot of 758 protocols; the snapshot file itself is not
in this repo). A run writes `board.json`, `data.js`, `dashboard/`,
`screenshots/` and `dossier.json` to the output directory. Runs are
deterministic — every random draw comes from a seeded generator, so two runs
write identical bytes. Open `dashboard/index.html` to browse the board
offline; it renders with no network.

## Repo layout

- `main.ts` — entrypoint: fit, rank, evidence, write outputs
- `lib/model.ts` — value ensemble, odds model, ledger, farm economics,
  bootstrap rank ranges, held-out tests
- `dashboard/` — static page (board, live-token, market, model views),
  36 KB of source
- `out/` — committed outputs from the 2026-11-14 snapshot
- `screenshots/` — board, detail drawer, filtered view (1440×900)
- `vendor/makefun-board.ts` — the make.fun kit's dossier builder, unmodified

## Status & roadmap

Actively maintained. The committed board is built from the 2026-11-14
snapshot; next steps, in order:

- **Refresh the snapshot** — re-run the pipeline on current DefiLlama data
  and publish the updated board (the model refits itself on every run).
- **Widen coverage** — review the ledger lanes for protocols that have
  become rankable since the snapshot and add any that now pass the rule.
- **Sharpen the odds model** — test additional launch signals (funding,
  points-programme activity) against the same held-out bar: a term is only
  kept if it improves both tests.

Issues and suggestions are welcome — see [CONTRIBUTING.md](CONTRIBUTING.md).

## License

MIT — see [LICENSE](LICENSE).

---

Built for [make.fun](https://make.fun/bounty/token-radar-01)'s Token Radar
bounty; radar-5 is the current model, radar-4 is kept on the
`radar-4-fallback` branch.

[![make.fun bounty](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/kailane666666/token-radar/rank.svg)](https://make.fun/bounty/token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/kailane666666/token-radar/reward.svg)](https://make.fun/bounty/token-radar-01)
