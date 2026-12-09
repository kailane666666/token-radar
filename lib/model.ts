// Token Radar radar-5 model.
//
// Value: geometric mean of two independent calibrations fitted on the
// snapshot's live-token protocols (market cap recorded, CEX excluded):
//   A. effective-TVL median-ratio calibration (size exponent 1/2, category
//      multiple shrunk in log space), with growth and maturity multipliers.
//   B. Huber log-log size curve plus a shrunk median category offset.
// Odds: logistic peer model of "token recorded" (category rate, TVL, age,
// growth), converted to the conditional chance of a launch inside two
// years for a protocol that records no token today; those odds fall with
// age. Board rank is by expected value = gross implied value x odds.
// Every term was kept or dropped by two held-out tests (leave-one-out and
// repeated 5-fold) against the radar-4 baseline; the chain-count term and
// a fitted age coefficient failed both and are not used. A shuffled-noise
// placebo term also failed to help. The entry recomputes those tests at
// build time and ships the numbers in the dashboard evidence panel.

export interface Protocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export interface Snapshot {
  as_of: string;
  floor_usd: number;
  protocols: Protocol[];
  watchlist: string[];
}

export const MODEL_VERSION = 'radar-5';
export const ODDS_HORIZON_DAYS = 730;

// ---------- small numeric helpers ----------

export function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const n = s.length;
  return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2;
}

export function mean(xs: number[]): number {
  return xs.reduce((a, b) => a + b, 0) / xs.length;
}

export function clamp(x: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, x));
}

// Deterministic PRNG so two runs write identical bytes.
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function solveLinear(A: number[][], b: number[]): number[] {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < n; c++) {
    let piv = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[piv][c])) piv = r;
    [M[c], M[piv]] = [M[piv], M[c]];
    const d = M[c][c];
    for (let j = c; j <= n; j++) M[c][j] /= d;
    for (let r = 0; r < n; r++) {
      if (r !== c && M[r][c] !== 0) {
        const f = M[r][c];
        for (let j = c; j <= n; j++) M[r][j] -= f * M[c][j];
      }
    }
  }
  return M.map((row) => row[n]);
}

function weightedLeastSquares(X: number[][], y: number[], w: number[], ridge: number[]): number[] {
  const k = X[0].length;
  const A = Array.from({ length: k }, () => Array(k).fill(0));
  const b = Array(k).fill(0);
  X.forEach((xi, idx) => {
    for (let i = 0; i < k; i++) {
      b[i] += w[idx] * xi[i] * y[idx];
      for (let j = 0; j < k; j++) A[i][j] += w[idx] * xi[i] * xi[j];
    }
  });
  for (let i = 0; i < k; i++) A[i][i] += ridge[i];
  return solveLinear(A, b);
}

// Huber IRLS: downweights the zombie-token and moonshot outliers that
// dominate a plain least-squares fit of log market cap.
function huberRegress(X: number[][], y: number[]): number[] {
  const ridge = X[0].map(() => 1e-9);
  let w = y.map(() => 1);
  let beta = weightedLeastSquares(X, y, w, ridge);
  for (let it = 0; it < 30; it++) {
    const res = y.map((yi, i) => yi - X[i].reduce((s, x, j) => s + x * beta[j], 0));
    const scale = 1.4826 * median(res.map(Math.abs)) || 1;
    const cut = 1.345 * scale;
    w = res.map((r) => (Math.abs(r) <= cut ? 1 : cut / Math.abs(r)));
    const next = weightedLeastSquares(X, y, w, ridge);
    const diff = Math.max(...next.map((v, i) => Math.abs(v - beta[i])));
    beta = next;
    if (diff < 1e-10) break;
  }
  return beta;
}

