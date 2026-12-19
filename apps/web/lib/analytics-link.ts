import { SOCIAL_NETWORKS } from '@builtiz/contracts';
import { rangeOf } from './calendar-dates';
import { reportDates, type DeliveryFilters } from './delivery-report';
import { deliveryDay } from './publishing-analytics';

const fields = ['workspace', 'from', 'to', 'network', 'account', 'reapplySearch'];
const accountId = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;

function instant(value: string | null) {
  if (!value || value.length !== 24) return null;
  const at = Date.parse(value);
  return Number.isFinite(at) && new Date(at).toISOString() === value ? at : null;
}

/** The assistant sends an exclusive upper bound. Never widen a partial day or drop a broken filter. */
export function analyticsLink(query: string, today: string, zone: string, owner: string) {
  const params = new URLSearchParams(query);
  if (!fields.some((key) => params.has(key))) return null;
  const workspace = params.get('workspace');
  const from = instant(params.get('from'));
  const to = instant(params.get('to'));
  const network = params.get('network');
  const account = params.get('account');
  const search = params.get('reapplySearch');
  if (fields.some((key) => params.getAll(key).length > 1)
    || !workspace || !/^[a-f0-9]{12}$/.test(workspace)
    || from === null || to === null || from >= to
    || (network !== null && !SOCIAL_NETWORKS.some((name) => name === network))
    || (account !== null && !accountId.test(account))
    || (search !== null && search !== '1')) return 'invalid';

  // Never substitute the current account’s totals for another workspace's report.
  if (workspace !== owner.slice(-12)) return 'other-account';
  const start = deliveryDay(new Date(from).toISOString(), zone);
  const end = deliveryDay(new Date(to - 1).toISOString(), zone);
  const filters: DeliveryFilters = { period: 'custom', start, end, network: network ?? '', account: account?.toLowerCase() ?? '', search: '' };
  if (!reportDates(today, filters)) return 'invalid';
  const days = rangeOf([start, end], zone);
  const partial = days.from === from && days.to === to ? null : { from, to };
  return { filters, partial, reapplySearch: search === '1' };
}
