import { SOCIAL_NETWORKS } from '@builtiz/contracts';
import { rangeOf } from './calendar-dates';
import { reportDates, type DeliveryFilters } from './delivery-report';
import { deliveryDay } from './publishing-analytics';

const fields = ['workspace', 'from', 'to', 'network', 'account', 'reapplySearch', 'timeZone'];
const accountId = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;

function instant(value: string | null) {
  if (!value || value.length !== 24) return null;
  const at = Date.parse(value);
  return Number.isFinite(at) && new Date(at).toISOString() === value ? at : null;
}

function validZone(zone: string) {
  if (!zone || zone.length > 100) return false;
  try {
    new Intl.DateTimeFormat('en', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

/** The assistant sends an exclusive upper bound. Never widen a partial day or drop a broken filter. */
export function analyticsLink(query: string, now: Date, savedZone: string | null, owner: string) {
  const params = new URLSearchParams(query);
  if (!fields.some((key) => params.has(key))) return null;
  const workspace = params.get('workspace');
  const from = instant(params.get('from'));
  const to = instant(params.get('to'));
  const network = params.get('network');
  const account = params.get('account');
  const search = params.get('reapplySearch');
  const zone = params.get('timeZone') ?? savedZone ?? 'UTC';
  if (fields.some((key) => params.getAll(key).length > 1)
    || !workspace || !/^[a-f0-9]{12}$/.test(workspace)
    || !validZone(zone)
    || from === null || to === null || from >= to
    || (network !== null && !SOCIAL_NETWORKS.some((name) => name === network))
    || (account !== null && !accountId.test(account))
    || (search !== null && search !== '1')) return 'invalid';

  // Never substitute the current account’s totals for another workspace's report.
  if (workspace !== owner.slice(-12)) return 'other-account';
  const start = deliveryDay(new Date(from).toISOString(), zone);
  const requestedEnd = deliveryDay(new Date(to - 1).toISOString(), zone);
  const filters: DeliveryFilters = { period: 'custom', start, end: requestedEnd, network: network ?? '', account: account?.toLowerCase() ?? '', search: '' };
  if (!reportDates(requestedEnd, filters)) return 'invalid';

  // A request can cover the rest of this week or month. Show confirmed activity
  // through today and leave future days out of the chart and export.
  const today = deliveryDay(now.toISOString(), zone);
  if (start > today) return 'future';
  filters.end = requestedEnd > today ? today : requestedEnd;
  const days = rangeOf([start, filters.end], zone);
  const through = Math.min(to, days.to);
  const partial = days.from === from && days.to === through ? null : { from, to: through };
  return { filters, partial, zone, throughToday: requestedEnd > today, reapplySearch: search === '1' };
}