function logisticRegress(X: number[][], y: number[], ridge = 1): number[] {
  const k = X[0].length;
  let beta = Array(k).fill(0);
  for (let it = 0; it < 80; it++) {
    const g = Array(k).fill(0);
    const H = Array.from({ length: k }, () => Array(k).fill(0));
    X.forEach((xi, idx) => {
      const z = xi.reduce((s, x, j) => s + x * beta[j], 0);
      const pr = 1 / (1 + Math.exp(-clamp(z, -30, 30)));
      const w = Math.max(pr * (1 - pr), 1e-9);
      for (let i = 0; i < k; i++) {
        g[i] += xi[i] * (y[idx] - pr);
        for (let j = 0; j < k; j++) H[i][j] += w * xi[i] * xi[j];
      }
    });
    for (let i = 0; i < k; i++) {
      H[i][i] += i ? ridge : 1e-9;
      if (i) g[i] -= ridge * beta[i];
    }
    const step = solveLinear(H, g);
    beta = beta.map((v, i) => v + step[i]);
    if (Math.max(...step.map(Math.abs)) < 1e-10) break;
  }
  return beta;
}

// ---------- protocol classification ----------

const EXCLUDED_CATEGORIES = new Set([
  'Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX',
]);
const EXCHANGE_PREFIXES = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];
const VERSION_SUFFIX = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;

export function hasToken(p: Protocol): boolean {
  return p.gecko_id !== null || p.symbol !== null;
}

export function ageDays(p: Protocol, asOf: string): number | null {
  if (!p.listed_at) return null;
  return Math.round((Date.parse(asOf + 'T00:00:00Z') - Date.parse(p.listed_at + 'T00:00:00Z')) / 864e5);
}

// Why a pre-token protocol is not ranked, mirroring the house watchlist
// rule: wrapped/staked/bridged products of a token that already trades,
// exchange products, and versioned re-deploys are not launches to come.
export function exclusionReason(p: Protocol): string | null {
  if (p.category === 'Bridge' || p.category === 'Canonical Bridge') return 'bridge';
  if (p.category === 'Liquid Staking' || p.category === 'Liquid Restaking' || p.category === 'Restaked BTC')
    return 'staked';
  if (p.category === 'CEX') return 'cex';
  if (VERSION_SUFFIX.test(p.name)) return 'version';
  if (WRAPPED_WORD.test(p.name)) return 'wrapped';
  if (EXCHANGE_PREFIXES.some((e) => p.name.startsWith(e))) return 'exchange';
  return null;
}

export function isRankable(p: Protocol): boolean {
  return !hasToken(p) && exclusionReason(p) === null;
}

export interface LedgerLane {
  key: string;
  label: string;
  count: number;
  note: string;
}

// Every one of the snapshot's protocols lands in exactly one lane.
export function buildLedger(snap: Snapshot): LedgerLane[] {
  const lanes: LedgerLane[] = [
    { key: 'ranked', label: 'Ranked board', count: 0, note: 'records no token, passes the house rule' },
    { key: 'trades', label: 'Token already trades', count: 0, note: 'market cap recorded; calibration peers' },
    { key: 'token-nomcap', label: 'Token recorded, no market cap', count: 0, note: 'launched already, not a launch to come' },
    { key: 'bridge', label: 'Bridge products', count: 0, note: 'pre-token bridges of assets that trade' },
    { key: 'staked', label: 'Staked / wrapped products', count: 0, note: 'liquid staking, restaking, wrapped forms' },
    { key: 'cex', label: 'Centralised exchanges', count: 0, note: 'exchange businesses, not DeFi launches' },
    { key: 'version', label: 'Versioned re-deploys', count: 0, note: 'V2-style names; the token question sits with V1' },
    { key: 'wrapped', label: 'Wrapped / staked by name', count: 0, note: 'name carries wrapped, staked or staking' },
    { key: 'exchange', label: 'Exchange-branded', count: 0, note: 'name begins with an exchange' },
  ];
  const byKey = new Map(lanes.map((l) => [l.key, l]));
  for (const p of snap.protocols) {
    if (hasToken(p)) {
      byKey.get(p.mcap_usd !== null && p.mcap_usd > 0 ? 'trades' : 'token-nomcap')!.count++;
    } else {
      const reason = exclusionReason(p);
      byKey.get(reason === null ? 'ranked' : reason)!.count++;
    }
  }
  return lanes;
}

// ---------- value model ----------

function growthMultiplier(p: Protocol): number {
  return 1 + (clamp(p.change_7d ?? 0, -60, 120) / 100) * 0.5;
}

function maturityMultiplier(p: Protocol, asOf: string): number {
  const a = ageDays(p, asOf) ?? 365;
  return 0.6 + (0.4 * a) / (a + 365);
}

