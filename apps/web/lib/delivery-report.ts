import type { PostSummary } from '@builtiz/contracts';
import { RULES } from '@builtiz/connectors/rules';
import { deliveryDay, groupDeliveries } from './publishing-analytics';
import { isDate } from './calendar-dates';
import { addDays } from './schedule-times';
import { shownName } from './shown-name';

export interface DeliveryFilters {
  period: '7' | '30' | '90' | 'custom';
  start: string;
  end: string;
  network: string;
  account: string;
  search: string;
}

export function reportDates(today: string, filters: DeliveryFilters) {
  const custom = filters.period === 'custom';
  const start = custom ? filters.start : addDays(today, 1 - Number(filters.period));
  const end = custom ? filters.end : today;
  if (!isDate(start) || !isDate(end)) return null;
  const days = Math.round((Date.parse(end) - Date.parse(start)) / 86400000) + 1;
  if (!Number.isFinite(days) || days < 1 || days > 90 || end > today) return null;
  return { start, end, days };
}

export function reportFor(rows: readonly PostSummary[], zone: string, today: string, filters: DeliveryFilters) {
  const bounds = reportDates(today, filters);
  if (!bounds) return null;
  const { start, end, days } = bounds;
  const dates = Array.from({ length: days }, (_, i) => addDays(start, i));
  const counts = new Map(dates.map((date) => [date, 0]));
  const networkCounts = new Map<PostSummary['network'], number>();
  const query = filters.search.trim().toLowerCase();
  const accounts = new Set<string>();
  // Group before matching titles or excerpts so a match in one version still shows its siblings.
  const groups = groupDeliveries(rows).map((group) => group.filter((post) => {
    if (filters.network && post.network !== filters.network) return false;
    if (filters.account && post.socialAccount?.id !== filters.account) return false;
    return counts.has(deliveryDay(post.postedAt!, zone));
  })).filter((group) => group.some((post) => !query || [post.title, post.excerpt].some((text) => text.toLowerCase().includes(query))));
  groups.sort((a, b) => Date.parse(b[0]!.postedAt!) - Date.parse(a[0]!.postedAt!));
  const deliveries = groups.flat();
  for (const post of deliveries) {
    const date = deliveryDay(post.postedAt!, zone);
    counts.set(date, counts.get(date)! + 1);
    networkCounts.set(post.network, (networkCounts.get(post.network) ?? 0) + 1);
    if (post.socialAccount) accounts.add(post.socialAccount.id);
  }
  const networks = [...networkCounts.entries()].sort((a, b) => b[1] - a[1]);
  return { start, end, groups, deliveries, activity: [...counts.entries()], networks, activeDays: [...counts.values()].filter(Boolean).length, accounts: accounts.size };
}

// Spreadsheet apps can interpret even a quoted title or handle as a formula.
function cell(value: string) {
  const literal = /^[\s\p{Cc}]*[=+@-]/u.test(value) ? "'" + value : value;
  return '"' + literal.replaceAll('"', '""') + '"';
}

export function postLink(value: string | null) {
  if (!value || !URL.canParse(value)) return null;
  const url = new URL(value);
  return url.protocol === 'https:' && !url.username && !url.password ? url.href : null;
}

export function deliveryCsv(rows: readonly PostSummary[], zone: string) {
  const lines = rows.map((post) => [
    post.postedAt!, deliveryDay(post.postedAt!, zone), zone, RULES[post.network].name,
    post.socialAccount ? shownName(post.socialAccount) : '', post.title, post.excerpt, postLink(post.url) ?? '',
  ].map(cell).join(','));
  return ['Confirmed at,Local day,Time zone,Network,Account,Title,Excerpt,URL', ...lines].join('\r\n');
}
