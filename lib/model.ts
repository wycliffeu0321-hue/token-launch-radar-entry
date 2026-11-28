// Launch Radar model: one sealed DefiLlama snapshot in, one ranked board out.
//
// The valuation is fitted to the snapshot itself. The calibration set ("comps") is the stand-alone
// traded tokens: tokenized protocols with a recorded market cap that pass the same product screen
// as the candidates. A power law, log10(mcap) = alpha + beta * log10(TVL), is fitted to the comps
// by least squares; two further candidate terms climb a ladder on top of it — momentum first, then
// a per-category premium — each tested blind (leave-one-out and a time split) and kept only if the
// geometric mean of its two blind misses falls by at least 1% against the previous ladder step, so
// the shipped launch value is the ladder's final configuration. Launch odds come from the
// snapshot's own record: a peer age curve F(x), the share of protocols at least x years old that
// already record a token, read as the chance of launching within the next 24 months among peers
// that had not launched by this age. Implied value = launch value x odds. No protocol name is ever special-cased: one function
// prices every row, and the board separates pre-token protocols from tokenized ones by the
// snapshot's own fields (a protocol records no token when both gecko_id and symbol are null).
// Pre-token is not enough on its own: a wrapped, staked or bridged product of a token that already
// trades is not a launch candidate, so non-watchlist protocols must also pass the eligibility rule
// the house documented for its watchlist (launchCandidate below) before they can be ranked.

/** The snapshot's protocol entry: exactly the ten fields the sealed input carries. */
export interface SnapshotProtocol {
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

/** The whole snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

/** One row of board.json: the gate's five fields and nothing else. */
export interface BoardRow {
  slug: string;
  name: string;
  rank: number;
  implied_value_usd: number;
  farm_steps: string[];
}

/** One protocol's full working: curve, terms, launch value, odds, range, verdict, plan. */
export interface RadarRow {
  slug: string;
  name: string;
  rank: number;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  age_years: number;
  curve_usd: number;
  premium: number;
  momentum: number;
  launch_value_usd: number;
  odds: number;
  range_lo: number;
  range_hi: number;
  rank_lo: number;
  rank_hi: number;
  implied_value_usd: number;
  watchlist: boolean;
  verdict: 'FARM' | 'MARGINAL' | 'SKIP';
  expected_drop_usd: number;
  fees_usd: number;
  capital_charge_usd: number;
  t_bills_usd: number;
  net_usd: number;
  net_per_hour: number;
  total_hours: number;
  farm_steps: string[];
  est_setup_usd: number;
  est_weekly_min: number;
  hold_weeks: number;
}

/** One calibration comp: a stand-alone traded token, its actual cap and the shipped model's miss. */
export interface CompRow {
  slug: string;
  name: string;
  category: string | null;
  tvl_usd: number;
  mcap_usd: number;
  predicted_usd: number;
  fold: number;
  residual: number;
}

/** One ladder step's blind-test record: median folds with the term added and at the previous step. */
export interface TermTest {
  name: string;
  loo_with: number;
  loo_without: number;
  ts_with: number;
  ts_without: number;
  kept: boolean;
}

/** The validation battery, computed in main.ts and shown on the board and the Method tab. */
export interface ValidationInfo {
  loo_full: number;
  loo_flat: number;
  loo_shipped: number;
  ts_full: number;
  ts_flat: number;
  ts_shipped: number;
  ts_dated: number;
  coverage_50: number;
  coverage_80: number;
  terms: TermTest[];
}

/**
 * One already-tokenized protocol: the model's evidence base. These never appear on the board —
 * a token already exists, so there is no launch to rank — but the ones carrying a recorded market
 * cap are exactly the sample the category multiples are medians of, so the dashboard shows them
 * all, with the ratio each one measured.
 */
export interface TokenizedRow {
  slug: string;
  name: string;
  symbol: string | null;
  category: string | null;
  tvl_usd: number;
  mcap_usd: number | null;
  ratio: number | null;
}

/** A category multiple the board actually used, with the sample count behind it. */
export interface CategoryMultiple {
  category: string;
  samples: number;
  multiple: number;
  fallback: boolean;
}

/** Everything the dashboard renders: header figures, the model card and the rows. */
export interface RadarData {
  as_of: string;
  floor_usd: number;
  totals: {
    scanned: number;
    pre_token: number;
    tokenized: number;
    excluded_not_launch: number;
    eligible: number;
    board_size: number;
    watchlist_size: number;
    watchlist_covered: number;
    total_implied_usd: number;
    comp_count: number;
  };
  model: {
    alpha: number;
    beta: number;
    comp_count: number;
    priced_tokenized: number;
    use_premium: boolean;
    use_momentum: boolean;
    residual_q10: number;
    residual_q25: number;
    residual_q75: number;
    residual_q90: number;
    odds_global_rate: number;
    formula: string;
    validation: ValidationInfo;
  };
  early_size: number;
  live_size: number;
  rows: RadarRow[];
  comps: CompRow[];
  tokenized_rows: TokenizedRow[];
}

const DAY_MS = 86_400_000;

const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));
const round3 = (n: number): number => Math.round(n * 1000) / 1000;
const round2 = (n: number): number => Math.round(n * 100) / 100;

/** Records no token: DefiLlama carries neither a CoinGecko id nor a symbol for the protocol. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.gecko_id === null && p.symbol === null;
}

/**
 * Categories that are a wrapped, staked or bridged product line rather than a protocol awaiting a
 * launch, exactly as the house's watchlist rule names them (RULES.txt, "The snapshot"). Bridge
 * categories are matched by substring on purpose: the snapshot carries three of them — Bridge,
 * Canonical Bridge and Cross Chain Bridge — and each is a bridge. Restaking and Staking Pool are
 * deliberately not here: the documented rule names Liquid Restaking and Restaked BTC only, and the
 * house's own watchlist keeps a Restaking protocol and a Staking Pool, so those stay eligible.
 */