export interface ValueModel {
  predict(p: Protocol): number;
  parts(p: Protocol): { medianRatio: number; sizeCurve: number; categoryMultiple: number };
  sizeSlope: number;
  referenceTvl: number;
  calibration: { category: string; live: number; multiple: number; offset: number }[];
}

// Calibration peers: live-token protocols with a recorded market cap,
// centralised exchanges left out (their ratios price exchange businesses).
export function livePeers(snap: Snapshot): Protocol[] {
  return snap.protocols.filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.category !== 'CEX');
}

export function fitValueModel(train: Protocol[], asOf: string): ValueModel {
  // A: effective TVL = sqrt(TVL x reference), category median multiple
  // shrunk toward the global median in log space (prior strength 10).
  const referenceTvl = median(train.map((p) => p.tvl_usd));
  const effTvl = (p: Protocol) => Math.sqrt(p.tvl_usd * referenceTvl);
  const globalMultiple = median(train.map((p) => p.mcap_usd! / effTvl(p)));
  const ratiosByCat = new Map<string, number[]>();
  for (const p of train) {
    const key = p.category ?? 'Uncategorised';
    if (!ratiosByCat.has(key)) ratiosByCat.set(key, []);
    ratiosByCat.get(key)!.push(p.mcap_usd! / effTvl(p));
  }
  const multiple = new Map<string, number>();
  for (const [cat, ratios] of ratiosByCat) {
    const m = median(ratios);
    const shrunk = Math.exp(
      (ratios.length * Math.log(m) + 10 * Math.log(globalMultiple)) / (ratios.length + 10),
    );
    multiple.set(cat, clamp(shrunk, 0.05, 1));
  }
  const fallbackMultiple = clamp(globalMultiple, 0.05, 1);
  const predictA = (p: Protocol) =>
    effTvl(p) *
    (multiple.get(p.category ?? 'Uncategorised') ?? fallbackMultiple) *
    growthMultiplier(p) *
    maturityMultiplier(p, asOf);

  // B: Huber log-log size curve, then each category's median residual
  // shrunk toward zero (prior strength 6).
  const beta = huberRegress(
    train.map((p) => [1, Math.log(p.tvl_usd)]),
    train.map((p) => Math.log(p.mcap_usd!)),
  );
  const baseB = (p: Protocol) => beta[0] + beta[1] * Math.log(p.tvl_usd);
  const residualsByCat = new Map<string, number[]>();
  for (const p of train) {
    const key = p.category ?? 'Uncategorised';
    if (!residualsByCat.has(key)) residualsByCat.set(key, []);
    residualsByCat.get(key)!.push(Math.log(p.mcap_usd!) - baseB(p));
  }
  const offset = new Map<string, number>();
  for (const [cat, residuals] of residualsByCat) {
    offset.set(cat, (median(residuals) * residuals.length) / (residuals.length + 6));
  }
  const predictB = (p: Protocol) =>
    Math.exp(baseB(p) + (offset.get(p.category ?? 'Uncategorised') ?? 0));

  const cats = new Set([...multiple.keys(), ...offset.keys()]);
  return {
    predict: (p) => Math.sqrt(predictA(p) * predictB(p)),
    parts: (p) => ({
      medianRatio: predictA(p),
      sizeCurve: predictB(p),
      categoryMultiple: multiple.get(p.category ?? 'Uncategorised') ?? fallbackMultiple,
    }),
    sizeSlope: beta[1],
    referenceTvl,
    calibration: [...cats]
      .map((category) => ({
        category,
        live: ratiosByCat.get(category)?.length ?? 0,
        multiple: multiple.get(category) ?? fallbackMultiple,
        offset: offset.get(category) ?? 0,
      }))
      .sort((a, b) => b.live - a.live || a.category.localeCompare(b.category)),
  };
}

