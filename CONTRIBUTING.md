# Contributing to Token Radar

Thanks for your interest. Token Radar is a small, dependency-free TypeScript
project; contributions of all sizes are welcome.

## Run it locally

You need Node 22.18+ (TypeScript runs as-is) and a DefiLlama protocol
snapshot JSON:

```sh
node main.ts --input path/to/snapshot.json --output out
```

Then open `out/dashboard/index.html` in a browser — it renders offline.
Runs are deterministic: two runs on the same snapshot write identical bytes,
which makes diffs easy to review.

## Report a bug

Open an issue with the bug report template. Please include the snapshot date
(or attach the snapshot if you can), the exact command you ran, and what you
expected vs. what happened. If a number on the board looks wrong, name the
protocol and the figure — most model questions are easier to answer with a
concrete row.

## Suggest a protocol or a model change

Use the feature request template. For a missing protocol, say which one and
why it should be rankable (pre-token, not a bridge/wrapped/CEX product). For
model changes, note that new terms are only kept if they improve **both**
held-out tests (leave-one-out and repeated 5-fold) — if you have numbers,
include them; if not, a clear hypothesis is fine.

## Pull requests

Keep changes focused, match the existing code style, and re-run the pipeline
so the held-out evidence on the dashboard reflects your change. If your
change moves the headline numbers, say so in the PR description.