const NOT_LAUNCH_CATEGORIES: ReadonlySet<string> = new Set(['Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);

/** Exchanges whose name at the head of a protocol's name marks an exchange's own product. */
const EXCHANGE_PREFIXES: readonly string[] = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];
const EXCHANGE_HEAD = new RegExp(`^(${EXCHANGE_PREFIXES.join('|')})\\b`, 'i');

/**
 * Why a pre-token protocol is not a launch candidate, or null when it is one. This mirrors the rule
 * the house documented for its watchlist, applied here to every non-watchlist protocol: a wrapped,
 * staked or bridged product of a token that already trades is not a launch candidate — WBTC is
 * Bitcoin already trading under a wrapper, so there is no launch for a radar to find, and ranking
 * it as one would price the wrapper as if its token were still to come. The rule reads only the
 * snapshot's own fields (category and name); no protocol is named.
 */
export function launchExclusion(p: SnapshotProtocol): 'category' | 'version' | 'name-word' | 'exchange' | null {
  if (p.category !== null && (p.category.toLowerCase().includes('bridge') || NOT_LAUNCH_CATEGORIES.has(p.category))) {
    return 'category';
  }
  if (/\s(v\d+(\.\d+)?|\d+\.\d+)$/i.test(p.name)) return 'version';
  if (/\b(wrapped|staked|staking)\b/i.test(p.name)) return 'name-word';
  if (EXCHANGE_HEAD.test(p.name)) return 'exchange';
  return null;
}

/** A launch candidate: a pre-token protocol the documented watchlist rule would not strike out. */
export function launchCandidate(p: SnapshotProtocol): boolean {
  return launchExclusion(p) === null;
}

/** Whole days from listed_at to as_of, clamped at zero; null when either date is absent or bad. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** Median of a non-empty list, computed on a sorted copy so callers keep their order. */
function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

/** A percentile of a non-empty list by linear interpolation on the sorted copy. */
function quantile(values: number[], q: number): number {
  const s = [...values].sort((a, b) => a - b);
  if (s.length === 1) return s[0]!;
  const at = (s.length - 1) * q;
  const lo = Math.floor(at);
  const hi = Math.ceil(at);
  return s[lo]! + (s[hi]! - s[lo]!) * (at - lo);
}

/** Age in years from listed_at to as_of; 0 when the snapshot carries no usable date. */
export function ageYearsOf(p: SnapshotProtocol, asOf: string): number {
  const days = ageDays(asOf, p.listed_at);
  return days === null ? 0 : days / 365.25;
}

/**
 * The calibration set: tokenized protocols with a recorded market cap and TVL that pass the same
 * product screen as the candidates — a stand-alone traded token, not a wrapped, staked, bridged
 * or exchange product of some other token. These are the only rows the curve is fitted to.
 */
export function compSet(snapshot: Snapshot): SnapshotProtocol[] {
  return snapshot.protocols.filter(
    (p) => !isPreToken(p) && p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0 && launchCandidate(p),
  );
}

/** Least-squares fit of log10(mcap) = alpha + beta * log10(TVL) over a set of comps. */
export function fitCurve(comps: SnapshotProtocol[]): { alpha: number; beta: number } {
  if (comps.length < 2) throw new SnapshotError('snapshot carries too few stand-alone comps to fit a curve');
  const xs = comps.map((p) => Math.log10(p.tvl_usd));
  const ys = comps.map((p) => Math.log10(p.mcap_usd!));
  const mx = xs.reduce((a, b) => a + b, 0) / xs.length;
  const my = ys.reduce((a, b) => a + b, 0) / ys.length;
  let num = 0;
  let den = 0;
  for (let i = 0; i < xs.length; i++) {
    num += (xs[i]! - mx) * (ys[i]! - my);
    den += (xs[i]! - mx) ** 2;
  }
  if (den === 0) throw new SnapshotError('comp TVLs carry no spread to fit a curve against');
  const beta = num / den;
  return { alpha: my - beta * mx, beta };
}

/**
 * Per-category premiums over a training set: the median of actual/curve per category, shrunk
 * toward 1 as premium^(n/(n+4)) with n the category's comp count. No comps, no premium.
 */
export function premiumsFor(train: SnapshotProtocol[], alpha: number, beta: number): Map<string, number> {
  const byCategory = new Map<string, number[]>();
  for (const p of train) {
    if (p.category === null) continue;
    const curve = 10 ** (alpha + beta * Math.log10(p.tvl_usd));
    const list = byCategory.get(p.category) ?? [];
    list.push(p.mcap_usd! / curve);
    byCategory.set(p.category, list);
  }
  const out = new Map<string, number>();
  for (const [category, list] of byCategory) {
    out.set(category, median(list) ** (list.length / (list.length + 4)));
  }
  return out;
}

/** The momentum term: the 7-day change carried forward one week, capped at ±20%. */
export function momentumFactor(p: SnapshotProtocol): number {
  return 1 + clamp(p.change_7d ?? 0, -20, 20) / 100;
}

interface ModelConfig {
  usePremium: boolean;
  useMomentum: boolean;
}

/** A launch-value prediction for one protocol from a training set, under a term configuration. */
function predictLaunch(
  p: SnapshotProtocol,
  train: SnapshotProtocol[],
  cfg: ModelConfig,
  fit?: { alpha: number; beta: number },
  premiums?: Map<string, number>,
): number {
  const f = fit ?? fitCurve(train);
  const curve = 10 ** (f.alpha + f.beta * Math.log10(p.tvl_usd));
  let v = curve;
  if (cfg.usePremium) {
    const prem = premiums ?? premiumsFor(train, f.alpha, f.beta);
    v *= p.category !== null ? (prem.get(p.category) ?? 1) : 1;
  }
  if (cfg.useMomentum) v *= momentumFactor(p);
  return v;
}

/** Fold error of a prediction: how many times too big or too small, whichever is worse. */
function foldError(predicted: number, actual: number): number {
  return Math.max(predicted / actual, actual / predicted);
}

/** Leave-one-out predictions for every comp under a configuration (or the flat baseline). */
function looPredictions(comps: SnapshotProtocol[], cfg: ModelConfig | 'flat'): number[] {
  return comps.map((p, i) => {
    const train = comps.filter((_, j) => j !== i);
    if (cfg === 'flat') {
      const med = median(train.map((t) => t.mcap_usd! / t.tvl_usd));
      return med * p.tvl_usd;
    }
    return predictLaunch(p, train, cfg);
  });
}

/**
 * Time split: fit on the oldest half of the comps that carry a listed date, test on the newest
 * half. Undated comps cannot be ordered by date, so they sit this test out — stated on the page.
 */
function timeSplitFold(comps: SnapshotProtocol[], cfg: ModelConfig | 'flat'): { fold: number; dated: number } {
  const dated = comps
    .filter((p) => p.listed_at !== null)
    .sort((a, b) => (a.listed_at! < b.listed_at! ? -1 : a.listed_at! > b.listed_at! ? 1 : a.slug < b.slug ? -1 : 1));
  const half = Math.floor(dated.length / 2);
  const train = dated.slice(0, half);
  const test = dated.slice(half);
  const folds = test.map((p) => {
    if (cfg === 'flat') {
      const med = median(train.map((t) => t.mcap_usd! / t.tvl_usd));
      return foldError(med * p.tvl_usd, p.mcap_usd!);
    }
    return foldError(predictLaunch(p, train, cfg), p.mcap_usd!);
  });
  return { fold: median(folds), dated: dated.length };
}

const CURVE_ONLY: ModelConfig = { usePremium: false, useMomentum: false };
const MOMENTUM_ONLY: ModelConfig = { usePremium: false, useMomentum: true };
const PREMIUM_ONLY: ModelConfig = { usePremium: true, useMomentum: false };
const FULL: ModelConfig = { usePremium: true, useMomentum: true };

/**
 * The validation battery, run as a sequential ladder. Start from the curve alone; consider
 * adding momentum, then the category premium, in that order. A term is KEPT only if the
 * geometric mean of its two blind misses (leave-one-out median fold, time-split median fold)
 * falls by at least 1% versus the previous ladder step; otherwise it is dropped and the ladder
 * continues from the last kept configuration. The shipped configuration is the ladder's final
 * one — the code ships what the Method table says — and the range-honesty figures are measured
 * on the shipped model's own LOO ranges.
 */
export function computeValidation(comps: SnapshotProtocol[]): { validation: ValidationInfo; shipped: ModelConfig } {
  const foldsOf = (cfg: ModelConfig): { loo: number; ts: number; dated: number } => {
    const ts = timeSplitFold(comps, cfg);
    return {
      loo: median(comps.map((p, i) => foldError(looPredictions(comps, cfg)[i]!, p.mcap_usd!))),
      ts: ts.fold,
      dated: ts.dated,
    };
  };
  const combined = (f: { loo: number; ts: number }): number => Math.sqrt(f.loo * f.ts);
  const looFlat = median(comps.map((p, i) => foldError(looPredictions(comps, 'flat')[i]!, p.mcap_usd!)));
  const tsFlat = timeSplitFold(comps, 'flat');
  const full = foldsOf(FULL);
  // Ladder step 0: the curve alone. Step 1: + momentum. Step 2: + category premium, on top of
  // whatever step 1 left standing.
  const curve = foldsOf(CURVE_ONLY);
  const momStep = foldsOf(MOMENTUM_ONLY);
  const momKept = combined(momStep) <= combined(curve) * 0.99;
  const baseCfg: ModelConfig = momKept ? MOMENTUM_ONLY : CURVE_ONLY;
  const base = momKept ? momStep : curve;
  const premCfg: ModelConfig = momKept ? FULL : PREMIUM_ONLY;
  const premStep = foldsOf(premCfg);
  const premKept = combined(premStep) <= combined(base) * 0.99;
  const shipped: ModelConfig = premKept ? premCfg : baseCfg;
  const shippedFolds = premKept ? premStep : base;
  const terms: TermTest[] = [
    {
      name: 'Momentum',
      loo_with: round3(momStep.loo),
      loo_without: round3(curve.loo),
      ts_with: round3(momStep.ts),
      ts_without: round3(curve.ts),
      kept: momKept,
    },
    {
      name: 'Category premium',
      loo_with: round3(premStep.loo),
      loo_without: round3(base.loo),
      ts_with: round3(premStep.ts),
      ts_without: round3(base.ts),
      kept: premKept,
    },
  ];
  const looShippedPreds = looPredictions(comps, shipped);
  const looResiduals = comps.map((p, i) => Math.log10(p.mcap_usd! / looShippedPreds[i]!));
  const q10 = quantile(looResiduals, 0.1);
  const q25 = quantile(looResiduals, 0.25);
  const q75 = quantile(looResiduals, 0.75);
  const q90 = quantile(looResiduals, 0.9);
  const inside = (lo: number, hi: number): number =>
    comps.filter((p, i) => {
      const pred = looShippedPreds[i]!;
      return p.mcap_usd! >= pred * 10 ** lo && p.mcap_usd! <= pred * 10 ** hi;
    }).length;
  const validation: ValidationInfo = {
    loo_full: round3(full.loo),
    loo_flat: round3(looFlat),
    loo_shipped: round3(shippedFolds.loo),
    ts_full: round3(full.ts),
    ts_flat: round3(tsFlat.fold),
    ts_shipped: round3(shippedFolds.ts),
    ts_dated: full.dated,
    coverage_50: Math.round((inside(q25, q75) / comps.length) * 1000) / 10,
    coverage_80: Math.round((inside(q10, q90) / comps.length) * 1000) / 10,
    terms,
  };
  return { validation, shipped };
}

/** Age bands, in years, on which the peer launch curve F is evaluated. */
const AGE_BANDS: readonly number[] = [0, 0.5, 1, 1.5, 2, 3, 4, 6];

/**
 * Launch odds from the snapshot's own record, in the 24-month peer-curve form. F(x) is the
 * share of protocols that record a token among protocols whose listed age is at least x years,
 * evaluated on the bands [0, 0.5, 1, 1.5, 2, 3, 4, 6] — for x beyond the oldest band, the last
 * band's value — computed globally and per category. A candidate's curve is its category's own
 * when the category has at least 15 protocols at least as old as each point the candidate needs
 * (its age and its age + 2 years); otherwise the candidate reads the global curve. odds = (F(a+2) - F(a)) / max(1 - F(a), 0.05), clamped to
 * [0.02, 0.95]: the share of peers that launch within 24 months of this age, among those that
 * had not launched by this age. A single snapshot cannot observe launch dates; age stands in
 * for time at risk, as the Method tab states.
 */
export function launchOdds(snapshot: Snapshot): Map<string, number> {
  const protocols = snapshot.protocols;
  const ages = new Map(protocols.map((p) => [p.slug, ageYearsOf(p, snapshot.as_of)]));
  const isTok = (p: SnapshotProtocol): boolean => !isPreToken(p);
  // F at each band for one pool; a band whose pool is empty carries the previous band's value.
  const bandCurve = (pool: SnapshotProtocol[]): number[] => {
    const out: number[] = [];
    let carry = pool.length > 0 ? pool.filter(isTok).length / pool.length : 0;
    for (const b of AGE_BANDS) {
      const at = pool.filter((p) => ages.get(p.slug)! >= b);
      if (at.length > 0) carry = at.filter(isTok).length / at.length;
      out.push(carry);
    }
    return out;
  };
  // F(x): the value at the largest band at or below x; past the oldest band, the last value.
  const atBand = (curve: number[], x: number): number => {
    let idx = 0;
    for (let i = 0; i < AGE_BANDS.length; i++) if (x >= AGE_BANDS[i]!) idx = i;
    return curve[idx]!;
  };
  const globalCurve = bandCurve(protocols);
  const byCategory = new Map<string, SnapshotProtocol[]>();
  for (const p of protocols) {
    if (p.category === null) continue;
    const list = byCategory.get(p.category) ?? [];
    list.push(p);
    byCategory.set(p.category, list);
  }
  const catCurves = new Map<string, number[]>();
  for (const [cat, list] of byCategory) catCurves.set(cat, bandCurve(list));
  const out = new Map<string, number>();
  for (const p of protocols) {
    const a = ages.get(p.slug)!;
    const catPool = p.category !== null ? byCategory.get(p.category) : undefined;
    const catCurve = p.category !== null ? catCurves.get(p.category) : undefined;
    // One curve per candidate, never a blend of two: the category's own only when the category
    // is at least 15 deep at both points this candidate needs, so a young category's low early
    // curve is never mixed with the global curve's high later one.
    let curve = globalCurve;
    if (catPool !== undefined && catCurve !== undefined) {
      const deep = (x: number): boolean => catPool.filter((q) => ages.get(q.slug)! >= x).length >= 15;
      if (deep(a) && deep(a + 2)) curve = catCurve;
    }
    const fa = atBand(curve, a);
    const fa2 = atBand(curve, a + 2);
    out.set(p.slug, clamp((fa2 - fa) / Math.max(1 - fa, 0.05), 0.02, 0.95));
  }
  return out;
}

/** A per-transaction gas estimate for a chain, in the words the farm plans quote. */
function gasFor(chain: string): string {
  switch (chain) {
    case 'Ethereum':
      return '$8–25 per transaction';
    case 'Arbitrum':
    case 'Base':
    case 'Optimism':
      return '$0.10–1 per transaction';
    case 'Solana':
      return 'about $0.01 per transaction';
    case 'Binance':
    case 'BSC':
      return '$0.10–0.50 per transaction';
    default:
      return 'under $1 per transaction';
  }
}

/** A numeric per-transaction gas figure per chain, the midpoint of the range gasFor quotes. */
function gasMidUsd(chain: string): number {
  switch (chain) {
    case 'Ethereum':
      return 16;
    case 'Arbitrum':
    case 'Base':
    case 'Optimism':
      return 0.55;
    case 'Solana':
      return 0.01;
    case 'Binance':
    case 'BSC':
      return 0.3;
    default:
      return 0.5;
  }
}

/** A dollar figure for a plan step: cents under $100, whole dollars above. */
function money2(n: number): string {
  return n >= 100 ? `$${Math.round(n).toLocaleString('en-US')}` : `$${n.toFixed(2)}`;
}

/** The wording one farm plan works with: protocol, chains, size band, gas and age. */
interface FarmContext {
  name: string;
  chain: string;
  chainList: string;
  rest: string;
  size: string;
  gas: string;
  ageYears: number;
  weeklyMin: number;
}

/** One category's playbook: the core action, the points mechanic, the weekly minutes, the risk. */
interface Playbook {
  action: (c: FarmContext) => string;
  mechanic: (c: FarmContext) => string;
  weeklyMin: number;
  risk: (c: FarmContext) => string;
}

const PLAYBOOKS: Record<string, Playbook> = {
  Lending: {
    action: (c) => `Supply ${c.size} of USDC or ETH as collateral in ${c.name} on ${c.chain}, then borrow 30–40% of it back and re-supply the borrowed asset once. The loop is what lending points programs count, and it keeps liquidation risk low at that ratio.`,
    mechanic: (c) => `Keep the supply and borrow legs open in ${c.name} and make one small extra deposit or repayment each week; lending points accrue on supplied and borrowed balances over time, so duration matters more than transaction count. Budget ${c.weeklyMin} minutes a week.`,
    weeklyMin: 15,
    risk: (c) => `Risk and exit: watch the health factor weekly — if it drifts toward 1.1, repay part of the borrow before anything else. To exit, repay the borrow in full, withdraw the collateral, and never pay a third-party site to "unlock" a ${c.name} airdrop.`,
  },
  Dexs: {
    action: (c) => `Provide ${c.size} of liquidity to the busiest stable or ETH pair in ${c.name} on ${c.chain}, in the default range if it offers concentrated liquidity. Swap volume routed through your position is what DEX points and fee tiers reward.`,
    mechanic: (c) => `Route two or three of your own swaps a week through ${c.name} and keep the LP position open; most DEX loyalty programs weight swap volume plus weeks of liquidity provided. Rebalance the range only if the price leaves it. Budget ${c.weeklyMin} minutes a week.`,
    weeklyMin: 20,
    risk: (c) => `Risk and exit: LP positions carry impermanent loss when the pair's prices diverge, so size it as money you can leave for a full quarter. To exit, remove liquidity in one transaction, swap back to your base asset, and ignore any site asking for a fee to claim ${c.name} rewards.`,
  },
  Bridge: {
    action: (c) => `Bridge ${c.size} of USDC from ${c.chain} to ${c.rest} through ${c.name}, splitting it into two transfers on different days. Then actually use the bridged funds in one app on the destination chain instead of bridging straight back.`,
    mechanic: (c) => `Repeat one modest bridge transfer every week or two and vary the destination chain across ${c.chainList}; bridge points programs typically count unique weeks, distinct routes and retained destination balances. Budget ${c.weeklyMin} minutes a week.`,
    weeklyMin: 15,
    risk: (c) => `Risk and exit: bridges are the most-hacked contracts in DeFi, so never park your whole stack in one transfer and verify the destination address on the official ${c.name} page before signing. To exit, bridge back in tranches under ${c.size} each.`,
  },
  Yield: {
    action: (c) => `Deposit ${c.size} into the highest-TVL vault in ${c.name} on ${c.chain} and hold the vault shares in the same wallet. Vault share balance over time is the balance a points program can snapshot.`,
    mechanic: (c) => `Add a small top-up deposit every week and claim or compound any rewards the vault itself issues; yield programs reward consistent depositors, and compounding keeps your share of the vault growing. Budget ${c.weeklyMin} minutes a week.`,
    weeklyMin: 10,
    risk: (c) => `Risk and exit: a vault is only as safe as the strategies under it, so read which markets the vault lends into before sizing up. To exit, withdraw to the underlying asset first and swap later; never pay an outside site to release ${c.name} earnings.`,
  },
  RWA: {
    action: (c) => `Complete ${c.name}'s onboarding or KYC if your region requires it, then mint or buy ${c.size} of its tokenized treasury or credit asset on ${c.chain}. Hold the asset in the minting wallet rather than moving it to an exchange.`,
    mechanic: (c) => `Hold the RWA position untouched and check the issuer's holder or loyalty page weekly; real-world-asset programs reward holding duration and verified holders, not trading frequency. Budget ${c.weeklyMin} minutes a week.`,
    weeklyMin: 10,
    risk: (c) => `Risk and exit: RWA tokens carry issuer and redemption risk — redemptions can take days and may be gated to verified holders. To exit, redeem through ${c.name}'s own redemption flow, start small, and keep records of every mint for tax purposes.`,
  },
  'Risk Curators': {
    action: (c) => `Deposit ${c.size} of USDC or ETH into a vault curated through ${c.name} on ${c.chain}, choosing the curator's largest vault by TVL. Curated vaults are where allocator points and curator fee-sharing programs are tracked.`,
    mechanic: (c) => `Keep the vault shares and add a small deposit weekly; curator programs score deposit duration and balance, and switching vaults usually resets your standing. Budget ${c.weeklyMin} minutes a week.`,
    weeklyMin: 10,
    risk: (c) => `Risk and exit: you carry both the vault's lending risk and the curator's allocation choices, so check which markets the vault is exposed to monthly. To exit, withdraw from the vault in the app — redemptions are free and no third party needs to approve a ${c.name} claim.`,
  },
  Derivatives: {
    action: (c) => `Deposit ${c.size} of USDC as margin in ${c.name} on ${c.chain} and open one small hedged position (long and short the same asset in equal size) so price moves barely matter while the account stays active.`,
    mechanic: (c) => `Trade a little every week — open and close one small position and keep some margin parked; derivatives points programs weight trading volume, open interest and active weeks together. Budget ${c.weeklyMin} minutes a week.`,
    weeklyMin: 25,
    risk: (c) => `Risk and exit: even hedged books can be liquidated if one leg is closed or funding spikes, so check both legs weekly and keep leverage at 1–2x. To exit, close both legs in the same session, withdraw the margin, and never deposit to a "copy trading" clone of ${c.name}.`,
  },
  Perps: {
    action: (c) => `Deposit ${c.size} of USDC as margin in ${c.name} on ${c.chain} and open one small hedged position (long and short the same asset in equal size) so price moves barely matter while the account stays active.`,
    mechanic: (c) => `Trade a little every week — open and close one small position and keep some margin parked; perp DEX points programs weight trading volume, open interest and active weeks together. Budget ${c.weeklyMin} minutes a week.`,
    weeklyMin: 25,
    risk: (c) => `Risk and exit: even hedged books can be liquidated if one leg is closed or funding spikes, so check both legs weekly and keep leverage at 1–2x. To exit, close both legs in the same session, withdraw the margin, and never deposit to a "copy trading" clone of ${c.name}.`,
  },
  CDP: {
    action: (c) => `Deposit ${c.size} of ETH or a liquid staking token as collateral in ${c.name} on ${c.chain} and mint its stablecoin at no more than 40% of the collateral's value. Hold or use the minted stablecoin inside the same ecosystem.`,
    mechanic: (c) => `Keep the vault open and adjust collateral monthly rather than weekly; CDP points and stability programs reward vault age and minted balances held over time. Budget ${c.weeklyMin} minutes a week.`,
    weeklyMin: 10,
    risk: (c) => `Risk and exit: a sharp collateral drop can liquidate the vault, so keep the mint ratio conservative and set a price alert. To exit, repay the minted stablecoin, close the vault and withdraw collateral — all inside ${c.name}'s own interface.`,
  },
  'Liquid Staking': {
    action: (c) => `Stake ${c.size} of the chain's native asset through ${c.name} on ${c.chain} and keep the liquid staking receipt token in your wallet. If the receipt token earns points elsewhere, deposit it in one partner vault rather than selling it.`,
    mechanic: (c) => `Hold the receipt token and add a small stake monthly; staking programs and partner points campaigns reward receipt-token balances over time, not stake-and-dump activity. Budget ${c.weeklyMin} minutes a week.`,
    weeklyMin: 10,
    risk: (c) => `Risk and exit: the receipt token can trade below the underlying asset and unstaking can take days. To exit, use ${c.name}'s own unstake queue for full value instead of swapping at a discount when you are not in a hurry.`,
  },
  Restaking: {
    action: (c) => `Restake ${c.size} of ETH or a liquid staking token through ${c.name} on ${c.chain} and keep the restaking receipt. Restaking points accrue per hour on restaked balances, so an early, steady position beats a late large one.`,
    mechanic: (c) => `Leave the restaked position untouched and check the operator or AVS selection monthly; restaking programs score balance duration and penalise churn. Budget ${c.weeklyMin} minutes a week.`,
    weeklyMin: 10,
    risk: (c) => `Risk and exit: restaked assets can be slashed for operator faults and withdrawals run through a queue. To exit, start the withdrawal early, keep the claim NFT or receipt safe, and never hand it to a site promising to fast-track a ${c.name} claim.`,
  },
  Payments: {
    action: (c) => `Create an account with ${c.name}, complete any verification it asks for, and route ${c.size} of real payments or transfers through it on ${c.chain}. Genuine payment volume is the activity a payments program can measure.`,
    mechanic: (c) => `Use ${c.name} for one or two real transfers every week instead of your usual rail; payments loyalty programs weight transaction count and retained balances across weeks. Budget ${c.weeklyMin} minutes a week.`,
    weeklyMin: 15,
    risk: (c) => `Risk and exit: keep only working balances in a payments app and sweep savings to your own wallet. To exit, transfer the balance out in one transaction and close the account only after pending payments settle; ${c.name} will never charge a fee to release funds.`,
  },
  Chain: {
    action: (c) => `Bridge ${c.size} to ${c.name}'s chain and become a real user of it: hold the native gas token, make swaps on its main DEX and try one lending app. Ecosystem campaigns score wallets that hold balances and use several apps.`,
    mechanic: (c) => `Do two or three transactions a week on the chain across different apps and keep a balance parked there; chain-level points and grant programs look for sustained, varied activity. Budget ${c.weeklyMin} minutes a week.`,
    weeklyMin: 20,
    risk: (c) => `Risk and exit: a young chain's bridge and apps are its weakest points, so keep the farmed amount small relative to your stack. To exit, bridge back through the official ${c.name} bridge in tranches and keep records of both legs.`,
  },
  Launchpad: {
    action: (c) => `Register on ${c.name}, complete its wallet verification, and stake or commit ${c.size} toward one live sale on ${c.chain}. Allocation tiers on launchpads are set by committed capital and past participation.`,
    mechanic: (c) => `Take part in each new sale at a small size rather than skipping rounds; launchpad loyalty tiers count completed participations across sales. Budget ${c.weeklyMin} minutes a week checking for new sales.`,
    weeklyMin: 15,
    risk: (c) => `Risk and exit: launchpad tokens are illiquid and often fall after listing, so commit only what you can hold through a vesting schedule. To exit, claim allocations only from ${c.name}'s own page and sell in tranches rather than all at the open.`,
  },
};

/** Playbooks for categories the brief's list does not name but the snapshot carries. */
const EXTRA_PLAYBOOKS: Record<string, Playbook> = {
  'Canonical Bridge': PLAYBOOKS.Bridge!,
  'Cross Chain Bridge': PLAYBOOKS.Bridge!,
  'Yield Aggregator': PLAYBOOKS.Yield!,
  'Onchain Capital Allocator': PLAYBOOKS['Risk Curators']!,
  'Liquid Restaking': PLAYBOOKS.Restaking!,
  'Uncollateralized Lending': PLAYBOOKS.Lending!,
  'CDP Manager': PLAYBOOKS.CDP!,
  'Staking Pool': PLAYBOOKS['Liquid Staking']!,
  'Leveraged Farming': PLAYBOOKS.Yield!,
  Farm: PLAYBOOKS.Yield!,
  'Liquidity Manager': PLAYBOOKS.Yield!,
  'Basis Trading': PLAYBOOKS.Derivatives!,
  'Interest Rate Derivatives': PLAYBOOKS.Derivatives!,
  'Options Vault': PLAYBOOKS.Derivatives!,
  'Prediction Market': {
    action: (c) => `Fund ${c.name} with ${c.size} of USDC on ${c.chain} and take small positions in three liquid markets you actually follow. Prediction platforms score wallets on volume and markets traded, not on winning.`,
    mechanic: (c) => `Trade one or two markets a week and let some positions settle rather than closing everything early; settled history is what loyalty and rebate tiers are built from. Budget ${c.weeklyMin} minutes a week.`,
    weeklyMin: 20,
    risk: (c) => `Risk and exit: every position can go to zero, so treat stakes as spent and never chase a losing market with a bigger one. To exit, sell or settle open positions and withdraw; ${c.name} charges no fee to withdraw your own balance.`,
  },
  Insurance: {
    action: (c) => `Buy ${c.size} of cover through ${c.name} on a position you genuinely hold on ${c.chain}, or stake into its capital pool if you prefer the underwriting side. Either side is measurable, long-lived activity.`,
    mechanic: (c) => `Keep the cover or stake running across renewal dates; insurance programs reward capital committed through full cover periods. Budget ${c.weeklyMin} minutes a week.`,
    weeklyMin: 10,
    risk: (c) => `Risk and exit: capital-pool staking can be locked and can absorb claim payouts. To exit, let cover lapse naturally or unstake after the lock ends, and buy cover only through ${c.name}'s own interface.`,
  },
  CEX: {
    action: (c) => `Open an account with ${c.name}, complete its verification, and move ${c.size} of trading capital there. Make your normal spot trades on the exchange instead of splitting them across venues.`,
    mechanic: (c) => `Trade weekly and keep a balance on the exchange between trades; exchange loyalty and points tiers are built from volume plus average balances over time. Budget ${c.weeklyMin} minutes a week.`,
    weeklyMin: 20,
    risk: (c) => `Risk and exit: exchange balances are counterparty exposure, so sweep long-term holdings to your own wallet and farm only with trading capital. To exit, withdraw to your own address and test with a small amount first; ${c.name} never charges to "verify" a withdrawal.`,
  },
};

const GENERIC_PLAYBOOK: Playbook = {
  action: (c) => `Deposit ${c.size} of USDC or the chain's main asset into ${c.name}'s core product on ${c.chain} and keep the position open. A live, funded position is the one activity every points or loyalty program can measure.`,
  mechanic: (c) => `Repeat one qualifying action weekly — a deposit, a claim inside the app, or a small top-up — and keep the balance parked between actions; programs reward active weeks with a balance, not one-off transactions. Budget ${c.weeklyMin} minutes a week.`,
  weeklyMin: 15,
  risk: (c) => `Risk and exit: smart-contract risk applies to any deposit, so start at the low end of the size band and scale only after a clean month. To exit, withdraw through ${c.name}'s own interface and never pay a third party to claim or unlock rewards.`,
};

/** The playbook for a category: exact match, then a keyword match, then the generic plan. */
function playbookFor(category: string | null): Playbook {
  if (category !== null) {
    const exact = PLAYBOOKS[category] ?? EXTRA_PLAYBOOKS[category];
    if (exact !== undefined) return exact;
    const c = category.toLowerCase();
    if (c.includes('bridge')) return PLAYBOOKS.Bridge!;
    if (c.includes('restak')) return PLAYBOOKS.Restaking!;
    if (c.includes('staking') || c.includes('staked')) return PLAYBOOKS['Liquid Staking']!;
    if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return PLAYBOOKS.Lending!;
    if (c.includes('perp') || c.includes('deriv') || c.includes('option')) return PLAYBOOKS.Derivatives!;
    if (c.includes('dex') || c.includes('swap')) return PLAYBOOKS.Dexs!;
    if (c.includes('curator') || c.includes('allocat')) return PLAYBOOKS['Risk Curators']!;
    if (c.includes('rwa') || c.includes('real world')) return PLAYBOOKS.RWA!;
    if (c.includes('pay')) return PLAYBOOKS.Payments!;
    if (c.includes('launch')) return PLAYBOOKS.Launchpad!;
    if (c.includes('yield') || c.includes('farm') || c.includes('vault')) return PLAYBOOKS.Yield!;
    if (c.includes('chain') || c.includes('l1') || c.includes('l2')) return PLAYBOOKS.Chain!;
  }
  return GENERIC_PLAYBOOK;
}

/** Keep a generated step body short enough that, with its cost ending appended, it stays inside the gate's 20–600 character band. */
function fitStep(text: string): string {
  if (text.length <= 548) return text;
  const cut = text.slice(0, 545);
  const at = cut.lastIndexOf(' ');
  return `${cut.slice(0, at > 380 ? at : 545)}...`;
}

/** A whole-dollar figure in the words the farm plans quote it: $3,000. */
function money(n: number): string {
  return `$${n.toLocaleString('en-US')}`;
}

/** The deposit ladder the verdict is evaluated on, smallest first. */
const DEPOSIT_LADDER: readonly number[] = [1000, 2500, 5000, 10000, 25000];

/**
 * One protocol's farm plan and its verdict arithmetic, from the same numbers. Seven steps for
 * every row, day-stamped, each ending with its own $ cost and minutes; the step costs are built
 * from the per-chain gas model, so the plan's fee total is exactly the sum of its steps. The
 * verdict: an assumed launch pool of 7.5% of implied value (an assumption, labelled as one on the
 * page) is shared pro-rata to TVL, so expected drop = 0.075 x implied x deposit / TVL; against it
 * stand the plan's fees and a 2%-a-year capital charge over the hold. The deposit is chosen from
 * the ladder ($1,000 / $2,500 / $5,000 / $10,000 / $25,000, also capped at 0.5% of the row's TVL,
 * rounding down to the ladder): the SMALLEST deposit whose net per hour is $25 or better, if one
 * exists (verdict FARM); otherwise the deposit with the best net per hour (MARGINAL if that net
 * is positive, else SKIP). The plan's text, dollar amounts and verdict panel all use the chosen
 * deposit, never a fixed tier size.
 */
export function farmPlanFor(
  p: SnapshotProtocol,
  ageYears: number,
  impliedUsd: number,
): {
  steps: string[];
  setupUsd: number;
  weeklyMin: number;
  holdWeeks: number;
  feesUsd: number;
  totalHours: number;
  expectedDropUsd: number;
  capitalChargeUsd: number;
  tBillsUsd: number;
  netUsd: number;
  netPerHour: number;
  verdict: 'FARM' | 'MARGINAL' | 'SKIP';
} {
  const chain = p.chains.length > 0 ? p.chains[0]! : 'its main chain';
  const book = playbookFor(p.category);
  const holdWeeks = ageYears >= 3 ? 6 : ageYears >= 1 ? 8 : 12;
  const ageText = ageYears >= 1 ? `about ${ageYears.toFixed(1)} years` : 'under a year';
  const g = gasMidUsd(chain);
  // The plan's fees and hours do not depend on the deposit, so they are settled first; the
  // deposit is then chosen from the ladder against them, and the plan text is written from the
  // chosen deposit.
  const partCosts = [2 * g, g, g * holdWeeks, (p.chains.length > 1 ? 2 : 1) * g, 0, 2 * g];
  const partMinutes = [20, 10, book.weeklyMin * holdWeeks, 5, 5, 15];
  const fees = partCosts.reduce((sum, n) => sum + n, 0);
  const totalMinutes = partMinutes.reduce((sum, n) => sum + n, 0) + 5;
  const totalHours = round2(totalMinutes / 60);
  const capUsd = Math.min(25_000, 0.005 * p.tvl_usd);
  const rungs = DEPOSIT_LADDER.filter((d) => d <= capUsd);
  const choices = (rungs.length > 0 ? rungs : [DEPOSIT_LADDER[0]!]).map((dep) => {
    const drop = 0.075 * impliedUsd * (dep / p.tvl_usd);
    const charge = dep * 0.02 * (holdWeeks / 52);
    const net = drop - fees - charge;
    return { dep, drop, charge, net, nph: net / totalHours };
  });
  const clearing = choices.find((c) => c.nph >= 25);
  const chosen = clearing ?? choices.reduce((best, c) => (c.nph > best.nph ? c : best), choices[0]!);
  const verdict: 'FARM' | 'MARGINAL' | 'SKIP' =
    clearing !== undefined ? 'FARM' : chosen.net > 0 ? 'MARGINAL' : 'SKIP';
  const deposit = chosen.dep;
  const expectedDrop = chosen.drop;
  const capitalCharge = chosen.charge;
  const tBills = deposit * 0.04 * (holdWeeks / 52);
  const net = chosen.net;
  const netPerHour = round2(chosen.nph);
  const ctx: FarmContext = {
    name: p.name,
    chain,
    chainList: p.chains.length > 0 ? p.chains.slice(0, 3).join(', ') : 'its supported chains',
    rest: p.chains.length > 1 ? p.chains.slice(1, 3).join(', ') : 'a second chain it supports',
    size: money(deposit),
    gas: gasFor(chain),
    ageYears,
    weeklyMin: book.weeklyMin,
  };
  const change = p.change_7d;
  const momentum =
    change !== null && change > 0
      ? `Momentum: ${p.name}'s TVL rose ${change.toFixed(2)}% in the snapshot week, so bring the second tranche forward to week two instead of week four, while the growth is being measured.`
      : change !== null && change < 0
        ? `Momentum: ${p.name}'s TVL fell ${Math.abs(change).toFixed(2)}% in the snapshot week, so stage in smaller: half now, half only after a weekly check shows TVL holding, with a tight review until the trend turns.`
        : `Momentum: no clear 7-day TVL trend is recorded for ${p.name}, so stage in evenly — half now, half in week three — and let duration, not timing, do the work.`;
  const discipline =
    `Week 3 — hold discipline: the stated horizon is ${holdWeeks} weeks — ${p.name} has run ${ageText} with no token recorded, and older protocols get the shorter horizon. ` +
    (p.chains.length > 1
      ? `Repeat the core action on a second chain (${ctx.rest}) at a quarter of the size. `
      : `Keep the balance above the starting size for the whole horizon; duration is the signal one-off farmers cannot copy. `) +
    `Before claiming anything, check ${p.name}'s official channels for the claim window and read the vesting terms: if rewards vest, note the unlock dates, and never pay a third party to claim, unlock or fast-track them.`;
  const records =
    `Weekly — records: log every action in a simple sheet — date, action, transaction count, gas paid and the running total cost — and screenshot the position monthly. If ${p.name} ever snapshots balances or opens a claim, that log is the evidence the position was real, early and yours.`;
  const exitTrigger = `Exit if TVL falls under 70% of today's ${money(p.tvl_usd)} (under ${money(Math.round(p.tvl_usd * 0.7))}), whatever the calendar says.`;
  const parts: { body: string; cost: number; minutes: number; timeText: string }[] = [
    {
      body: `Day 0 — setup: fund a fresh wallet for ${p.name} on ${chain} with ${money(deposit)} of working capital plus gas money (${ctx.gas} on ${chain}). ${p.chains.length > 1 ? `${p.name} runs on ${p.chains.length} chains; start on ${chain} and expand later. ` : ''}Keep the seed phrase offline and bookmark the official app instead of trusting search links.`,
      cost: partCosts[0]!,
      minutes: partMinutes[0]!,
      timeText: '20 min',
    },
    { body: `Day 1 — first position: ${book.action(ctx)}`, cost: partCosts[1]!, minutes: partMinutes[1]!, timeText: '10 min' },
    {
      body: `Weekly x${holdWeeks} — the routine: ${book.mechanic(ctx)} ${momentum}`,
      cost: partCosts[2]!,
      minutes: partMinutes[2]!,
      timeText: `${book.weeklyMin} min a week, ${book.weeklyMin * holdWeeks} min in all`,
    },
    {
      body: discipline,
      cost: partCosts[3]!,
      minutes: partMinutes[3]!,
      timeText: '5 min',
    },
    { body: records, cost: partCosts[4]!, minutes: partMinutes[4]!, timeText: '5 min' },
    {
      body: `Day ${holdWeeks * 7} — exit: ${book.risk(ctx)} ${exitTrigger}`,
      cost: partCosts[5]!,
      minutes: partMinutes[5]!,
      timeText: '15 min',
    },
  ];
  const depositNote =
    verdict === 'FARM'
      ? `Deposit ${money(deposit)}: the smallest ladder size ($1,000–$25,000, capped at 0.5% of TVL) whose net clears $25 an hour. `
      : `Deposit ${money(deposit)}: the ladder size ($1,000–$25,000, capped at 0.5% of TVL) with the best net per hour — none clears $25 an hour. `;
  const budget =
    `Budget — the verdict arithmetic: ${depositNote}fees ${money2(fees)} + capital charge ${money2(capitalCharge)} (2% a year on ${money(deposit)} for ${holdWeeks} weeks) = ${money2(fees + capitalCharge)} of cost, against an expected drop of ${money2(expectedDrop)} (assumption: a launch pool of 7.5% of implied value shared pro-rata to TVL). Net ${money2(net)}, ${money2(netPerHour)} an hour over ${totalHours} hours: ${verdict}. The same deposit in T-bills at 4% would pay ${money2(tBills)}.`;
  const steps = [
    ...parts.map((s) => `${fitStep(s.body)} — ${money2(s.cost)} · ${s.timeText}.`),
    `${fitStep(budget)} — $0.00 · 5 min.`,
  ];
  return {
    steps,
    setupUsd: deposit,
    weeklyMin: book.weeklyMin,
    holdWeeks,
    feesUsd: round2(fees),
    totalHours,
    expectedDropUsd: round2(expectedDrop),
    capitalChargeUsd: round2(capitalCharge),
    tBillsUsd: round2(tBills),
    netUsd: round2(net),
    netPerHour,
    verdict,
  };
}

/** A deterministic LCG (fixed seed) for the bootstrap: same snapshot in, same ranges out. */
function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** Score every eligible launch candidate — watchlist and screened rest alike — and rank them all. */
export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const watch = new Set(snapshot.watchlist);
  const preToken = snapshot.protocols.filter(isPreToken);
  // Eligibility: watchlist members were vetted by the house's rule when the list was made, so they
  // are always eligible; every other pre-token protocol must pass the same rule (launchCandidate)
  // before it can be scored onto the board.
  let excludedNotLaunch = 0;
  const candidates = preToken.filter((p) => {
    if (watch.has(p.slug) || launchCandidate(p)) return true;
    excludedNotLaunch++;
    return false;
  });
  // The model: fit the curve on the stand-alone comps, blind-test the two extra terms, ship what
  // survives. Residual quartiles of the shipped model on the comps set each row's range.
  const comps = compSet(snapshot);
  const { validation, shipped } = computeValidation(comps);
  const fit = fitCurve(comps);
  const premiums = premiumsFor(comps, fit.alpha, fit.beta);
  const shippedPred = (p: SnapshotProtocol): number => predictLaunch(p, comps, shipped, fit, premiums);
  const residuals = comps.map((p) => Math.log10(p.mcap_usd! / shippedPred(p)));
  const resQ10 = quantile(residuals, 0.1);
  const resQ25 = quantile(residuals, 0.25);
  const resQ75 = quantile(residuals, 0.75);
  const resQ90 = quantile(residuals, 0.9);
  const odds = launchOdds(snapshot);
  const scored = candidates.map((p) => {
    const curve = 10 ** (fit.alpha + fit.beta * Math.log10(p.tvl_usd));
    const premium = p.category !== null ? (premiums.get(p.category) ?? 1) : 1;
    const momentum = momentumFactor(p);
    const launchValue =
      curve * (shipped.usePremium ? premium : 1) * (shipped.useMomentum ? momentum : 1);
    const rowOdds = odds.get(p.slug) ?? 0.02;
    const implied = Math.max(1, Math.round(launchValue * rowOdds));
    return { p, curve, premium, momentum, launchValue, odds: rowOdds, implied, ageYears: ageYearsOf(p, snapshot.as_of) };
  });
  const byRank = (a: (typeof scored)[number], b: (typeof scored)[number]): number =>
    b.implied - a.implied || b.p.tvl_usd - a.p.tvl_usd || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0);
  // The board is complete: every eligible candidate is ranked, not a top slice of them.
  const ranked = [...scored].sort(byRank);
  // Bootstrap rank ranges: 100 seeded refits. Each refit resamples the comps with replacement,
  // refits the curve (and the premiums, when the shipped model carries them), re-prices every
  // candidate and re-ranks the board; a row's range is its best and worst rank across refits.
  const rankLo = new Map<string, number>();
  const rankHi = new Map<string, number>();
  {
    const rnd = lcg(987654321);
    for (let refit = 0; refit < 100; refit++) {
      const sample: SnapshotProtocol[] = [];
      for (let i = 0; i < comps.length; i++) sample.push(comps[Math.floor(rnd() * comps.length)]!);
      const f2 = fitCurve(sample);
      const prem2 = shipped.usePremium ? premiumsFor(sample, f2.alpha, f2.beta) : null;
      const boot = scored
        .map((s) => {
          let lv = 10 ** (f2.alpha + f2.beta * Math.log10(s.p.tvl_usd));
          if (prem2 !== null) lv *= s.p.category !== null ? (prem2.get(s.p.category) ?? 1) : 1;
          if (shipped.useMomentum) lv *= s.momentum;
          return { slug: s.p.slug, implied: Math.max(1, Math.round(lv * s.odds)), tvl: s.p.tvl_usd };
        })
        .sort((a, b) => b.implied - a.implied || b.tvl - a.tvl || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
      boot.forEach((b, i) => {
        const rank = i + 1;
        if (!rankLo.has(b.slug) || rank < rankLo.get(b.slug)!) rankLo.set(b.slug, rank);
        if (!rankHi.has(b.slug) || rank > rankHi.get(b.slug)!) rankHi.set(b.slug, rank);
      });
    }
  }
  const rows: RadarRow[] = ranked.map((s, i) => {
    const farm = farmPlanFor(s.p, s.ageYears, s.implied);
    return {
      slug: s.p.slug,
      name: s.p.name,
      rank: i + 1,
      category: s.p.category,
      chains: s.p.chains,
      tvl_usd: s.p.tvl_usd,
      change_7d: s.p.change_7d,
      listed_at: s.p.listed_at,
      age_years: Math.round(s.ageYears * 10) / 10,
      curve_usd: round2(s.curve),
      premium: round3(s.premium),
      momentum: round3(s.momentum),
      launch_value_usd: Math.round(s.launchValue),
      odds: round3(s.odds),
      range_lo: Math.round(s.launchValue * 10 ** resQ25),
      range_hi: Math.round(s.launchValue * 10 ** resQ75),
      rank_lo: rankLo.get(s.p.slug) ?? i + 1,
      rank_hi: rankHi.get(s.p.slug) ?? i + 1,
      implied_value_usd: s.implied,
      watchlist: watch.has(s.p.slug),
      verdict: farm.verdict,
      expected_drop_usd: farm.expectedDropUsd,
      fees_usd: farm.feesUsd,
      capital_charge_usd: farm.capitalChargeUsd,
      t_bills_usd: farm.tBillsUsd,
      net_usd: farm.netUsd,
      net_per_hour: farm.netPerHour,
      total_hours: farm.totalHours,
      farm_steps: farm.steps,
      est_setup_usd: farm.setupUsd,
      est_weekly_min: farm.weeklyMin,
      hold_weeks: farm.holdWeeks,
    };
  });
  const compRows: CompRow[] = comps
    .map((p) => {
      const predicted = shippedPred(p);
      return {
        slug: p.slug,
        name: p.name,
        category: p.category,
        tvl_usd: p.tvl_usd,
        mcap_usd: p.mcap_usd!,
        predicted_usd: Math.round(predicted),
        fold: round3(foldError(predicted, p.mcap_usd!)),
        residual: round3(Math.log10(p.mcap_usd! / predicted)),
      };
    })
    .sort((a, b) => b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
  // The calibration universe, shown in full on the dashboard's Tokenized tab: every protocol that
  // already records a token, with its market-cap-to-TVL ratio where the snapshot records a cap.
  const tokenizedRows: TokenizedRow[] = snapshot.protocols
    .filter((p) => !isPreToken(p))
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      symbol: p.symbol,
      category: p.category,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      ratio: p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0 ? Math.round((p.mcap_usd / p.tvl_usd) * 10000) / 10000 : null,
    }))
    .sort((a, b) => b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
  const board: BoardRow[] = rows.map((r) => ({
    slug: r.slug,
    name: r.name,
    rank: r.rank,
    implied_value_usd: r.implied_value_usd,
    farm_steps: r.farm_steps,
  }));
  const pricedTokenized = snapshot.protocols.filter(
    (p) => !isPreToken(p) && p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0,
  ).length;
  const radar: RadarData = {
    as_of: snapshot.as_of,
    floor_usd: snapshot.floor_usd,
    totals: {
      scanned: snapshot.protocols.length,
      pre_token: preToken.length,
      tokenized: snapshot.protocols.length - preToken.length,
      excluded_not_launch: excludedNotLaunch,
      eligible: candidates.length,
      board_size: rows.length,
      watchlist_size: snapshot.watchlist.length,
      watchlist_covered: rows.filter((r) => r.watchlist).length,
      total_implied_usd: rows.reduce((sum, r) => sum + r.implied_value_usd, 0),
      comp_count: comps.length,
    },
    model: {
      alpha: Math.round(fit.alpha * 10000) / 10000,
      beta: Math.round(fit.beta * 10000) / 10000,
      comp_count: comps.length,
      priced_tokenized: pricedTokenized,
      use_premium: shipped.usePremium,
      use_momentum: shipped.useMomentum,
      residual_q10: round3(resQ10),
      residual_q25: round3(resQ25),
      residual_q75: round3(resQ75),
      residual_q90: round3(resQ90),
      odds_global_rate: round3(snapshot.protocols.filter((p) => !isPreToken(p)).length / snapshot.protocols.length),
      formula:
        `Launch value = 10^(${fit.alpha.toFixed(4)} + ${fit.beta.toFixed(4)} x log10(TVL)) — a power law fitted by least squares to the ${comps.length} stand-alone traded tokens` +
        (shipped.usePremium ? ' x category premium (shrunk toward 1)' : ' — the category premium was dropped by the blind-test ladder') +
        (shipped.useMomentum ? ' x momentum (the 7d change carried one week, capped at ±20%)' : ' — the momentum term was dropped by the blind-test ladder') +
        '. Implied value = launch value x launch odds. Range: launch value x 10^(residual quartiles of the comps).',
      validation,
    },
    early_size: rows.filter((r) => !r.watchlist).length,
    live_size: snapshot.protocols.length - preToken.length,
    rows,
    comps: compRows,
    tokenized_rows: tokenizedRows,
  };
  return { board, radar };
}

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return { as_of: o.as_of, source: o.source, floor_usd: o.floor_usd, protocols, watchlist: o.watchlist as string[] };
}