// The radar-4 baseline, rebuilt for the held-out comparison: calibration A
// plus the chain-breadth multiplier radar-5 drops.
export function fitRadar4Baseline(train: Protocol[], asOf: string): (p: Protocol) => number {
  const referenceTvl = median(train.map((p) => p.tvl_usd));
  const effTvl = (p: Protocol) => Math.sqrt(p.tvl_usd * referenceTvl);
  const globalMultiple = median(train.map((p) => p.mcap_usd! / effTvl(p)));
  const ratiosByCat = new Map<string, number[]>();
  for (const p of train) {
    const key = p.category ?? 'Uncategorised';
    if (!ratiosByCat.has(key)) ratiosByCat.set(key, []);
    ratiosByCat.get(key)!.push(p.mcap_usd! / effTvl(p));
  }
  const multiple = new Map<string, number>();
  for (const [cat, ratios] of ratiosByCat) {
    const m = median(ratios);
    multiple.set(
      cat,
      clamp(
        Math.exp((ratios.length * Math.log(m) + 10 * Math.log(globalMultiple)) / (ratios.length + 10)),
        0.05,
        1,
      ),
    );
  }
  const fallbackMultiple = clamp(globalMultiple, 0.05, 1);
  return (p) =>
    effTvl(p) *
    (multiple.get(p.category ?? 'Uncategorised') ?? fallbackMultiple) *
    growthMultiplier(p) *
    maturityMultiplier(p, asOf) *
    (1 + 0.02 * Math.min(p.chains.length - 1, 10));
}

// ---------- held-out tests ----------

export interface ErrorSummary {
  n: number;
  medianFactor: number;
  within2x: number;
  within3x: number;
  meanLogError: number;
}

function summarise(errors: number[]): ErrorSummary {
  return {
    n: errors.length,
    medianFactor: median(errors),
    within2x: errors.filter((e) => e <= 2).length / errors.length,
    within3x: errors.filter((e) => e <= 3).length / errors.length,
    meanLogError: mean(errors.map(Math.log)),
  };
}

type FitFn = (train: Protocol[]) => (p: Protocol) => number;
const factorError = (predict: (p: Protocol) => number, p: Protocol) => {
  const v = predict(p);
  return Math.max(v / p.mcap_usd!, p.mcap_usd! / v);
};

export function leaveOneOut(peers: Protocol[], fit: FitFn): ErrorSummary {
  return summarise(peers.map((p, i) => factorError(fit(peers.filter((_, j) => j !== i)), p)));
}

export function repeatedKFold(
  peers: Protocol[],
  fit: FitFn,
  reps = 20,
  folds = 5,
  seed = 20261209,
): ErrorSummary {
  const rng = mulberry32(seed);
  const errors: number[] = [];
  for (let r = 0; r < reps; r++) {
    const idx = peers.map((_, i) => i);
    for (let i = idx.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [idx[i], idx[j]] = [idx[j], idx[i]];
    }
    for (let f = 0; f < folds; f++) {
      const test = idx.filter((_, i) => i % folds === f);
      const train = idx.filter((_, i) => i % folds !== f).map((i) => peers[i]);
      const predict = fit(train);
      for (const i of test) errors.push(factorError(predict, peers[i]));
    }
  }
  return summarise(errors);
}

// ---------- token odds ----------

export interface OddsModel {
  // P(token recorded) for a protocol with these traits at a given age.
  probAtAge(p: Protocol, age: number): number;
  // P(launch within the horizon | records no token today).
  launchOdds(p: Protocol): number;
  beta: number[];
  categoryRates: { category: string; n: number; rate: number }[];
}

// Peer population for the odds fit: every protocol outside the excluded
// product categories, token or not. Category enters as its shrunk
// token-recorded rate (log-odds), beside TVL, age and 7d growth.
export function oddsPopulation(snap: Snapshot): Protocol[] {
  return snap.protocols.filter((p) => !EXCLUDED_CATEGORIES.has(p.category ?? ''));
}

