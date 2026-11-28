// Launch Radar model: one sealed DefiLlama snapshot in, one ranked board out.
//
// The valuation is anchored to the snapshot itself. Protocols that already record a token give a
// market-cap-to-TVL ratio; the median of that ratio inside a category is the multiple a pre-token
// protocol in the same category is priced at. The raw TVL x multiple figure is then adjusted for
// seven-day TVL momentum, for how long the protocol has run with no token recorded, and for how
// many chains it operates on. No protocol name is ever special-cased: one function prices every row,
// and the board separates pre-token protocols from tokenized ones by the snapshot's own fields
// (a protocol records no token when both gecko_id and symbol are null). Pre-token is not enough on
// its own: a wrapped, staked or bridged product of a token that already trades is not a launch
// candidate, so non-watchlist protocols must also pass the eligibility rule the house documented
// for its watchlist (launchCandidate below) before they can be ranked.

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

/** One protocol's full working: the inputs, the multiple, the three adjustments, the result. */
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
  multiple: number;
  growth_adj: number;
  age_adj: number;
  chain_adj: number;
  implied_value_usd: number;
  watchlist: boolean;
  farm_steps: string[];
  est_setup_usd: number;
  est_weekly_min: number;
  hold_weeks: number;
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
  };
  model: {
    global_median: number;
    global_q1: number;
    global_q3: number;
    tokenized_samples: number;
    formula: string;
    categories: CategoryMultiple[];
  };
  early_size: number;
  live_size: number;
  rows: RadarRow[];
  tokenized_rows: TokenizedRow[];
}

const DAY_MS = 86_400_000;

const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));
const round3 = (n: number): number => Math.round(n * 1000) / 1000;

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

/**
 * The reference multiples: mcap/TVL ratios of the snapshot's tokenized protocols, median per
 * category where a category has at least three samples, and the global median as the fallback.
 */
export function referenceMultiples(snapshot: Snapshot): {
  globalMedian: number;
  globalQ1: number;
  globalQ3: number;
  samples: number;
  perCategory: Map<string, { median: number; samples: number }>;
} {
  const ratios: number[] = [];
  const byCategory = new Map<string, number[]>();
  for (const p of snapshot.protocols) {
    if (p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0) {
      const ratio = p.mcap_usd / p.tvl_usd;
      ratios.push(ratio);
      if (p.category !== null) {
        const list = byCategory.get(p.category) ?? [];
        list.push(ratio);
        byCategory.set(p.category, list);
      }
    }
  }
  if (ratios.length === 0) throw new SnapshotError('snapshot carries no tokenized protocol to price against');
  const perCategory = new Map<string, { median: number; samples: number }>();
  for (const [category, list] of byCategory) {
    if (list.length >= 3) perCategory.set(category, { median: median(list), samples: list.length });
  }
  return {
    globalMedian: median(ratios),
    globalQ1: quantile(ratios, 0.25),
    globalQ3: quantile(ratios, 0.75),
    samples: ratios.length,
    perCategory,
  };
}

/** The multiple one protocol is priced at, and whether the global fallback supplied it. */
function multipleFor(
  p: SnapshotProtocol,
  refs: ReturnType<typeof referenceMultiples>,
): { multiple: number; samples: number; fallback: boolean } {
  if (p.category !== null) {
    const hit = refs.perCategory.get(p.category);
    if (hit !== undefined) return { multiple: hit.median, samples: hit.samples, fallback: false };
  }
  return { multiple: refs.globalMedian, samples: refs.samples, fallback: true };
}

/** One protocol's three adjustments, exactly as the dashboard's "Why this value" panel states them. */
export function adjustments(p: SnapshotProtocol, asOf: string): {
  growthAdj: number;
  ageAdj: number;
  chainAdj: number;
  ageYears: number;
} {
  const days = ageDays(asOf, p.listed_at);
  const ageYears = days === null ? 0 : days / 365.25;
  return {
    growthAdj: clamp(1 + (p.change_7d ?? 0) / 100, 0.7, 1.6),
    ageAdj: 1 + Math.min(ageYears, 6) * 0.06,
    chainAdj: 1 + Math.min(Math.max(p.chains.length - 1, 0), 4) * 0.03,
    ageYears,
  };
}

