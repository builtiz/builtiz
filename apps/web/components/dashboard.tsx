'use client';

import { searchPosts } from '../lib/posts-store';
import { searchDrafts } from '../lib/drafts-store';
import type { DraftSummary, PostCounts, PostPage, PostSummary } from '@builtiz/contracts';
import { ArrowRight, CalendarDays, CheckCheck, CircleAlert, CircleCheck, PenLine, Plus, RefreshCw } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { countWaiting, listDrafts } from '@/lib/drafts-api';
import { listAssistants } from '@/lib/assistants';
import { currentAccount } from '@/lib/current-account';
import { listPosts, readPostCounts } from '@/lib/posts-api';
import { connectedOf, couldStillAppear, needsYou } from '@/lib/social-accounts';
import { useSession } from '@/lib/session-store';
import { readOnReturn } from '@/lib/read-on-return';
import { needsWatching, POLL_MS } from '@/lib/post-watch';
import { useNow } from '@/lib/use-now';
import { useTimeZone } from '@/lib/time-zone';
import { Button } from '@/components/ui/button';
import { NetworkIcon, placeWords } from './network-mark';
import { loadSocialAccounts, socialAccountsNow, useSocialAccounts } from '@/lib/social-accounts-store';
import { DashboardAccounts } from './dashboard-accounts';
import { groupRows } from '@/lib/post-groups';
import { StateBadge } from './post-state';
import { DashboardWeek } from './dashboard-week';
import { FlightArt } from '@/components/flight-art';
import { refreshCalendar } from '@/lib/calendar-store';
import { Section, SectionBody, SectionHeader } from './section';
import { nextDashboardAction, type DashboardTask } from '@/lib/dashboard-actions';
import { activityDate, latestConfirmation } from '@/lib/activity-date';

interface Snapshot {
  totals: PostCounts;
  approvals: number;
  drafts: number;
  recentDrafts: DraftSummary[];
  waiting: PostSummary[];
  posted: PostSummary[] | null;
  failedPost: PostPage | null;
  upcomingPage: PostPage;
  at: number;
}

type Deliveries = Pick<Snapshot, 'totals' | 'waiting' | 'posted' | 'failedPost' | 'upcomingPage'>;

async function readDeliveries(account: string): Promise<Deliveries> {
  // Read the waiting list before its totals and receipts. If a delivery just settled, those later reads see it too.
  const waiting = await listPosts('scheduled', null, account);
  const [totals, posted] = await Promise.all([readPostCounts(account), listPosts('posted', null, account).catch(() => null)]);
  const failedPost = totals.failed === 1 ? await listPosts('failed', null, account).catch(() => null) : null;
  return { totals, waiting: waiting.posts, posted: posted?.posts ?? null, failedPost, upcomingPage: waiting };
}

async function readDashboard(account: string): Promise<Snapshot> {
  const [drafts, deliveries] = await Promise.all([listDrafts('', null, account), readDeliveries(account)]);
  if (currentAccount() !== account) throw new Error('The account changed while refreshing.');
  const approvals = drafts.approvals ?? await countWaiting();
  return {
    ...deliveries, approvals, drafts: drafts.total, recentDrafts: drafts.drafts.slice(0, 3), at: Date.now(),
  };
}

function isEmptyDashboard(snapshot: Snapshot | null): boolean {
  return snapshot !== null && !snapshot.drafts && !snapshot.approvals && !snapshot.totals.scheduled &&
    !snapshot.totals.posted && !snapshot.totals.failed && !snapshot.waiting.length && snapshot.posted?.length === 0;
}