export function fitOddsModel(population: Protocol[], asOf: string): OddsModel {
  const baseRate = mean(population.map((p) => (hasToken(p) ? 1 : 0)));
  const agg = new Map<string, [number, number]>();
  for (const p of population) {
    const key = p.category ?? 'Uncategorised';
    const a = agg.get(key) ?? [0, 0];
    a[0]++;
    a[1] += hasToken(p) ? 1 : 0;
    agg.set(key, a);
  }
  const rate = new Map<string, number>();
  for (const [cat, [n, t]] of agg) rate.set(cat, (t + 8 * baseRate) / (n + 8));

  const features = (p: Protocol, age: number, ageUnknown: boolean): number[] => {
    const r = rate.get(p.category ?? 'Uncategorised') ?? baseRate;
    return [
      1,
      Math.log(r / (1 - r)),
      Math.log10(p.tvl_usd / 1e6),
      Math.log1p(age / 365),
      ageUnknown ? 1 : 0,
      clamp(p.change_7d ?? 0, -60, 120) / 100,
    ];
  };
  const beta = logisticRegress(
    population.map((p) => features(p, ageDays(p, asOf) ?? 730, ageDays(p, asOf) === null)),
    population.map((p) => (hasToken(p) ? 1 : 0)),
  );
  // The unknown-age flag stays as recorded while the age itself moves, so
  // conditional odds compare like with like.
  const probAtAge = (p: Protocol, age: number) => {
    const z = features(p, age, ageDays(p, asOf) === null).reduce((s, x, j) => s + x * beta[j], 0);
    return 1 / (1 + Math.exp(-clamp(z, -30, 30)));
  };
  return {
    probAtAge,
    launchOdds: (p) => {
      const age = ageDays(p, asOf) ?? 730;
      const now = probAtAge(p, age);
      const later = probAtAge(p, age + ODDS_HORIZON_DAYS);
      return clamp((later - now) / Math.max(1 - now, 1e-9), 0.01, 0.95);
    },
    beta,
    categoryRates: [...agg.entries()]
      .map(([category, [n]]) => ({ category, n, rate: rate.get(category)! }))
      .sort((a, b) => b.n - a.n || a.category.localeCompare(b.category)),
  };
}

export interface OddsEvidence {
  n: number;
  auc: number;
  brier: number;
  baseBrier: number;
}

// Repeated 5-fold cross-validated discrimination of the odds model,
// refitting the category rates inside each fold so no label leaks into a
// test row. Four shuffles, averaged, so the number is not one lucky split.
export function oddsCrossValidation(population: Protocol[], asOf: string): OddsEvidence {
  const rng = mulberry32(20261210);
  const y = population.map((p) => (hasToken(p) ? 1 : 0));
  const aucs: number[] = [];
  const briers: number[] = [];
  for (let rep = 0; rep < 4; rep++) {
    const idx = population.map((_, i) => i);
    for (let i = idx.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [idx[i], idx[j]] = [idx[j], idx[i]];
    }
    const scores = Array(population.length).fill(0);
    for (let f = 0; f < 5; f++) {
      const test = idx.filter((_, i) => i % 5 === f);
      const train = idx.filter((_, i) => i % 5 !== f).map((i) => population[i]);
      const model = fitOddsModel(train, asOf);
      for (const i of test) {
        const p = population[i];
        scores[i] = model.probAtAge(p, ageDays(p, asOf) ?? 730);
      }
    }
    const pos = scores.filter((_, i) => y[i] === 1);
    const neg = scores.filter((_, i) => y[i] === 0);
    let wins = 0;
    for (const a of pos) for (const b of neg) wins += a > b ? 1 : a === b ? 0.5 : 0;
    aucs.push(wins / (pos.length * neg.length));
    briers.push(mean(scores.map((s, i) => (s - y[i]) ** 2)));
  }
  const base = mean(y);
  return {
    n: population.length,
    auc: mean(aucs),
    brier: mean(briers),
    baseBrier: mean(y.map((t) => (base - t) ** 2)),
  };
}

// ---------- farm economics ----------

export interface FarmEconomics {
  capital: number;
  holdDays: number;
  txCount: number;
  hours: number;
  poolUsd: number;
  shareOfPool: number;
  expectedUsd: number;
  gasUsd: number;
  timeUsd: number;
  capitalCostUsd: number;
  netUsd: number;
  netPerHour: number;
  breakEvenOdds: number;
  verdict: 'farm' | 'thin' | 'skip';
}

const GAS_BY_CHAIN: Record<string, number> = {
  Ethereum: 8, Solana: 0.05, Base: 0.5, Arbitrum: 0.5, Optimism: 0.5,
  Polygon: 0.3, BSC: 0.4, Avalanche: 0.6, Bitcoin: 3, Tron: 1.5,
};
export const POOL_SHARE_OF_EV = 0.1; // community allocation, stated on the page
export const FARMING_TVL_FRACTION = 0.04; // share of TVL that is points-farming capital
export const TIME_VALUE_PER_HOUR = 20;
export const TBILL_RATE = 0.045;