/** Position-size band for a farm plan, from the protocol's own TVL tier. */
function sizeBand(tvl: number): { text: string; mid: number } {
  if (tvl >= 500_000_000) return { text: '$1,000–$5,000', mid: 3000 };
  if (tvl >= 100_000_000) return { text: '$500–$2,000', mid: 1250 };
  if (tvl >= 25_000_000) return { text: '$250–$1,000', mid: 625 };
  return { text: '$100–$500', mid: 300 };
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

/** Keep a generated step inside the gate's 20–600 character band, with margin to spare. */
function fitStep(text: string): string {
  if (text.length <= 580) return text;
  const cut = text.slice(0, 577);
  const at = cut.lastIndexOf(' ');
  return `${cut.slice(0, at > 400 ? at : 577)}...`;
}

/** A whole-dollar figure in the words the farm plans quote it: $3,000. */
function money(n: number): string {
  return `$${n.toLocaleString('en-US')}`;
}

/**
 * One protocol's farm plan: six steps, seven for a watchlist protocol. Setup states its cost
 * ("Setup about $X"); the category playbook gives the core action and the weekly mechanic, whose
 * "about N minutes a week" the mechanic quotes; a momentum line read from the sign of the
 * protocol's own 7-day TVL change is appended to the mechanic; a hold-and-exit discipline step
 * states a horizon in weeks tied to the protocol's listed age (older protocols get the shorter
 * horizon) with claim and vesting checks; a records step keeps the evidence; the playbook's risk
 * step closes. A watchlist protocol also gets a priority step after setup. Every fact in the plan
 * is the row's own — name, chains, TVL tier, trend, age, category — interpolated, never hand-set.
 */
export function farmStepsFor(
  p: SnapshotProtocol,
  ageYears: number,
  opts: { watchlist: boolean; watchlistSize: number },
): { steps: string[]; setupUsd: number; weeklyMin: number; holdWeeks: number } {
  const band = sizeBand(p.tvl_usd);
  const chain = p.chains.length > 0 ? p.chains[0]! : 'its main chain';
  const book = playbookFor(p.category);
  const ctx: FarmContext = {
    name: p.name,
    chain,
    chainList: p.chains.length > 0 ? p.chains.slice(0, 3).join(', ') : 'its supported chains',
    rest: p.chains.length > 1 ? p.chains.slice(1, 3).join(', ') : 'a second chain it supports',
    size: band.text,
    gas: gasFor(chain),
    ageYears,
    weeklyMin: book.weeklyMin,
  };
  const holdWeeks = ageYears >= 3 ? 6 : ageYears >= 1 ? 8 : 12;
  const ageText = ageYears >= 1 ? `about ${ageYears.toFixed(1)} years` : 'under a year';
  const change = p.change_7d;
  const momentum =
    change !== null && change > 0
      ? `Momentum: ${p.name}'s TVL rose ${change.toFixed(2)}% in the snapshot week, so bring the second tranche forward to week two instead of week four, while the growth is being measured.`
      : change !== null && change < 0
        ? `Momentum: ${p.name}'s TVL fell ${Math.abs(change).toFixed(2)}% in the snapshot week, so stage in smaller: half now, half only after a weekly check shows TVL holding, with a tight review until the trend turns.`
        : `Momentum: no clear 7-day TVL trend is recorded for ${p.name}, so stage in evenly — half now, half in week three — and let duration, not timing, do the work.`;
  const discipline =
    `Hold and exit discipline: the stated horizon is ${holdWeeks} weeks — ${p.name} has run ${ageText} with no token recorded, and older protocols get the shorter horizon. ` +
    (p.chains.length > 1
      ? `In week three, repeat the core action on a second chain (${ctx.rest}) at a quarter of the size. `
      : `Keep the balance above the starting size for the whole horizon; duration is the signal one-off farmers cannot copy. `) +
    `Before claiming anything, check ${p.name}'s official channels for the claim window and read the vesting terms: if rewards vest, note the unlock dates, and never pay a third party to claim, unlock or fast-track them.`;
  const records =
    `Keep records from day one: log every action in a simple sheet — date, action, transaction count, gas paid and the running total cost — and screenshot the position monthly. If ${p.name} ever snapshots balances or opens a claim, that log is the evidence the position was real, early and yours.`;
  const steps = [
    `Setup about ${money(band.mid)}: fund a fresh wallet for ${p.name} on ${chain} with ${band.text} of working capital plus gas money (${ctx.gas} on ${chain}). ${p.chains.length > 1 ? `${p.name} runs on ${p.chains.length} chains; start on ${chain} and expand later. ` : ''}Setup takes about 20 minutes; keep the seed phrase offline and bookmark the official app instead of trusting search links.`,
    ...(opts.watchlist
      ? [
          `Watchlist priority: ${p.name} is one of the ${opts.watchlistSize} protocols on the snapshot's own watchlist, the names the house tracks by name — so run this plan first, review it at the top of the weekly session, and let it set the week's budget before any other position.`,
        ]
      : []),
    book.action(ctx),
    `${book.mechanic(ctx).replace('Budget ', 'Budget about ')} ${momentum}`,
    discipline,
    records,
    book.risk(ctx),
  ].map(fitStep);
  return { steps, setupUsd: band.mid, weeklyMin: book.weeklyMin, holdWeeks };
}

/** Score every eligible launch candidate — watchlist and screened rest alike — and rank them all. */
export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const refs = referenceMultiples(snapshot);
  const watch = new Set(snapshot.watchlist);
  const preToken = snapshot.protocols.filter(isPreToken);
  // Eligibility: watchlist members were vetted by the house's rule when the list was made, so they
  // are always eligible; every other pre-token protocol must pass the same rule (launchCandidate)
  // before it can be scored onto the board.
  let excludedNotLaunch = 0;
  const scored = preToken
    .filter((p) => {
      if (watch.has(p.slug) || launchCandidate(p)) return true;
      excludedNotLaunch++;
      return false;
    })
    .map((p) => {
      const m = multipleFor(p, refs);
      const adj = adjustments(p, snapshot.as_of);
      const implied = Math.max(1, Math.round(p.tvl_usd * m.multiple * adj.growthAdj * adj.ageAdj * adj.chainAdj));
      return { p, multiple: m.multiple, samples: m.samples, fallback: m.fallback, ...adj, implied };
    });
  const byRank = (a: (typeof scored)[number], b: (typeof scored)[number]): number =>
    b.implied - a.implied || b.p.tvl_usd - a.p.tvl_usd || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0);
  // The board is complete: every eligible candidate is ranked, not a top slice of them. The
  // scored set already holds exactly the eligible protocols — every watchlist member plus every
  // other pre-token protocol that passed the launch screen — so ranking is a single sort.
  const ranked = [...scored].sort(byRank);
  const rows: RadarRow[] = ranked.map((s, i) => {
    const farm = farmStepsFor(s.p, s.ageYears, { watchlist: watch.has(s.p.slug), watchlistSize: snapshot.watchlist.length });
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
      multiple: round3(s.multiple),
      growth_adj: round3(s.growthAdj),
      age_adj: round3(s.ageAdj),
      chain_adj: round3(s.chainAdj),
      implied_value_usd: s.implied,
      watchlist: watch.has(s.p.slug),
      farm_steps: farm.steps,
      est_setup_usd: farm.setupUsd,
      est_weekly_min: farm.weeklyMin,
      hold_weeks: farm.holdWeeks,
    };
  });
  // The calibration set, shown in full on the dashboard's Tokenized tab: every protocol that
  // already records a token, with the market-cap-to-TVL ratio the multiples are medians of where
  // the snapshot records a market cap at all. Ordered by TVL, then slug, so the file is stable.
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
  const categories = new Map<string, CategoryMultiple>();
  for (const s of ranked) {
    const label = s.p.category ?? 'Uncategorized';
    if (!categories.has(label)) {
      categories.set(label, { category: label, samples: s.fallback ? 0 : s.samples, multiple: round3(s.multiple), fallback: s.fallback });
    }
  }
  const radar: RadarData = {
    as_of: snapshot.as_of,
    floor_usd: snapshot.floor_usd,
    totals: {
      scanned: snapshot.protocols.length,
      pre_token: preToken.length,
      tokenized: snapshot.protocols.length - preToken.length,
      excluded_not_launch: excludedNotLaunch,
      eligible: scored.length,
      board_size: rows.length,
      watchlist_size: snapshot.watchlist.length,
      watchlist_covered: rows.filter((r) => r.watchlist).length,
      total_implied_usd: rows.reduce((sum, r) => sum + r.implied_value_usd, 0),
    },
    model: {
      global_median: round3(refs.globalMedian),
      global_q1: round3(refs.globalQ1),
      global_q3: round3(refs.globalQ3),
      tokenized_samples: refs.samples,
      formula:
        'Implied value = TVL x category median mcap/TVL (from the snapshot\'s own tokenized protocols; global median where a category has fewer than 3) x growth adjustment clamp(1 + 7d change/100, 0.70, 1.60) x age adjustment 1 + min(age in years, 6) x 0.06 x chain adjustment 1 + min(chains - 1, 4) x 0.03.',
      categories: [...categories.values()].sort((a, b) => b.multiple - a.multiple),
    },
    early_size: rows.filter((r) => !r.watchlist).length,
    live_size: snapshot.protocols.length - preToken.length,
    rows,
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