/** Why a board is not one the gate will take, or null: size, coverage, ranks, order, values, steps. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100 || board.length > 4000) return `the board holds ${board.length} rows, outside 100..4000`;
  const bySlugMap = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const seen = new Set<string>();
  for (const r of board) {
    if (!bySlugMap.has(r.slug)) return `${r.slug} is not one of the snapshot's protocols`;
    if (seen.has(r.slug)) return `${r.slug} appears twice on the board`;
    seen.add(r.slug);
  }
  const missing = snapshot.watchlist.filter((s) => !seen.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  const byRankOrder = [...board].sort((a, b) => a.rank - b.rank);
  for (let i = 1; i < byRankOrder.length; i++) {
    if (byRankOrder[i]!.implied_value_usd > byRankOrder[i - 1]!.implied_value_usd) {
      return `rank ${byRankOrder[i]!.rank} outvalues rank ${byRankOrder[i - 1]!.rank}`;
    }
  }
  if (board.length >= 2 && byRankOrder[0]!.implied_value_usd === byRankOrder[byRankOrder.length - 1]!.implied_value_usd) {
    return 'every row shares one implied value: a board that ranks nothing by value is not a ranking';
  }
  for (const r of board) {
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0 || r.implied_value_usd > 1e14) {
      return `${r.slug} has implied value ${r.implied_value_usd}`;
    }
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `${r.slug} has ${r.farm_steps.length} farm steps`;
    for (const s of r.farm_steps) {
      const len = s.trim().length;
      if (len < 20 || len > 600) return `${r.slug} has a farm step of ${len} characters`;
    }
  }
  return null;
}

/** The dashboard's data as one script: window.RADAR, no fetch and no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR = ${JSON.stringify(radar)};\n`;
}