export function capitalTier(p: Protocol): number {
  if (p.tvl_usd >= 1e9) return 2500;
  if (p.tvl_usd >= 250e6) return 1000;
  if (p.tvl_usd >= 50e6) return 500;
  return 250;
}

// Pro-rata economics: the expected community pool (10% of expected value)
// is shared in proportion to capital against the points-farming slice of
// TVL (about 4% of it; the rest is mercenary or passive capital that does
// not chase points), then gas, time and the T-bill opportunity cost of
// the capital are netted out.
export function farmEconomics(
  p: Protocol,
  grossValue: number,
  odds: number,
  asOf: string,
): FarmEconomics {
  const capital = capitalTier(p);
  const age = ageDays(p, asOf);
  const holdDays = age === null ? 45 : age < 90 ? 90 : age < 180 ? 60 : age < 365 ? 45 : 30;
  const weeklyActions = Math.floor(holdDays / 7);
  const txCount = 3 + weeklyActions;
  const hours = 1.5 + 0.25 * weeklyActions + 0.5;
  const gasPerTx = GAS_BY_CHAIN[p.chains[0]] ?? 2;
  const poolUsd = POOL_SHARE_OF_EV * grossValue * odds;
  const shareOfPool = capital / (FARMING_TVL_FRACTION * p.tvl_usd + capital);
  const expectedUsd = poolUsd * shareOfPool;
  const gasUsd = txCount * gasPerTx;
  const timeUsd = hours * TIME_VALUE_PER_HOUR;
  const capitalCostUsd = capital * TBILL_RATE * (holdDays / 365);
  const netUsd = expectedUsd - gasUsd - timeUsd - capitalCostUsd;
  const netPerHour = netUsd / hours;
  const breakEvenOdds =
    (gasUsd + timeUsd + capitalCostUsd) /
    Math.max(POOL_SHARE_OF_EV * grossValue * shareOfPool, 1e-9);
  return {
    capital, holdDays, txCount, hours, poolUsd, shareOfPool, expectedUsd,
    gasUsd, timeUsd, capitalCostUsd, netUsd, netPerHour, breakEvenOdds,
    verdict: netUsd > 0 && netPerHour >= TIME_VALUE_PER_HOUR ? 'farm' : netUsd > 0 ? 'thin' : 'skip',
  };
}

const CATEGORY_ACTION: Record<string, [string, string]> = {
  'Risk Curators': ['deposit into a curator vault and keep the position through at least two weekly rebalances',
    'curator strategy risk: check the vault holdings weekly and exit if allocations drift into illiquid collateral'],
  Dexs: ['provide liquidity in a core pool and route a few genuine swaps through it each week',
    'impermanent loss: size the position so a 30% move in either leg is survivable'],
  Lending: ['supply a major asset and take a small, well-collateralised borrow against it',
    'liquidation risk: keep health factor above 1.6 and set a price alert before you sleep'],
  RWA: ['hold the tokenised asset position and complete any identity step the issuer requires early',
    'issuer and redemption risk: read the redemption terms; some RWA tokens gate exits'],
  Yield: ['deposit into a yield vault and let it compound without frequent withdrawals',
    'strategy risk: underlying protocols can be exploited; prefer vaults with published audits'],
  'Yield Aggregator': ['deposit into the aggregator vault and keep the receipt token in the same wallet',
    'compounded smart-contract risk: you inherit every underlying protocol failure mode'],
  Derivatives: ['open small, fully-collateralised positions and close them cleanly rather than leaving dust',
    'funding and liquidation risk: small size only; a farmed account that blows up earns nothing'],
  'Basis Trading': ['hold the delta-neutral position through a full funding cycle instead of churning it',
    'depeg and funding-flip risk: monitor the basis weekly and unwind if funding turns persistently negative'],
  CDP: ['mint a modest stablecoin amount against over-collateral and keep the vault healthy',
    'liquidation risk: over-collateralise well beyond the minimum and watch oracle prices'],
  Restaking: ['restake through the native flow and delegate to an operator with a public track record',
    'slashing risk: restaked capital secures other services; read what you are securing'],
  Chain: ['bridge a working balance in and use native applications weekly so the account looks lived-in',
    'bridge risk: use the canonical bridge where one exists and keep bridge exposure brief'],
  Payments: ['route a few real payments through the protocol each week and keep receipts in-wallet',
    'counterparty risk: keep only working balances in payment rails, never savings'],
};
const DEFAULT_ACTION: [string, string] = [
  'use the protocol for its stated purpose with a real position, not wash activity',
  'smart-contract risk: check audit history and keep the position sized to a total loss',
];