function DashboardFocus({ task, zone }: { task: DashboardTask; zone: string }) {
  const warning = task.kind === 'delivery' || task.kind === 'attention';
  const stamp = 'at' in task && activityDate(task.at, zone);
  return (
    <div className={`grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-3 px-4 py-4 sm:gap-x-6 sm:px-6 sm:py-5 ${warning ? 'bg-needs-you/50' : 'workspace-paper'}`}>
      <div className="min-w-0">
        <h2 className="workspace-title line-clamp-2 text-xl leading-tight [overflow-wrap:anywhere] sm:text-3xl">{task.title}</h2>
        {'detail' in task ? (
          <div className="mt-1.5 max-w-prose text-body text-ink-secondary [overflow-wrap:anywhere]">
            <p className={warning ? 'line-clamp-2' : undefined}>{task.detail}</p>
            {task.kind === 'delivery' && task.href.startsWith('/drafts/') && <p>Check each account before trying again.</p>}
          </div>
        ) : stamp ? (
          <p className="mt-1.5 text-body text-ink-secondary">{task.kind === 'draft' ? 'Last edited' : 'Scheduled for'} <time dateTime={task.at}>{stamp}</time></p>
        ) : null}
      </div>
      {warning ? (
        <CircleAlert aria-hidden="true" className="mr-2 size-8 text-needs-you-foreground sm:row-span-2 sm:mr-5 sm:size-12" />
      ) : (
        <FlightArt scene={task.kind === 'review' ? 'assistant' : task.kind === 'draft' ? 'draft' : 'calendar'}
          className="w-20 min-[390px]:w-24 sm:row-span-2 sm:w-48 lg:mr-8 lg:w-56" />
      )}
      <Button asChild className="col-span-2 min-h-11 justify-self-start sm:col-span-1">
        <Link href={task.href} onNavigate={() => {
          if (task.kind === 'draft') searchDrafts('');
          else if (task.kind !== 'review') searchPosts('');
        }}>{task.label}<ArrowRight aria-hidden="true" /></Link>
      </Button>
    </div>
  );
}

const rowClass = 'group flex min-w-0 items-center gap-3 rounded-xl p-2.5 hover:bg-muted sm:p-3';

