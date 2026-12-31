'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { PlanName, PlanUsage } from '@builtiz/contracts';
import { RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { currentAccount } from '@/lib/current-account';
import { fetchPlanUsage } from '@/lib/plan-usage';

function UsageRow({ title, used, limit }: { title: string; used: number; limit: number | null }) {
  const remaining = limit === null ? null : Math.max(0, limit - used);
  const full = remaining === 0;
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h4 className="font-semibold">{title}</h4>
        <p className="tabular-nums font-semibold">{used.toLocaleString()} {limit === null ? 'used' : `of ${limit.toLocaleString()}`}</p>
      </div>
      {limit === null ? (
        <p className="text-ink-secondary">Unlimited</p>
      ) : (
        <>
          <div className="h-2 overflow-hidden rounded-full bg-muted" aria-hidden="true">
            <div className={`h-full rounded-full ${full ? 'bg-needs-you-foreground' : 'bg-foreground/70'}`} style={{ width: `${limit === 0 ? 100 : Math.min(100, used / limit * 100)}%` }} />
          </div>
          <p className={`text-sm ${full ? 'font-semibold text-foreground' : 'text-ink-secondary'}`}>{remaining!.toLocaleString()} remaining</p>
        </>
      )}
    </div>
  );
}

/** Usage is a separate read, so a slow or unavailable usage check never blocks payment status. */
export function PlanUsagePanel({ account, plan, zone }: { account: string; plan: PlanName; zone: string }) {
  const [usage, setUsage] = useState<PlanUsage | null>(null);
  const [loading, setLoading] = useState(true);
  const [problem, setProblem] = useState(false);
  const active = useRef<AbortController | null>(null);
  const refresh = useCallback(async () => {
    if (currentAccount() !== account) return;
    active.current?.abort();
    const request = new AbortController();
    active.current = request;
    setLoading(true);
    setProblem(false);
    try {
      const latest = await fetchPlanUsage(account, request.signal);
      if (request.signal.aborted || currentAccount() !== account) return;
      if (!latest || latest.plan !== plan) throw new Error('Usage does not match the plan');
      setUsage(latest);
    } catch {
      if (request.signal.aborted || currentAccount() !== account) return;
      setUsage(null);
      setProblem(true);
    } finally {
      if (!request.signal.aborted && currentAccount() === account) setLoading(false);
    }
  }, [account, plan]);

  useEffect(() => {
    void refresh();
    const returning = () => { if (!document.hidden) void refresh(); };
    const shown = (event: PageTransitionEvent) => { if (event.persisted) returning(); };
    document.addEventListener('visibilitychange', returning);
    window.addEventListener('pageshow', shown);
    return () => {
      active.current?.abort();
      document.removeEventListener('visibilitychange', returning);
      window.removeEventListener('pageshow', shown);
    };
  }, [refresh]);

  const resetsAt = usage?.resetsAt;
  useEffect(() => {
    if (!resetsAt) return;
    const delay = Date.parse(resetsAt) - Date.now();
    const timer = delay > 0 && delay < 2_147_483_647 ? setTimeout(() => void refresh(), delay + 250) : undefined;
    return () => clearTimeout(timer);
  }, [resetsAt, refresh]);

  const dateFormat = new Intl.DateTimeFormat('en-US', { timeZone: zone, month: 'short', day: 'numeric', year: 'numeric' });
  const resetFormat = new Intl.DateTimeFormat('en-US', { timeZone: zone, month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
  return (
    <section aria-labelledby="plan-usage-title" className="flex min-w-0 flex-col gap-3 rounded-xl border border-border p-3.5 sm:p-4">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <h3 className="font-semibold text-lead" id="plan-usage-title">Your monthly usage</h3>
        <Button variant="ghost" size="sm" type="button" className="min-h-11 gap-2 disabled:opacity-100 disabled:text-ink-secondary" disabled={loading} onClick={() => void refresh()}>
          <RefreshCw aria-hidden="true" className={loading ? 'size-4 motion-safe:animate-spin' : 'size-4'} /> Refresh
        </Button>
      </div>
      {loading ? <p className="text-ink-secondary" role="status">Checking your usage…</p> : problem ? (
        <p role="status" className="text-ink-secondary">Builtiz could not load your current usage. Try refreshing.</p>
      ) : usage ? (
        <>
          <p className="text-sm text-ink-secondary">Current month starts <time dateTime={usage.startsAt}>{dateFormat.format(new Date(usage.startsAt))}</time>.</p>
          <UsageRow title="Posts outside X" {...usage.other} />
          {usage.plan !== 'free' ? (
            <>
              {usage.x.limit === 0 ? (
                <p className="rounded-lg bg-muted p-3 text-sm">Posting on X is on hold. {usage.x.used.toLocaleString()} posts count towards this month, including {usage.xLinks.used.toLocaleString()} with links or images.</p>
              ) : (
                <>
                  <UsageRow title="Posts on X" {...usage.x} />
                  <UsageRow title="X posts with links or images" {...usage.xLinks} />
                  <p className="text-sm text-ink-secondary">Posts with links or images also count towards the X total.</p>
                </>
              )}
            </>
          ) : null}
          <div className="border-t pt-3">
            <p className="text-sm">Limit resets <time className="font-semibold" dateTime={usage.resetsAt}>{resetFormat.format(new Date(usage.resetsAt))}</time>.</p>
            <p className="mt-1 text-sm text-ink-secondary">Scheduled posts and posts still awaiting delivery confirmation count in the month they are due. One post to three accounts uses three places.</p>
          </div>
        </>
      ) : null}
    </section>
  );
}