const money = (v: number) =>
  v >= 1000 ? '$' + Math.round(v).toLocaleString('en-US') : '$' + v.toFixed(2);

export function farmSteps(
  p: Protocol,
  grossValue: number,
  odds: number,
  econ: FarmEconomics,
): string[] {
  const [action, risk] = CATEGORY_ACTION[p.category ?? ''] ?? DEFAULT_ACTION;
  const chain = p.chains[0] ?? 'its main chain';
  const verdictLine =
    econ.verdict === 'farm'
      ? `Verdict: farm. Expected net ${money(econ.netUsd)} over ${econ.holdDays} days (${money(econ.netPerHour)}/hour) after gas, time and T-bill cost.`
      : econ.verdict === 'thin'
        ? `Verdict: thin. Expected net ${money(econ.netUsd)} (${money(econ.netPerHour)}/hour); only worth it if your time is cheaper than $${TIME_VALUE_PER_HOUR}/hour.`
        : `Verdict: skip at this size. Expected net ${money(econ.netUsd)}; the pro-rata share does not cover gas and time unless launch odds beat ${(econ.breakEvenOdds * 100).toFixed(0)}%.`;
  return [
    `Set aside ${money(econ.capital)} of working capital on ${chain}; implied gross value ${money(grossValue)} at ${(odds * 100).toFixed(0)}% two-year launch odds gives expected value ${money(grossValue * odds)}.`,
    `First week: ${action}. Budget ${econ.txCount} transactions in total; gas at current ${chain} prices is about ${money(econ.gasUsd)}.`,
    `Hold for ${econ.holdDays} days with one genuine action a week; points systems reward duration and consistency over one large deposit.`,
    `Keep the same wallet throughout and avoid splitting across many wallets; sybil filters are the commonest reason farmed accounts earn zero.`,
    `Risk check: ${risk}.`,
    `Costs netted out: gas ${money(econ.gasUsd)}, ${econ.hours.toFixed(1)} hours of time ${money(econ.timeUsd)}, capital at a ${(TBILL_RATE * 100).toFixed(1)}% T-bill rate ${money(econ.capitalCostUsd)}; expected pro-rata share of a 10%-of-EV community pool, against farming capital of about 4% of TVL, is ${money(econ.expectedUsd)}.`,
    verdictLine,
  ];
}

// ---------- bootstrap rank ranges ----------

export interface RankRange {
  low: number;
  median: number;
  high: number;
}

// Resample the calibration peers and the odds population, refit both
// models, and re-rank the board; the spread is the honest rank uncertainty.
export function bootstrapRankRanges(
  board: Protocol[],
  peers: Protocol[],
  population: Protocol[],
  asOf: string,
  reps = 200,
): Map<string, RankRange> {
  const rng = mulberry32(20261211);
  const ranks = new Map<string, number[]>(board.map((p) => [p.slug, []]));
  const resample = <T,>(xs: T[]): T[] =>
    Array.from({ length: xs.length }, () => xs[Math.floor(rng() * xs.length)]);
  for (let r = 0; r < reps; r++) {
    const value = fitValueModel(resample(peers), asOf);
    const odds = fitOddsModel(resample(population), asOf);
    const scored = board
      .map((p) => ({ slug: p.slug, ev: value.predict(p) * odds.launchOdds(p) }))
      .sort((a, b) => b.ev - a.ev || a.slug.localeCompare(b.slug));
    scored.forEach((row, i) => ranks.get(row.slug)!.push(i + 1));
  }
  const out = new Map<string, RankRange>();
  for (const [slug, rs] of ranks) {
    const s = [...rs].sort((a, b) => a - b);
    out.set(slug, {
      low: s[Math.floor(0.1 * (s.length - 1))],
      median: s[Math.floor(0.5 * (s.length - 1))],
      high: s[Math.ceil(0.9 * (s.length - 1))],
    });
  }
  return out;
}