function DashboardBody({ account }: { account: string }) {
  const zone = useTimeZone();
  const social = useSocialAccounts();
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [busy, setBusy] = useState(true);
  const [failed, setFailed] = useState(false);
  const [assistantConnected, setAssistantConnected] = useState(false);
  const [deliveryFailed, setDeliveryFailed] = useState(false);
  const stale = failed || deliveryFailed;
  // Overlapping refreshes and replies after the component unmounts cannot overwrite the current view.
  const request = useRef({ generation: 0, reading: false });
  const load = useCallback(async (mode: 'all' | 'deliveries' = 'all') => {
    if (currentAccount() !== account) return;
    const quiet = mode === 'deliveries';
    if (quiet && request.current.reading) return;
    if (!quiet) {
      const known = socialAccountsNow();
      if (known.owner !== account || known.status !== 'loading') loadSocialAccounts();
      setBusy(true);
    }
    const asked = ++request.current.generation;
    request.current.reading = true;
    const stillHere = () => asked === request.current.generation && currentAccount() === account;
    try {
      if (quiet) {
        const answer = await readDeliveries(account);
        if (!stillHere()) return;
        setSnapshot(before => before ? { ...before, ...answer, at: Date.now() } : before);
      } else {
        const answer = await readDashboard(account);
        if (!stillHere()) return;
        setSnapshot(answer);
        // Only a first-use view needs the extra read. An unavailable assistant list must not block writing
        // or network setup. The request generation also covers account changes and reads on return.
        if (isEmptyDashboard(answer)) {
          void listAssistants().then(list => {
            if (stillHere()) setAssistantConnected(list.kind === 'ok' && list.value.length > 0);
          });
        } else {
          setAssistantConnected(false);
        }
      }
      setDeliveryFailed(false);
      if (!quiet) setFailed(false);
    } catch {
      if (stillHere()) {
        if (quiet) setDeliveryFailed(true);
        else {
          setFailed(true);
          setAssistantConnected(false);
        }
      }
    } finally {
      if (stillHere()) {
        request.current.reading = false;
        if (!quiet) setBusy(false);
      }
    }
  }, [account]);

  useEffect(() => {
    const active = request.current;
    void load();
    const stop = readOnReturn({ window, document }, () => void load());
    return () => {
      ++active.generation;
      active.reading = false;
      stop();
    };
  }, [load]);

  // Match the Calendar's watch window. Refresh only delivery data while a visible post may change by itself,
  // without rereading drafts and network connections or spinning the manual refresh control every time.
  const now = useNow();
  const watching = snapshot !== null && needsWatching(snapshot.waiting, now);
  useEffect(() => {
    if (!watching || busy) return;
    let timer: number | undefined;
    let stopped = false;
    const plan = () => {
      window.clearTimeout(timer);
      if (stopped || document.visibilityState !== 'visible') return;
      timer = window.setTimeout(async () => {
        await load('deliveries');
        plan();
      }, POLL_MS);
    };
    plan();
    document.addEventListener('visibilitychange', plan);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', plan);
    };
  }, [watching, busy, load]);

  const displayDate = (timestamp: string | number) => activityDate(timestamp, zone.shown) ?? '';

  const connected = social.owner === account && social.status === 'ready' ? connectedOf(social.accounts) : [];
  const next = snapshot && !stale ? nextDashboardAction({
    waiting: snapshot.waiting, drafts: snapshot.recentDrafts, approvals: snapshot.approvals,
    failed: snapshot.totals.failed, failedPost: snapshot.failedPost,
  }, now) : null;
  const metrics = [
    { label: 'Drafts', value: snapshot?.drafts, href: '/', Icon: PenLine, tone: 'bg-muted text-foreground' },
    { label: 'Approvals', value: snapshot?.approvals, href: '/approvals', Icon: CheckCheck, tone: 'bg-muted text-foreground' },
    { label: 'Scheduled', value: snapshot?.totals.scheduled, href: '/?view=scheduled', Icon: CalendarDays, tone: 'bg-scheduled text-scheduled-foreground' },
    { label: 'Posted', value: snapshot?.totals.posted, href: '/?view=posted', Icon: CircleCheck, tone: 'bg-posted text-posted-foreground' },
    ...(stale && snapshot?.totals.failed ? [{ label: 'Failed', value: snapshot.totals.failed, href: '/?view=failed', Icon: CircleAlert, tone: 'bg-not-posted text-not-posted-foreground' }] : []),
  ];

  const upcoming = groupRows(snapshot?.waiting ?? []).slice(0, 3);
  // Deliveries confirmed in separate minutes must not share a receipt time.
  const latest = groupRows((snapshot?.posted ?? []).map(row => ({
    ...row, publishAt: row.postedAt ?? row.publishAt,
  }))).slice(0, 3);
  const empty = isEmptyDashboard(snapshot);

  const renderGroup = (group: typeof upcoming[number]) => {
    const post = group.rows[0]!;
    const delivered = post.state === 'posted';
    const when = delivered ? latestConfirmation(group.rows) : post.publishAt;
    const view = delivered ? 'posted' : post.state === 'failed' ? 'failed' : 'scheduled';
    return (
      <li key={group.key}>
        <Link href={`/drafts/${encodeURIComponent(post.draftId)}?view=${view}`} className={rowClass}>
          <span className="min-w-0 flex-1">
            <span className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
              {when && <time dateTime={when} className="text-body font-semibold text-ink-secondary">{delivered ? group.rows.length > 1 ? 'Latest confirmation ' : 'Confirmed ' : 'Scheduled for '}{displayDate(when)}</time>}
              <StateBadge state={post.state} needsYou={needsYou(post)} deliveryUnconfirmed={couldStillAppear(post)} />
            </span>
            <span className="mt-2 block truncate text-lead font-bold">{post.title || post.excerpt || 'Untitled post'}</span>
            <span className="mt-2 flex flex-wrap gap-x-4 gap-y-1.5">
              {group.rows.map(row => <span key={row.id} className="inline-flex min-w-0 items-center gap-1.5 text-xs text-ink-secondary">
                <NetworkIcon network={row.network} className="size-4 shrink-0" />
                <span className="[overflow-wrap:anywhere]">{placeWords(row)}</span>
              </span>)}
            </span>
          </span>
          <ArrowRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground group-hover:text-foreground" />
        </Link>
      </li>
    );
  };

  const accountsPanel = <DashboardAccounts owner={account} social={social} upcoming={snapshot?.upcomingPage ?? null} now={now} />;

  return (
    <div data-dashboard className="mx-auto flex w-full max-w-[76rem] flex-col gap-3 pb-6 pt-1 sm:gap-4 sm:px-3 md:pt-3">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="workspace-title text-3xl text-foreground max-[360px]:text-2xl sm:text-4xl">Dashboard</h1>
        <div className="flex items-center gap-2">
          <Button variant="ghost" type="button" onClick={() => { void load(); refreshCalendar(); }} disabled={busy} aria-label="Refresh" title="Refresh" className="size-11">
            <RefreshCw aria-hidden="true" className={busy ? 'size-4 motion-safe:animate-spin' : 'size-4'} />
          </Button>
          {!empty && <Button asChild variant={next ? 'outline' : 'default'} className="h-11 max-sm:px-3 max-[360px]:px-2"><Link href="/drafts/new"><Plus aria-hidden="true" />New post</Link></Button>}
        </div>
      </header>
      <div role="status" className={stale ? 'flex flex-wrap items-center gap-2 rounded-lg bg-needs-you p-3 text-body' : 'sr-only'}>
        {stale ? (snapshot ? 'Showing the last update. Counts may be out of date.' : "Builtiz couldn’t load your overview.") :
          busy ? 'Checking your posts…' : snapshot ? `Updated ${displayDate(snapshot.at)}` : ''}
        {stale && <Button variant="outline" onClick={() => void load()} disabled={busy}>Try again</Button>}
      </div>
      {empty ? (
        <Section className="overflow-hidden">
          <SectionBody className="workspace-paper grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-0 py-5 sm:gap-x-8 sm:py-7">
            <div className="min-w-0">
              <h2 className="workspace-title text-xl sm:text-3xl">{connected.length ? 'You’re ready to post' : 'Write your first post'}</h2>
              <p className="mt-2 max-w-prose text-body">
                {assistantConnected
                  ? connected.length
                    ? 'Write here or start a draft in your connected AI assistant. Review each version before posting.'
                    : 'Write here or start a draft in your connected AI assistant. Connect social accounts when you’re ready.'
                  : connected.length
                    ? 'Choose where to post, check each version and pick a time.'
                    : 'Your draft saves as you type. Connect accounts and tailor your post when you’re ready.'}
              </p>
            </div>
            <FlightArt scene={connected.length ? 'calendar' : 'draft'} className="col-start-2 row-start-1 w-20 min-[360px]:w-24 sm:row-span-2 sm:w-48 lg:mr-5 lg:w-56" />
            <div className="col-span-2 mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 sm:col-span-1 sm:mt-4">
              <Button asChild className="h-11"><Link href="/drafts/new"><Plus aria-hidden="true" />{connected.length ? 'Write your first post' : 'New post'}</Link></Button>
              <Button asChild variant="ghost" className="h-11 max-sm:px-1">
                {assistantConnected
                  ? <Link href="/approvals">Start a draft in chat <ArrowRight aria-hidden="true" /></Link>
                  : <Link href="/drafts/new?examples=1">See examples <ArrowRight aria-hidden="true" /></Link>}
              </Button>
            </div>
          </SectionBody>
        </Section>
      ) : (
        <Section aria-label="All posts and drafts" className="overflow-hidden">
          {next && <DashboardFocus task={next} zone={zone.shown} />}
          <div className={`flex flex-wrap items-center gap-x-4 px-2 py-2 sm:px-4 ${next ? 'border-t' : ''}`}>
            <p className="px-2 text-xs font-semibold text-ink-secondary max-lg:sr-only">All time</p>
            <div className="grid w-full min-w-0 grid-cols-2 gap-1 min-[540px]:grid-cols-4 lg:w-auto lg:flex-1">
              {metrics.map(({ label, value, href, Icon, tone }) => (
                <Link key={label} href={href} onNavigate={() => {
                  if (label === 'Drafts') searchDrafts('');
                  else if (label !== 'Approvals') searchPosts('');
                }} className="group flex min-h-11 min-w-0 flex-wrap items-center gap-x-1.5 rounded-lg px-2 py-1 hover:bg-muted focus-visible:-outline-offset-2 sm:gap-x-2">
                  <span className={`flex size-7 shrink-0 items-center justify-center rounded-lg ${tone}`}><Icon className="size-4" aria-hidden="true" /></span>
                  <span className="max-w-full text-body font-bold tabular-nums [overflow-wrap:anywhere]">{value?.toLocaleString() ?? '–'}</span>{' '}
                  <span className="text-xs text-ink-secondary group-hover:underline sm:text-body">{label}</span>
                  {value === undefined && <span className="sr-only">, unavailable</span>}
                </Link>
              ))}
            </div>
          </div>
        </Section>
      )}
      {snapshot && !empty && <DashboardWeek zone={zone.shown} compact={!!next} />}
      {!empty && snapshot && (
        <div className="grid items-start gap-4 xl:grid-cols-[1.15fr_1fr]">
          <div className="grid min-w-0 gap-4">
            <Section aria-labelledby="waiting-title">
              <SectionHeader title="Coming up" titleId="waiting-title">
                <Button asChild variant="ghost"><Link href="/calendar">Calendar <ArrowRight aria-hidden="true" /></Link></Button>
              </SectionHeader>
              <SectionBody className="p-2 sm:p-3">
                {upcoming.length ? <ul className="divide-y divide-border [&>li:first-child>a]:bg-scheduled/50 [&>li:first-child>a:hover]:bg-scheduled">{upcoming.map(renderGroup)}</ul> :
                  <p className="p-3 text-body text-ink-secondary">Nothing scheduled. Choose a time when you’re ready to post.</p>}
              </SectionBody>
            </Section>
            {(latest.length > 0 || snapshot.posted === null) && <Section aria-labelledby="recent-title">
              <SectionHeader title="Recently posted" titleId="recent-title"><Button asChild variant="ghost"><Link href="/?view=posted" onNavigate={() => searchPosts('')}>View all <ArrowRight aria-hidden="true" /></Link></Button></SectionHeader>
              <SectionBody className="p-2 sm:p-3">
                {latest.length ? <ul className="divide-y divide-border">{latest.map(renderGroup)}</ul> :
                  <div className="flex flex-wrap items-center justify-between gap-2 p-2 text-body text-ink-secondary"><p>Builtiz couldn’t load your recent deliveries.</p><Button variant="outline" disabled={busy} onClick={() => void load()}>Try again</Button></div>}
              </SectionBody>
            </Section>}
          </div>
          <div className="grid min-w-0 gap-4">
            {!(next?.kind === 'draft' && snapshot.recentDrafts.length === 1) && <Section aria-labelledby="drafts-title">
              <SectionHeader title="Continue writing" titleId="drafts-title"><Button asChild variant="ghost"><Link href="/">Write <ArrowRight aria-hidden="true" /></Link></Button></SectionHeader>
              <SectionBody className="gap-0 p-2 sm:p-3">
                {snapshot?.recentDrafts.length ? (
                  <ul className="divide-y divide-border">
                    {snapshot.recentDrafts.map((draft) => <li key={draft.id}>
                      <Link className={rowClass} href={`/drafts/${encodeURIComponent(draft.id)}`}>
                        <span aria-hidden="true" className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-muted group-hover:bg-card"><PenLine className="size-4 text-ink-secondary" /></span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate font-semibold">{draft.title || draft.excerpt || 'Untitled draft'}</span>
                          {draft.title && draft.excerpt && draft.excerpt !== draft.title && <span className="mt-1 line-clamp-2 text-body text-ink-secondary [overflow-wrap:anywhere]">{draft.excerpt}</span>}
                          {displayDate(draft.updatedAt) && <span className="mt-1 block text-xs text-ink-secondary">Last edited <time dateTime={draft.updatedAt}>{displayDate(draft.updatedAt)}</time></span>}
                        </span>
                        <ArrowRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                      </Link>
                    </li>)}
                  </ul>
                ) : (
                  <div className="flex min-h-40 flex-col items-center justify-center gap-2 py-6 text-center">
                    <PenLine className="size-7 text-muted-foreground" aria-hidden="true" />
                    <p className="font-semibold">{snapshot ? 'Start with an idea' : 'Your recent drafts will show here'}</p>
                    {snapshot && <p className="text-body text-ink-secondary">Write one update and tailor it for each destination.</p>}
                    <Button asChild variant="outline" className="mt-2 h-10"><Link href="/drafts/new">Open the editor</Link></Button>
                  </div>
                )}
                {!!snapshot?.approvals && next?.kind !== 'review' && <Link href="/approvals" className="mt-3 inline-flex min-h-11 items-center gap-2 rounded-lg bg-muted px-3 text-body font-semibold">Review drafts awaiting approval <ArrowRight aria-hidden="true" className="ml-auto size-4" /></Link>}
              </SectionBody>
            </Section>}
            {accountsPanel}
          </div>
        </div>
      )}
      {(!snapshot || empty) && accountsPanel}
      {snapshot && <p className="text-xs text-ink-secondary">Updated {displayDate(snapshot.at)}{!empty && ' · Each draft counts once per status.'}</p>}
    </div>
  );
}

/** Never retain another account's dashboard when the signed-in session changes. */
export function Dashboard() {
  const { me, status } = useSession();
  return status === 'signed_in' && me ? <DashboardBody key={me.accountId} account={me.accountId} /> : null;
}
