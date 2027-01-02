'use client';

import type { PostEngagement, PostSummary } from '@builtiz/contracts';
import { RULES } from '@builtiz/connectors/rules';
import { ChevronDown, Download, ExternalLink, RefreshCw, Search } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { analyticsLink } from '../lib/analytics-link';
import { type ReactNode, useEffect, useMemo, useState } from 'react';
import { countValues, metrics } from '../lib/compare-posts';
import { rangeOf } from '../lib/calendar-dates';
import { deliveryCsv, postLink, reportDates, reportFor, type DeliveryFilters } from '../lib/delivery-report';
import { previousPeriod, type ActivityInterval, type ActivityMeasure, type ActivityRange } from '../lib/publishing-activity';
import { activityDate } from '../lib/activity-date';
import { deliveryDay, loadDeliveries } from '../lib/publishing-analytics';
import { ApiRefusal, readEngagement } from '../lib/posts-api';
import { addDays } from '../lib/schedule-times';
import { theSession } from '../lib/session-store';
import { shownName } from '../lib/shown-name';
import { useTimeZone } from '../lib/time-zone';
import { NetworkIcon, NetworkMarks, placeWords } from './network-mark';
import { ComparePosts } from './compare-posts';
import { FollowUp } from './follow-up';
import { activityRange, PublishingActivity, type PreviousActivity } from './publishing-activity';
import { TopBar } from './top-bar';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { NativeSelect } from './ui/native-select';

const card = 'min-w-0 rounded-2xl bg-card p-4 shadow-card md:p-5';
const hint = 'text-sm text-ink-secondary';
const field = 'flex min-w-0 flex-col gap-1.5 text-sm font-medium';
type Report = NonNullable<ReturnType<typeof reportFor>>;

