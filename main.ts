// Token Radar radar-5 entrypoint.
//
// Reads the sealed snapshot, fits the value and odds models, ranks every
// rankable pre-token protocol by expected value, and writes the board,
// the dashboard data, and the dossier. Output defaults to
// $MAKEFUN_OUTPUT_DIR (the grader's /output); --input and --output exist
// for local runs. Two runs write identical bytes: every random draw in
// the model comes from a seeded generator.

import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier } from './vendor/makefun-board.ts';
import {
  MODEL_VERSION,
  ageDays,
  bootstrapRankRanges,
  buildLedger,
  farmEconomics,
  farmSteps,
  fitOddsModel,
  fitRadar4Baseline,
  fitValueModel,
  hasToken,
  isRankable,
  leaveOneOut,
  livePeers,
  oddsCrossValidation,
  oddsPopulation,
  repeatedKFold,
  type Protocol,
  type Snapshot,
} from './lib/model.ts';

const repoDir = dirname(fileURLToPath(import.meta.url));

function argValue(flag: string): string | null {
  const i = process.argv.indexOf(flag);
  return i >= 0 && i + 1 < process.argv.length ? process.argv[i + 1] : null;
}

const inputPath = argValue('--input') ?? '/input/snapshot.json';
const outputDir = argValue('--output') ?? process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

const snap = JSON.parse(readFileSync(inputPath, 'utf8')) as Snapshot;
const asOf = snap.as_of;
const watchlist = new Set(snap.watchlist);

const peers = livePeers(snap);
const population = oddsPopulation(snap);
const valueModel = fitValueModel(peers, asOf);
const oddsModel = fitOddsModel(population, asOf);
const boardProtocols = snap.protocols.filter(isRankable);
const rankRanges = bootstrapRankRanges(boardProtocols, peers, population, asOf);

const round = (v: number, digits = 4) => Math.round(v * 10 ** digits) / 10 ** digits;

const scored = boardProtocols
  .map((p) => {
    const gross = valueModel.predict(p);
    const odds = oddsModel.launchOdds(p);
    return { p, gross, odds, ev: gross * odds };
  })
  .sort((a, b) => b.ev - a.ev || a.p.slug.localeCompare(b.p.slug));

const rows = scored.map(({ p, gross, odds, ev }, i) => {
  const econ = farmEconomics(p, gross, odds, asOf);
  const range = rankRanges.get(p.slug)!;
  const parts = valueModel.parts(p);
  return {
    rank: i + 1,
    slug: p.slug,
    name: p.name,
    category: p.category ?? 'Uncategorised',
    chains: p.chains,
    tvl_usd: p.tvl_usd,
    change_7d: p.change_7d,
    age_days: ageDays(p, asOf),
    watchlist: watchlist.has(p.slug),
    gross_value_usd: Math.round(gross),
    launch_odds_2y: round(odds),
    implied_value_usd: Math.max(1, Math.round(ev)),
    rank_range: [range.low, range.median, range.high],
    model_parts: {
      median_ratio_usd: Math.round(parts.medianRatio),
      size_curve_usd: Math.round(parts.sizeCurve),
      category_multiple: round(parts.categoryMultiple),
    },
    farm: {
      capital_usd: econ.capital,
      hold_days: econ.holdDays,
      tx_count: econ.txCount,
      hours: round(econ.hours, 2),
      expected_usd: round(econ.expectedUsd, 2),
      gas_usd: round(econ.gasUsd, 2),
      time_usd: round(econ.timeUsd, 2),
      capital_cost_usd: round(econ.capitalCostUsd, 2),
      net_usd: round(econ.netUsd, 2),
      net_per_hour: round(econ.netPerHour, 2),
      break_even_odds: round(econ.breakEvenOdds),
      verdict: econ.verdict,
    },
    farm_steps: farmSteps(p, gross, odds, econ),
  };
});

// Held-out evidence, recomputed from the sealed snapshot on every run so
// the dashboard numbers are the model's own, not pasted claims.
const fitRadar5 = (train: Protocol[]) => {
  const m = fitValueModel(train, asOf);
  return (p: Protocol) => m.predict(p);
};
const fitRadar4 = (train: Protocol[]) => fitRadar4Baseline(train, asOf);
const evidence = {
  peers: peers.length,
  odds_population: population.length,
  size_slope: round(valueModel.sizeSlope, 3),
  reference_tvl_usd: Math.round(valueModel.referenceTvl),
  radar5: {
    leave_one_out: leaveOneOut(peers, fitRadar5),
    repeated_5fold: repeatedKFold(peers, fitRadar5),
  },
  radar4: {
    leave_one_out: leaveOneOut(peers, fitRadar4),
    repeated_5fold: repeatedKFold(peers, fitRadar4),
  },
  odds: oddsCrossValidation(population, asOf),
  odds_beta: oddsModel.beta.map((b) => round(b, 3)),
};

