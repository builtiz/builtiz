import type { Network } from '@builtiz/connectors/rules';
import type { BillingPeriod } from './site-pricing';
import { findScenario } from './site-plan-scenarios';

export const PLAN_FIT_ID = 'plan-fit';

export interface PlanFitPreference {
  /** The network pair that opened the estimator, independent of its display order. */
  pair: string | null;
  /** The last named example selected, if any. */
  scenario?: string;
  open: boolean;
  updates: string;
  counts: Partial<Record<Network, string>>;
  xLinkOrImagePosts: string;
  allLinked?: boolean;
  showAllNetworks?: boolean;
  /** Keep the last result marked when the visitor returns to the table. */
  estimated?: boolean;
}

export function networkPair(search: string, eligible: readonly Network[]): [Network, Network] | null {
  const params = new URLSearchParams(search);
  const first = eligible.find((network) => network === params.get('first'));
  const second = eligible.find((network) => network === params.get('second'));
  if (!first || !second || first === second) return null;
  return [first, second];
}

export function defaultPlanFit(eligible: readonly Network[], pair: [Network, Network] | null = null): PlanFitPreference {
  const selected: Network[] = pair ?? ['linkedin', 'discord'];
  return {
    pair: pair ? [...pair].sort().join(',') : null,
    open: Boolean(pair),
    updates: '4',
    counts: Object.fromEntries(eligible.map((network) => [network, selected.includes(network) ? '1' : '0'])),
    xLinkOrImagePosts: '0',
  };
}

/** The named examples fill the same editable fields as a network pair. */
export function scenarioPlanFit(eligible: readonly Network[], id: string | null): PlanFitPreference | null {
  const scenario = findScenario(id, eligible);
  if (!scenario) return null;
  return {
    ...defaultPlanFit(eligible, scenario.networkPair),
    scenario: scenario.id,
    updates: String(scenario.updates),
    xLinkOrImagePosts: String(scenario.xLinkOrImagePosts),
  };
}

// Numeric fields can be empty or temporarily outside their plan limits while a visitor is typing.
function numericField(value: unknown, fallback: string): string {
  return typeof value === 'string' && /^[0-9]{0,10}$/.test(value) ? value : fallback;
}

export function cleanPlanFit(candidate: unknown, eligible: readonly Network[]): PlanFitPreference | null {
  if (!candidate || typeof candidate !== 'object') return null;
  const value = candidate as Partial<PlanFitPreference>;
  const counts = value.counts;
  if (!counts || typeof counts !== 'object') return null;
  const pair = typeof value.pair === 'string' ? value.pair.split(',') : [];
  const chosen = pair.length === 2 && pair[0] !== pair[1] && pair.every((network) => eligible.includes(network as Network));
  const selectedPair = defaultPlanFit(eligible, chosen ? pair as [Network, Network] : null);
  const scenario = scenarioPlanFit(eligible, typeof value.scenario === 'string' ? value.scenario : null);
  const defaults = scenario && scenario.pair === selectedPair.pair ? scenario : selectedPair;
  return {
    pair: defaults.pair,
    ...(defaults.scenario && { scenario: defaults.scenario }),
    open: value.open === true,
    updates: numericField(value.updates, defaults.updates),
    counts: Object.fromEntries(eligible.map((network) => [network, numericField(counts[network], defaults.counts[network] ?? '0')])),
    ...(value.allLinked === true && { allLinked: true }),
    ...(value.showAllNetworks === true && { showAllNetworks: true }),
    ...(value.estimated === true && { estimated: true }),
    xLinkOrImagePosts: numericField(value.xLinkOrImagePosts, '0'),
  };
}

export function restorePlanFit(
  candidate: unknown,
  eligible: readonly Network[],
  search: string,
  hash: string,
): PlanFitPreference {
  const saved = cleanPlanFit(candidate, eligible);
  const pair = networkPair(search, eligible);
  const example = scenarioPlanFit(eligible, new URLSearchParams(search).get('scenario'));
  const incoming = example ?? defaultPlanFit(eligible, pair);
  // Returning to the same estimate keeps edits. A different named example starts with its own counts.
  const matches = example ? saved?.scenario === example.scenario && saved?.pair === example.pair
    : !pair || saved?.pair === incoming.pair;
  const restored = saved && matches ? saved : incoming;
  return hash === `#${PLAN_FIT_ID}` ? { ...restored, open: true } : restored;
}

const FIT_KEY = 'builtiz:pricing-estimate:v1';
const BILLING_KEY = 'builtiz:pricing-period:v1';
// The session store may be unavailable in a restricted browser. The current client route can still keep its edits.
let lastFit: PlanFitPreference | null = null;
let lastPeriod: BillingPeriod = 'month';

export function readPlanFit(eligible: readonly Network[], search: string, hash: string): PlanFitPreference {
  let candidate: unknown = lastFit;
  try {
    const raw = window.sessionStorage.getItem(FIT_KEY);
    if (raw !== null) candidate = JSON.parse(raw);
  } catch {
    // Retain the last in-memory estimate if storage cannot be read.
  }
  return restorePlanFit(candidate, eligible, search, hash);
}

export function rememberPlanFit(value: PlanFitPreference, eligible: readonly Network[]) {
  lastFit = cleanPlanFit(value, eligible);
  try {
    window.sessionStorage.setItem(FIT_KEY, JSON.stringify(lastFit));
  } catch {
    // The estimate is still available during this client session.
  }
}

export function readBillingPeriod(): BillingPeriod {
  try {
    const value = window.sessionStorage.getItem(BILLING_KEY);
    if (value === 'month' || value === 'year') return value;
  } catch {
    // The current client session may still have a choice.
  }
  return lastPeriod;
}

export function rememberBillingPeriod(period: BillingPeriod) {
  lastPeriod = period;
  try {
    window.sessionStorage.setItem(BILLING_KEY, period);
  } catch {
    // The current client session may still have a choice.
  }
}