function exportReport(report: Report, zone: string) {
  const link = document.createElement('a');
  link.download = `builtiz-deliveries-${report.start}-${report.end}.csv`;
  link.href = URL.createObjectURL(new Blob([deliveryCsv(report.deliveries, zone)], { type: 'text/csv;charset=utf-8' }));
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

function DeliveryBreakdown({ report, network, account, changeNetwork, changeAccount }: {
  report: Report; network: string; account: string;
  changeNetwork: (network: string) => void; changeAccount: (account: string) => void;
}) {
  const destinations = new Map<string, { label: string; count: number }>();
  if (network) {
    for (const post of report.deliveries) {
      const social = post.socialAccount;
      const id = social?.id ?? '';
      const previous = destinations.get(id);
      if (previous) previous.count++;
      else destinations.set(id, { label: social ? shownName(social) : 'Account unavailable', count: 1 });
    }
  }
  const byAccount = [...destinations].sort((a, b) => b[1].count - a[1].count);
  return (
    <section className={card}>
      <h2 className="workspace-title text-lg">{network ? 'Deliveries by account' : 'Deliveries by network'}</h2>
      {!network && <p className={hint}>One post can reach several accounts.</p>}
      <div className="mt-2">
        {network ? byAccount.map(([id, { label, count }]) => (
          <button className="flex min-h-10 w-full items-center gap-2 rounded-md py-2 text-left text-sm enabled:hover:bg-muted" key={id}
            disabled={!id} aria-pressed={Boolean(id && account === id)} onClick={() => changeAccount(account === id ? '' : id)}>
            <NetworkIcon network={network as PostSummary['network']} className="size-4 shrink-0" />
            <span className="min-w-0 flex-1 break-words">{label}</span>
            <strong className="w-8 text-right tabular-nums">{count}</strong>
          </button>
        )) : report.networks.map(([entry, count]) => (
          <button className="flex min-h-12 w-full items-center gap-2 rounded-lg px-2 py-2 text-sm hover:bg-muted" key={entry}
            aria-pressed={false} onClick={() => changeNetwork(entry)}>
            <NetworkIcon network={entry} className="size-5 shrink-0" />
            <span className="w-20 text-left">{RULES[entry].name}</span>
            <span className="h-2.5 flex-1 overflow-hidden rounded-full bg-muted">
              <span className="block h-full rounded-full bg-foreground/70" style={{ width: `${100 * count / report.deliveries.length}%` }} />
            </span>
            <strong className="w-8 text-right tabular-nums">{count}</strong>
          </button>
        ))}
      </div>
    </section>
  );
}

function deliveryRefusal(problem: unknown, previous: boolean) {
  if (!(problem instanceof ApiRefusal) || problem.status !== 400) return null;
  if (problem.code === 'delivery_limit_exceeded') return previous
    ? 'The previous period has more than 2,000 deliveries. Choose a shorter period to compare.'
    : 'Choose a shorter period to see up to 2,000 deliveries at a time.';
  if (problem.code === 'delivery_dates_invalid') return previous
    ? 'We couldn’t read the previous dates. Choose a different period to compare.'
    : 'We couldn’t read these dates. Choose up to 90 days ending today or earlier.';
  return null;
}

function ActivityWithComparison({ report, partial, bounds, filters, owner, zone, today, selection, select, measure, interval, setMeasure, setInterval, empty }: {
  empty?: { title: string; detail: string; action: ReactNode };
  report: Report; partial: boolean; bounds: NonNullable<ReturnType<typeof reportDates>>; filters: DeliveryFilters;
  owner: string; zone: string; today: string; selection: ActivityRange | null;
  select: (range: ActivityRange | null) => void;
  measure: ActivityMeasure;
  interval: ActivityInterval;
  setMeasure: (measure: ActivityMeasure) => void;
  setInterval: (interval: ActivityInterval) => void;
}) {
  const [previous, setPrevious] = useState<{ state: 'idle' | 'loading' | 'failed' } | { state: 'refused'; message: string } | { state: 'ready'; rows: PostSummary[] }>({ state: 'idle' });
  const range = previousPeriod(bounds);
  async function load() {
    if (previous.state === 'loading') return;
    const { from, to } = rangeOf([range.start, range.end], zone);
    const active = () => theSession().stillSignedInAs(owner);
    setPrevious({ state: 'loading' });
    try {
      const rows = await loadDeliveries(owner, active, from, to);
      if (active()) setPrevious({ state: 'ready', rows });
    } catch (problem) {
      const message = deliveryRefusal(problem, true);
      if (active()) setPrevious(message ? { state: 'refused', message } : { state: 'failed' });
    }
  }
  const prior = previous.state === 'ready' && reportFor(previous.rows, zone, today, { ...filters, ...range, period: 'custom' });
  let comparison: PreviousActivity;
  if (partial) comparison = { state: 'partial' };
  else if (prior) comparison = { state: 'ready', range, posts: prior.groups.length, deliveries: prior.deliveries.length };
  else if (previous.state === 'refused') comparison = previous;
  else if (previous.state === 'loading') comparison = { state: 'loading' };
  else comparison = { state: previous.state === 'failed' ? 'failed' : 'idle', load };
  return <PublishingActivity range={bounds} rows={report.deliveries} zone={zone} selection={selection} select={select}
    measure={measure} interval={interval} setMeasure={setMeasure} setInterval={setInterval} empty={empty} previous={comparison} totals={{ posts: report.groups.length, deliveries: report.deliveries.length }} includesToday={bounds.end === today} />;
}

const countWords = {
  bluesky: {
    show: 'Show Bluesky stats',
    current: 'All-time counts on Bluesky',
    previous: 'Last known counts on Bluesky',
    unavailable: 'Bluesky counts aren’t available for this post.',
  },
  mastodon: {
    show: 'Show Mastodon stats',
    current: 'Current counts from your Mastodon address',
    previous: 'Last known counts from your Mastodon address',
    unavailable: 'Mastodon counts aren’t available for this post.',
  },
};

function PostCounts({ id, network, owner }: { id: string; network: keyof typeof countWords; owner: string }) {
  const [result, setResult] = useState<PostEngagement | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  async function check() {
    if (loading || !theSession().stillSignedInAs(owner)) return;
    setLoading(true);
    setError('');
    try {
      const answer = await readEngagement(id, owner);
      if (!theSession().stillSignedInAs(owner)) return;
      if (answer.status === 'available' && ('network' in answer ? answer.network : 'bluesky') !== network) {
        throw new ApiRefusal(502, null);
      }
      setResult(answer);
    } catch (problem) {
      if (!theSession().stillSignedInAs(owner)) return;
      setError(problem instanceof ApiRefusal && problem.status === 429
        ? 'Wait a minute before checking again.'
        : 'We couldn’t get the latest counts. Try again later.');
    } finally {
      setLoading(false);
    }
  }
  const words = countWords[network];
  const values = result && countValues(network, result);
  const counts = values && metrics[network].map((label, index) => [label, values[index] ?? null] as const);

  return (
    <div className="mt-3 flex flex-wrap items-center gap-3 border-t border-border pt-3">
      <Button variant="outline" size="sm" disabled={loading} onClick={check}>
        {loading ? 'Checking…' : result ? 'Refresh counts' : words.show}
      </Button>
      <div role="status" className="min-w-0 flex-1 basis-56">
        {counts ? <>
          <p className="text-xs text-ink-secondary">{loading || error ? words.previous : words.current}</p>
          <dl className="mt-1 flex flex-wrap gap-x-5 gap-y-2">
            {counts.map(([label, count]) => <div key={label} className="flex flex-col-reverse">
              <dt className="text-xs text-ink-secondary">{label}</dt>
              <dd className="font-semibold tabular-nums">{count === null ? <><span aria-hidden>—</span><span className="sr-only">Unavailable</span></> : count.toLocaleString('en-US')}</dd>
            </div>)}
          </dl>
        </> : result && !loading && !error ? <p>{words.unavailable}</p> : null}
        {counts && counts[1] && counts[1][1] !== null && counts[1][1] > 0 && !loading && !error ?
          <p className="mt-2 text-xs text-ink-secondary">Check the replies on the network before you prepare a follow-up.</p> : null}
        {error && <p>{error}</p>}
      </div>
    </div>
  );
}

function VisibleFollowUp({ posts, owner }: { posts: PostSummary[]; owner: string }) {
  const ids = posts.map(post => post.id);
  return <FollowUp key={ids.join(',')} draftId={posts[0]!.draftId} deliveryIds={ids} owner={owner} />;
}

function PostGroup({ posts, zone, owner }: { posts: PostSummary[]; zone: string; owner: string }) {
  const first = posts[0]!;
  return (
    <details className="group border-t border-border">
      <summary className="flex min-h-16 cursor-pointer list-none items-center gap-3 rounded-md py-3 hover:bg-muted">
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-sm font-semibold">{first.title || first.excerpt || 'Media post'}</h3>
          <p className={hint}>Latest confirmation <time dateTime={first.postedAt!}>{activityDate(first.postedAt!, zone)}</time> · {posts.length === 1 ? '1 delivery' : `${posts.length} deliveries`}</p>
        </div>
        <NetworkMarks posts={posts} max={3} />
        <ChevronDown aria-hidden className="size-4 shrink-0 group-open:rotate-180" />
      </summary>
      <div className="mb-4 grid gap-2">
        {posts.map((post) => {
          const url = postLink(post.url);
          return (
            <div key={post.id} className="min-w-0 rounded-lg bg-background p-3 text-sm [overflow-wrap:anywhere]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2 font-semibold"><NetworkIcon network={post.network} className="size-4" />{placeWords(post)}</div>
                <span className="text-xs text-ink-secondary">Confirmed <time dateTime={post.postedAt!}>{activityDate(post.postedAt!, zone)}</time></span>
              </div>
              {post.excerpt && <p className="mt-2">{post.excerpt}</p>}
              {url && <a className="mt-2 inline-flex items-center gap-1 font-medium text-link underline" href={url} rel="noopener noreferrer" target="_blank">
                Open on {RULES[post.network].name}<ExternalLink aria-hidden className="size-3.5" />
              </a>}
              {(post.network === 'bluesky' || post.network === 'mastodon') &&
                <PostCounts key={post.network} id={post.id} network={post.network} owner={owner} />}
            </div>
          );
        })}
        <div className="flex justify-start pt-1"><VisibleFollowUp posts={posts} owner={owner} /></div>
      </div>
    </details>
  );
}

const EMPTY: PostSummary[] = [];

type HistoryResult = { request: string } & (
  | { status: 'ready'; rows: PostSummary[] }
  | { status: 'failed' }
  | { status: 'refused'; message: string }
);

type LinkedReport = Exclude<ReturnType<typeof analyticsLink>, string>;

function windowLabel(at: number, timeZone: string) {
  return new Date(at).toLocaleString('en-US', {
    timeZone, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
    ...(at % 60000 ? { second: '2-digit' } : {}),
    ...(at % 1000 ? { fractionalSecondDigits: 3 } : {}),
  });
}

function History({ owner, zone, linked }: { owner: string; zone: string; linked: LinkedReport }) {
  const [today, setToday] = useState(() => deliveryDay(new Date().toISOString(), zone));
  const [data, setData] = useState<HistoryResult | null>(null);
  const defaults: DeliveryFilters = { period: '30', start: addDays(today, -29), end: today, network: '', account: '', search: '' };
  const [{ filters, generation }, setView] = useState({ filters: linked?.filters ?? defaults, generation: 0 });
  const [throughToday, setThroughToday] = useState(linked?.throughToday ?? false);
  const [partial, setPartial] = useState(linked?.partial ?? null);
  const [needsSearch, setNeedsSearch] = useState(linked?.reapplySearch ?? false);
  const [selectedAccount, setSelectedAccount] = useState<{ label: string; network: PostSummary['network'] }>();
  const [limit, setLimit] = useState(10);
  const [selection, setSelection] = useState<ActivityRange | null>(null);
  const [measure, setMeasure] = useState<ActivityMeasure>('deliveries');
  const [chosenInterval, setInterval] = useState<ActivityInterval>();
  const selectRange = (range: ActivityRange | null) => { setSelection(range); setLimit(10); };
  const update = (values: Partial<DeliveryFilters>) => {
    if (values.start !== undefined || values.end !== undefined || values.period) {
      setPartial(null);
      setThroughToday(false);
    }
    if (values.search?.trim()) setNeedsSearch(false);
    setView(({ filters: previous, generation }) => {
      const next = { ...previous, ...values };
      const changedRange = next.period !== previous.period
        || (next.period === 'custom' && (next.start !== previous.start || next.end !== previous.end));
      // Returning to a previous range still needs a new read, even if the first one is pending.
      return { filters: next, generation: changedRange ? generation + 1 : generation };
    });
    selectRange(null);
  };
  const changeNetwork = (network: string) => {
    update({ network, ...(network && currentAccount?.network !== network ? { account: '' } : {}) });
  };
  const bounds = reportDates(today, filters);
  const interval = chosenInterval ?? (bounds && bounds.days > 30 ? 'week' : 'day');
  const { from, to } = bounds ? partial ?? rangeOf([bounds.start, bounds.end], zone) : { from: null, to: null };
  const request = `${from}/${to}/${generation}`;
  useEffect(() => {
    if (from === null || to === null) return;
    let current = true;
    const active = () => current && theSession().stillSignedInAs(owner);
    void loadDeliveries(owner, active, from, to).then((rows) => {
      if (active()) setData({ request, status: 'ready', rows });
    }).catch((problem) => {
      const message = deliveryRefusal(problem, false);
      if (active()) setData(message ? { request, status: 'refused', message } : { request, status: 'failed' });
    });
    return () => { current = false; };
  }, [from, to, request, owner]);
  const result = data?.request === request ? data : null;
  const rows = result?.status === 'ready' ? result.rows : EMPTY;
  const refresh = () => {
    selectRange(null);
    setToday(deliveryDay(new Date().toISOString(), zone));
    setView((previous) => ({ ...previous, generation: previous.generation + 1 }));
  };
  const report = useMemo(() => reportFor(rows, zone, today, filters), [rows, zone, today, filters]);
  const hasPosts = (report?.groups.length ?? 0) > 0;
  const showEmpty = !!bounds && result?.status === 'ready' && !needsSearch && !hasPosts;
  const canExport = result?.status === 'ready' && !needsSearch && !!report?.deliveries.length;
  const resetFilters = () => {
    setNeedsSearch(false);
    setSelectedAccount(undefined);
    update(defaults);
  };
  const filteredEmpty = rows.length > 0 || filters.network || filters.account || filters.search.trim();
  const showResetInToolbar = !showEmpty || (!filteredEmpty && (filters.period !== '30' || !!partial || throughToday));
  const emptyContent = filteredEmpty ? {
    title: 'No posts match your filters',
    detail: 'Reset to the last 30 days across all networks and accounts.',
    action: <Button onClick={resetFilters}>Reset filters</Button>,
  } : {
    title: 'No deliveries in this period',
    detail: 'Try another date range or check Calendar for posts still waiting. Scheduled posts appear here once delivery is confirmed.',
    action: <div className="flex flex-wrap justify-center gap-2"><Button asChild><Link href="/calendar">Open Calendar</Link></Button><Button asChild variant="outline"><Link href="/drafts/new">Write a post</Link></Button></div>,
  };
  const empty = showEmpty ? emptyContent : undefined;
  const networks = [...new Set(rows.map((post) => post.network))].sort();
  const accounts = new Map<string, { label: string; network: PostSummary['network'] }>();
  for (const post of rows) {
    const account = post.socialAccount;
    if (account && (!filters.network || filters.network === post.network)) accounts.set(account.id, { label: `${RULES[post.network].name} · ${shownName(account)}`, network: post.network });
  }
  const currentAccount = accounts.get(filters.account) ?? selectedAccount;
  const changeAccount = (id: string) => {
    setSelectedAccount(accounts.get(id) ?? (id === filters.account ? selectedAccount : undefined));
    update({ account: id });
  };
  const groups = selection ? reportFor(rows, zone, today, { ...filters, ...selection, period: 'custom' })?.groups ?? [] : report?.groups ?? [];
  const chosenNetwork = filters.network || (filters.account && currentAccount?.network) || '';
  const shownNetwork = chosenNetwork || (report?.networks.length === 1 ? report.networks[0]![0] : '');
  return (
    <>
      <TopBar title="Analytics" illustration="analytics">
        <Button variant="ghost" onClick={refresh} disabled={!bounds || !result}><RefreshCw aria-hidden />Refresh</Button>
      </TopBar>
      {result?.status === 'ready' && report && !needsSearch && hasPosts && <dl className="grid grid-cols-2 gap-2.5 md:grid-cols-4" aria-live="polite">
        {Object.entries({ 'Posts': report.groups.length, Deliveries: report.deliveries.length, Networks: report.networks.length, 'Days active': report.activeDays })
          .map(([label, count]) => <div key={label} className="min-w-0 rounded-xl border border-border bg-card px-4 py-3 shadow-card md:px-5 md:py-4"><dt className={hint}>{label}</dt><dd className="mt-1 text-3xl font-bold tracking-tight tabular-nums text-foreground">{count}</dd></div>)}
      </dl>}
      <section className={card} aria-label="Filters">
        <div className="grid grid-cols-1 gap-2.5 min-[360px]:grid-cols-2 xl:grid-cols-4">
          <label className={field}>Period
            <NativeSelect value={filters.period} onChange={(event) => update({ period: event.target.value as DeliveryFilters['period'] })}>
              <option value="7">Last 7 days</option><option value="30">Last 30 days</option><option value="90">Last 90 days</option><option value="custom">Custom dates</option>
            </NativeSelect>
          </label>
          <label className={field}>Network
            <NativeSelect value={filters.network} onChange={(event) => changeNetwork(event.target.value)}>
              <option value="">All networks</option>
              {filters.network && !networks.some((n) => n === filters.network) &&
                <option value={filters.network}>{RULES[filters.network as PostSummary['network']].name}</option>}
              {networks.map((n) => <option key={n} value={n}>{RULES[n].name}</option>)}
            </NativeSelect>
          </label>
          <label className={`${field} min-[360px]:max-sm:col-span-2`}>Account
            <NativeSelect value={filters.account} onChange={(event) => changeAccount(event.target.value)}>
              <option value="">All accounts</option>
              {filters.account && !accounts.has(filters.account) && <option value={filters.account}>{selectedAccount?.label ?? (result?.status === 'ready' ? 'No deliveries for this account' : 'Selected account')}</option>}
              {[...accounts].map(([id, { label }]) => <option key={id} value={id}>{label}</option>)}
            </NativeSelect>
          </label>
          <label className={`${field} min-[360px]:max-sm:col-span-2`}>Search titles and excerpts
            <span className="relative"><Search aria-hidden className="absolute top-3 left-3 size-4 text-muted-foreground" />
              <Input className="pl-9" type="search" placeholder="Search posts" value={filters.search} onChange={(event) => update({ search: event.target.value })} />
            </span>
          </label>
          {filters.period === 'custom' && <>
            <label className={field}>From<Input type="date" max={today} value={filters.start} onChange={(event) => update({ start: event.target.value })} /></label>
            <label className={field}>Through<Input type="date" max={today} value={filters.end} onChange={(event) => update({ end: event.target.value })} /></label>
          </>}
        </div>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
          <span className={`${hint} font-medium`}>{report && `${activityRange(report)} · `}{zone.replaceAll('_', ' ')}</span>
          {showResetInToolbar && <div className="flex flex-wrap gap-1">
            <Button variant="ghost" onClick={resetFilters}>Reset filters</Button>
            {!showEmpty && <Button variant="outline" disabled={!canExport} onClick={() => report && exportReport(report, zone)}><Download aria-hidden />Export CSV</Button>}
          </div>}
        </div>
        {partial && <div className="my-2 flex flex-wrap items-center gap-2 text-sm">
          <span>From {windowLabel(partial.from, zone)} until {windowLabel(partial.to, zone)} (end time excluded).</span>
          <Button variant="outline" size="sm" onClick={() => { setPartial(null); selectRange(null); }}>Show full days</Button>
        </div>}
        {throughToday && <p className={hint}>This report shows the requested dates through today.</p>}
        <p className={hint}>Dates show when Builtiz confirmed delivery. Your post may have appeared earlier.</p>
      </section>
      {!report ? <p role="alert" className={card}>Choose up to 90 days ending today or earlier.</p> :
        !result ? <p className={card} role="status">Loading posts…</p> :
        result.status === 'failed' ? <div role="alert" className={card}>
          <p>We couldn’t load your posts.</p>
          <Button variant="outline" className="mt-3" onClick={refresh}>Try again</Button>
        </div> :
        result.status === 'refused' ? <p role="alert" className={card}>{result.message}</p> :
        needsSearch ? <div className={card}>
          <p role="status">This link keeps your search private. Enter the same words above to see matching posts.</p>
          <Button className="mt-3" variant="outline" onClick={() => setNeedsSearch(false)}>Continue without search</Button>
        </div> :
        <>
          <div className={hasPosts ? 'grid gap-3 lg:grid-cols-[minmax(0,1.6fr)_minmax(18rem,1fr)]' : undefined}>
            {bounds && <ActivityWithComparison key={request} partial={!!partial} report={report} bounds={bounds} filters={filters} owner={owner} zone={zone}
              today={today} selection={selection} select={selectRange} measure={measure} interval={interval}
              setMeasure={setMeasure} setInterval={setInterval} empty={empty} />}
            {hasPosts && <DeliveryBreakdown report={report} network={shownNetwork} account={filters.account} changeNetwork={changeNetwork} changeAccount={changeAccount} />}
          </div>
          {hasPosts && groups[0]?.[0] && <section className={card} aria-label="Plan your next post">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0 flex-1 basis-52">
                <h2 className="workspace-title text-lg">Plan your next post</h2>
                <p className={`${hint} mt-1`}>Continue the conversation with a follow-up to your latest post in this view.</p>
                <p className="mt-2 truncate font-semibold">{groups[0][0].title || groups[0][0].excerpt || 'Media post'}</p>
              </div>
              <VisibleFollowUp posts={groups[0]} owner={owner} />
              <Button variant="ghost" asChild><Link href="/calendar">Open calendar</Link></Button>
            </div>
          </section>}
          {hasPosts && <p className={hint}>
            {groups.some((posts) => posts.some(({ network }) => network === 'bluesky' || network === 'mastodon'))
              ? 'Open a Bluesky or Mastodon post to check public stats. Builtiz saves counts at most once an hour per post.'
              : 'Public stats are available only for Bluesky and Mastodon. You can still see confirmed deliveries here.'}
          </p>}
          <ComparePosts key={JSON.stringify([request, filters])} owner={owner} zone={zone} posts={report.deliveries} network={chosenNetwork} />
          {hasPosts && <section className={card}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="workspace-title text-lg">Posts</h2>
              {selection && <Button variant="ghost" size="sm" onClick={() => selectRange(null)}>Show all dates</Button>}
            </div>
            <p className={`${hint} mb-3`} role="status">
              {selection ? `Showing ${activityRange(selection)}.` : 'Open a post to see what went to each account.'}
            </p>
            {groups.slice(0, limit).map((group) => <PostGroup key={group[0]!.draftId} posts={group} zone={zone} owner={owner} />)}
            {limit < groups.length && <Button variant="outline" onClick={() => setLimit(limit + 10)}>Show more posts</Button>}
          </section>}
        </>}
    </>
  );
}

export function PublishingAnalytics() {
  const { account, saved, shown } = useTimeZone();
  const query = useSearchParams().toString();
  if (!account) return null;
  const linked = analyticsLink(query, new Date(), saved, account);
  if (typeof linked === 'string') return <>
    <TopBar title="Analytics" illustration="analytics" />
    <section className={card}>
      <p role="alert">{linked === 'other-account'
        ? 'This report belongs to another Builtiz account. Sign in to that account and open the link again.'
        : linked === 'future'
          ? 'This report starts on a future date. Open it again when that date arrives.'
          : 'This report link has dates or filters we can’t use.'}</p>
      <Link href="/analytics" className="mt-3 inline-block text-link underline">{linked === 'other-account' ? 'Open my Analytics' : 'Open the last 30 days'}</Link>
    </section>
  </>;
  const zone = linked?.zone ?? shown;
  return <History key={account + ':' + zone + ':' + query} owner={account} zone={zone} linked={linked} />;
}