const ledger = buildLedger(snap);

const liveList = snap.protocols
  .filter((p) => hasToken(p) && p.mcap_usd !== null && p.mcap_usd > 0)
  .sort((a, b) => b.mcap_usd! - a.mcap_usd!)
  .map((p) => ({
    slug: p.slug,
    name: p.name,
    category: p.category ?? 'Uncategorised',
    chains: p.chains,
    tvl_usd: p.tvl_usd,
    mcap_usd: p.mcap_usd,
    ratio: round(p.mcap_usd! / p.tvl_usd),
    symbol: p.symbol,
  }));

const categoryAgg = new Map<string, { rows: number; tvl: number; ev: number; top: string }>();
for (const r of rows) {
  const a = categoryAgg.get(r.category) ?? { rows: 0, tvl: 0, ev: 0, top: r.name };
  a.rows++;
  a.tvl += r.tvl_usd;
  a.ev += r.implied_value_usd;
  categoryAgg.set(r.category, a);
}
const calibrationByCat = new Map(valueModel.calibration.map((c) => [c.category, c]));
const oddsRateByCat = new Map(oddsModel.categoryRates.map((c) => [c.category, c]));
const categories = [...categoryAgg.entries()]
  .map(([category, a]) => ({
    category,
    rows: a.rows,
    tvl_usd: a.tvl,
    ev_usd: a.ev,
    top: a.top,
    live_peers: calibrationByCat.get(category)?.live ?? 0,
    multiple: round(calibrationByCat.get(category)?.multiple ?? 0),
    token_rate: round(oddsRateByCat.get(category)?.rate ?? 0, 3),
  }))
  .sort((a, b) => b.ev_usd - a.ev_usd);

const data = {
  model_version: MODEL_VERSION,
  as_of: asOf,
  floor_usd: snap.floor_usd,
  protocol_count: snap.protocols.length,
  watchlist_count: snap.watchlist.length,
  watchlist_covered: rows.filter((r) => r.watchlist).length,
  total_ev_usd: rows.reduce((s, r) => s + r.implied_value_usd, 0),
  total_gross_usd: rows.reduce((s, r) => s + r.gross_value_usd, 0),
  verdicts: {
    farm: rows.filter((r) => r.farm.verdict === 'farm').length,
    thin: rows.filter((r) => r.farm.verdict === 'thin').length,
    skip: rows.filter((r) => r.farm.verdict === 'skip').length,
  },
  evidence,
  ledger,
  rows,
  live: liveList,
  categories,
  calibration: valueModel.calibration.map((c) => ({
    category: c.category,
    live: c.live,
    multiple: round(c.multiple),
    offset: round(c.offset, 3),
  })),
};

mkdirSync(outputDir, { recursive: true });
cpSync(join(repoDir, 'dashboard'), join(outputDir, 'dashboard'), { recursive: true });
cpSync(join(repoDir, 'screenshots'), join(outputDir, 'screenshots'), { recursive: true });
writeFileSync(
  join(outputDir, 'board.json'),
  JSON.stringify({ model_version: MODEL_VERSION, as_of: asOf, rows }, null, 1) + '\n',
);
writeFileSync(join(outputDir, 'data.js'), 'window.RADAR_DATA = ' + JSON.stringify(data) + ';\n');
writeFileSync(join(outputDir, 'dossier.json'), buildDossier(outputDir, { text_max_bytes: 65536 }));

console.log(
  `${MODEL_VERSION}: ${rows.length} board rows, watchlist ${data.watchlist_covered}/${data.watchlist_count}, ` +
    `ledger ${ledger.reduce((s, l) => s + l.count, 0)}/${snap.protocols.length}, ` +
    `LOO median x${evidence.radar5.leave_one_out.medianFactor.toFixed(2)} ` +
    `(radar-4 x${evidence.radar4.leave_one_out.medianFactor.toFixed(2)}), ` +
    `odds AUC ${evidence.odds.auc.toFixed(3)}`,
);
