'use client';

import { useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Calculator, ChevronDown, Plus } from 'lucide-react';
import type { Network } from '@builtiz/connectors/rules';
import { estimatePosts, planFitLimits } from '@/lib/site-plan-fit';
import { findScenario } from '@/lib/site-plan-scenarios';
import type { PlanLimits } from '@/lib/site-prices';
import { FEATURES, X_IMAGE_UNCONFIRMED, CLOSED_WORDS } from '@/lib/site-claims';
import type { PlanColumn } from '@/lib/site-pricing';
import { Input } from '@/components/ui/input';
import { defaultPlanFit, PLAN_FIT_ID, readPlanFit, rememberPlanFit, type PlanFitPreference } from '@/lib/site-plan-preference';
import { buttonVariants } from '@/components/ui/button';
import { EARLY_ACCESS_ID } from '@/lib/early-access';
import { goToLaunchForm } from './launch-button';
import { TEXT_LINK } from './text-link';
import { NetworkIcon } from './network-icon';
import { usePricingChoice } from './pricing-choice';
import { cn } from '@/lib/utils';

const MAX_UPDATES = 9999;
const MAX_ACCOUNTS = 999;

const subscribe = () => () => {};
const ready = () => true;
const pending = () => false;

interface PlanFitProps {
  networks: { network: Network; name: string }[];
  plans: (PlanColumn & { limits: Readonly<PlanLimits> })[];
  prelaunch: boolean;
  paidAvailable: boolean;
  xFirstWeek: string;
  emailList?: boolean;
}

function wholeCount(value: string, minimum: number, maximum: number): number | null {
  const count = /^[0-9]+$/.test(value) ? Number(value) : NaN;
  return Number.isSafeInteger(count) && count >= minimum && count <= maximum ? count : null;
}

/** The estimate is optional and has a direct shortcut next to the plan prices. */
export function PlanFitLink() {
  const interactive = useSyncExternalStore(subscribe, ready, pending);
  return (
    <a hidden={!interactive} href={`#${PLAN_FIT_ID}`} className={interactive ? buttonVariants({ variant: 'outline', className: 'min-h-11 gap-2 bg-foreground px-5 text-card hover:bg-foreground/85 hover:text-card' }) : 'hidden'} onClick={() => {
      const details = document.getElementById(PLAN_FIT_ID);
      if (details instanceof HTMLDetailsElement) details.open = true;
    }}>
      <Calculator aria-hidden="true" className="size-4" />
      Check my plan
    </a>
  );
}

export function PlanFit({ networks, plans, prelaunch, paidAvailable, xFirstWeek, emailList = false }: PlanFitProps) {
  const interactive = useSyncExternalStore(subscribe, ready, pending);
  const id = useId();
  const eligible = networks.map(({ network }) => network);
  const [preference, setPreference] = useState(() => defaultPlanFit(eligible));
  const [editedNetworks, setEditedNetworks] = useState<Network[]>([]);
  const pricing = usePricingChoice();
  const setRecommended = pricing?.setRecommended;
  const period = pricing?.period ?? 'month';
  const current = useRef(preference);
  const details = useRef<HTMLDetailsElement>(null);
  const networkKey = eligible.join(',');

  useEffect(() => {
    const offered = networkKey.split(',') as Network[];
    const restore = () => {
      const next = readPlanFit(offered, window.location.search, window.location.hash);
      if (next.pair !== current.current.pair) setEditedNetworks([]);
      current.current = next;
      setPreference(next);
      rememberPlanFit(next, offered);
    };
    restore();
    // The fragment target starts hidden during hydration. Reveal the restored calculator before scrolling to it.
    const frame = window.location.hash === `#${PLAN_FIT_ID}`
      ? requestAnimationFrame(() => details.current?.scrollIntoView({ block: 'start' }))
      : null;
    window.addEventListener('popstate', restore);
    window.addEventListener('hashchange', restore);
    return () => {
      if (frame !== null) cancelAnimationFrame(frame);
      window.removeEventListener('popstate', restore);
      window.removeEventListener('hashchange', restore);
    };
  }, [networkKey]);

  function change(patch: Partial<PlanFitPreference>) {
    const next = { ...current.current, ...patch };
    current.current = next;
    setPreference(next);
    rememberPlanFit(next, eligible);
  }

  const { open, updates, counts, xLinkOrImagePosts } = preference;
  const scenario = findScenario(preference.scenario ?? null, eligible);

  const updateCount = wholeCount(updates, 1, MAX_UPDATES);
  const networkCounts = networks.map(({ network, name }) => ({
    network, name, accounts: wholeCount(counts[network] ?? '0', 0, network === 'linkedin' ? 1 : MAX_ACCOUNTS),
  }));
  const hasX = networkCounts.some(({ network, accounts }) => network === 'x' && Boolean(accounts));
  const xTotal = (updateCount ?? 0) * (networkCounts.find(({ network }) => network === 'x')?.accounts ?? 0);
  const xIncluded = !hasX ? 0 : preference.allLinked ? xTotal : wholeCount(xLinkOrImagePosts, 0, xTotal);
  const valid = updateCount !== null && networkCounts.every(({ accounts }) => accounts !== null) && xIncluded !== null;
  const estimate = valid
    ? estimatePosts(networkCounts.map((row) => ({ ...row, accounts: row.accounts ?? 0 })), updateCount, xIncluded)
    : null;
  const evaluated = estimate ? plans.map((plan) => ({ plan, unmet: planFitLimits(plan.name, plan.limits, estimate) })) : [];
  const fit = evaluated.find((entry) => entry.unmet.length === 0)?.plan;
  const tighter = fit ? evaluated[evaluated.findIndex(({ plan }) => plan.name === fit.name) - 1] : evaluated.at(-1);
  const availability = fit?.name === 'free'
    ? prelaunch ? CLOSED_WORDS : null
    : paidAvailable ? null : 'Paid plans aren’t available yet.';
  const destinations = estimate?.destinations.some(({ accounts }) => accounts > 0);
  const recommended = (open || preference.estimated) && destinations ? fit?.name ?? null : null;
  useEffect(() => {
    setRecommended?.(recommended);
  }, [recommended, setRecommended]);

  const free = plans.find((plan) => plan.name === 'free')?.limits;
  const accountTotal = estimate?.destinations.reduce((sum, row) => sum + row.accounts, 0) ?? 0;
  const freePostLimit = free?.postsPerMonth ?? null;
  const freeUpdates = !hasX && free && freePostLimit !== null && accountTotal &&
    estimate?.destinations.every((row) => row.accounts <= free.socialAccountsPerNetwork)
      ? Math.floor(freePostLimit / accountTotal) : null;
  const hasUnusedNetworks = networkCounts.some(({ accounts }) => accounts === 0);
  const showAllNetworks = !!preference.showAllNetworks;
  const focusNetwork = useRef<Network | null>(null);
  useLayoutEffect(() => {
    // Focus the revealed field before paint so a later tap on another input wins.
    const network = focusNetwork.current;
    focusNetwork.current = null;
    if (showAllNetworks && network) document.getElementById(`${id}-${network}`)?.focus();
  }, [id, showAllNetworks]);

  return (
    <details
      ref={details}
      id={PLAN_FIT_ID}
      hidden={!interactive}
      open={open}
      onToggle={(event) => {
        if (event.currentTarget.open !== current.current.open) {
          const nextOpen = event.currentTarget.open;
          change({ open: nextOpen, estimated: true });
          // A closed estimator stays closed when a buyer returns from the refund policy.
          if (!nextOpen && window.location.hash === `#${PLAN_FIT_ID}`) {
            history.replaceState(history.state, '', window.location.pathname + window.location.search);
          }
        }
      }}
      className="group/fit scroll-mt-20 mt-6 rounded-2xl border border-input-edge bg-card px-4 sm:px-5"
    >
      <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-4 rounded-md text-lead font-semibold hover:underline [&::-webkit-details-marker]:hidden">
        Check which plan fits your posting
        <ChevronDown aria-hidden="true" className="size-5 shrink-0 group-open/fit:rotate-180" />
      </summary>
      <div className="grid gap-5 border-t border-input-edge/50 pt-4 pb-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:gap-8">
        <div className="min-w-0 self-start rounded-xl border border-scheduled-foreground/20 bg-scheduled p-4 text-body text-ink-secondary sm:p-5">
          {scenario ? (
            <p className="mb-2 text-body font-semibold text-ink-secondary">Starting example · {scenario.name}</p>
          ) : null}
          <div role="status" id={`${id}-verdict`} tabIndex={-1} className="space-y-3 rounded-lg">
            {updateCount === null ? <p>Enter a whole number from 1 to {MAX_UPDATES} for monthly updates.</p>
              : networkCounts.some(({ network, accounts }) => network === 'linkedin' && accounts === null) ? <p>Enter 0 or 1 for your LinkedIn profile.</p>
              : networkCounts.some(({ accounts }) => accounts === null) ? <p>Enter a whole number from 0 to {MAX_ACCOUNTS} for each network.</p>
              : xIncluded === null ? <p>Enter a whole number from 0 to {xTotal} for X posts with links or images.</p>
              : estimate && destinations ? (
                <>
                  <p className="text-step font-semibold text-foreground">
                    {fit ? `${fit.label} fits this estimate` : 'No plan fits this estimate'}
                  </p>
                  {fit ? (
                    <p className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-foreground">
                      <span className="text-statement font-bold tracking-[-0.03em] tabular-nums">{fit[period].price}</span>
                      {fit.name === 'free' ? <span>No card required.</span> : (
                        <span className="font-semibold">{period === 'month' ? 'billed monthly' : 'billed once a year'}<span className="block font-normal text-ink-secondary">US dollars, before tax.</span></span>
                      )}
                    </p>
                  ) : null}
                  <div className="rounded-lg border border-scheduled-foreground/15 bg-card/80 p-3">
                    <p className="font-semibold text-foreground">
                      {updateCount} {updateCount === 1 ? 'update' : 'updates'} × {accountTotal} {accountTotal === 1 ? 'account' : 'accounts'} = {estimate.otherPosts + estimate.xPosts} {estimate.otherPosts + estimate.xPosts === 1 ? 'post' : 'posts'} {hasX ? 'per month.' : 'outside X per month.'}
                    </p>
                    {hasX ? <p className="mt-1">{estimate.otherPosts} {estimate.otherPosts === 1 ? 'post' : 'posts'} outside X per month. {estimate.xPosts} on X, including {estimate.xLinkOrImagePosts} with links or images.</p> : null}
                  </div>
                  {tighter?.unmet.length ? (
                    <div>
                      <p className="font-semibold text-foreground">Above {tighter.plan.label} limits</p>
                      <ul className="mt-1 ml-5 list-disc">{tighter.unmet.map((limit) => <li key={limit}>{limit}</li>)}</ul>
                      {!fit && <p className="mt-2">Try fewer accounts or posts to see what fits.</p>}
                    </div>
                  ) : null}
                  {freeUpdates !== null && freePostLimit !== null && !hasX ? (
                    <div className="space-y-1.5 border-t border-scheduled-foreground/20 pt-3">
                      <div className="flex flex-wrap justify-between gap-x-2 text-foreground">
                        <span className="font-semibold">Free monthly limit</span>
                        <span className="tabular-nums">{estimate.otherPosts} of {freePostLimit} posts</span>
                      </div>
                      <div aria-hidden="true" className="h-2 overflow-hidden rounded-full bg-scheduled-foreground/15">
                        <div className={cn('h-full rounded-full', estimate.otherPosts <= freePostLimit ? 'bg-scheduled-foreground' : 'bg-needs-you-foreground')} style={{ width: `${Math.min(100, (estimate.otherPosts / freePostLimit) * 100)}%` }} />
                      </div>
                      <p>Free covers {freeUpdates} complete updates a month to {accountTotal === 1 ? 'this account' : `these ${accountTotal} accounts`}.</p>
                      <p>At {freeUpdates + 1} updates, you exceed its {freePostLimit}-post limit.</p>
                    </div>
                  ) : null}
                  {hasX && xIncluded === 0 && <p>This assumes every X post is text only. Include links in the count if you share articles.</p>}
                  {hasX ? (
                    <>
                      <p>{xFirstWeek}</p>
                      <p>Each X draft can go to one X account. This estimate assumes different posts for each X account.</p>
                    </>
                  ) : null}
                  <p>The estimate checks plan limits only. Network rules and permissions still apply.</p>
                  {fit && availability ? <p className="font-semibold text-foreground">{availability}</p> : null}
                </>
              ) : <p>Add at least one account to see what fits.</p>}
          </div>
          {fit && destinations ? (
            <div className="mt-3 flex flex-col items-start gap-2 sm:flex-row sm:flex-wrap sm:items-center">
              {emailList ? (
                <a data-main href={`#${EARLY_ACCESS_ID}`} onClick={goToLaunchForm} className={buttonVariants({ className: 'min-h-11 w-full sm:w-auto' })}>
                  Email me at launch
                </a>
              ) : null}
              {pricing && fit.name !== 'free' ? (
                <button type="button" className={cn(TEXT_LINK, 'min-h-11 px-1 text-left font-semibold')} onClick={() => pricing.selectPeriod(period === 'month' ? 'year' : 'month')}>
                  {period === 'month' ? 'Show yearly price' : 'Show monthly price'}
                </button>
              ) : null}
            </div>
          ) : null}
        </div>
        <div className="space-y-4">
          <div>
            <label htmlFor={`${id}-updates`} className="text-lead font-semibold">Updates per month</label>
            <p id={`${id}-updates-hint`} className="mt-1 text-body text-ink-secondary">
              Enter the updates you plan to post on each account monthly.
            </p>
            <Input
              id={`${id}-updates`}
              type="number"
              inputMode="numeric"
              min={1}
              max={MAX_UPDATES}
              aria-describedby={`${id}-updates-hint`}
              aria-invalid={updateCount === null}
              className="mt-2 h-11 w-24"
              value={updates}
              onChange={(event) => change({ updates: event.currentTarget.value })}
            />
          </div>
          <fieldset aria-describedby={`${id}-accounts-hint`}>
            <legend className="text-lead font-semibold">Accounts on each network</legend>
            <p id={`${id}-accounts-hint`} className="mt-1 text-body text-ink-secondary">Enter 0 to skip a network. Include each social account you plan to post to. LinkedIn supports your personal profile only.</p>
            <div id={`${id}-networks`} className="mt-2 grid gap-x-4 gap-y-2 sm:grid-cols-2">
              {networkCounts.map(({ network, name, accounts }) => {
                const visible = showAllNetworks || accounts !== 0 || editedNetworks.includes(network);
                return (
                  <div key={network} hidden={!visible} className={cn('min-w-0 grid-cols-[minmax(0,1fr)_4.5rem] items-center gap-2 rounded-lg border border-input-edge/30 p-2', visible ? 'grid' : 'hidden')}>
                    <label htmlFor={`${id}-${network}`} className="flex min-w-0 items-center gap-2 text-body font-semibold">
                      <NetworkIcon network={network} className="size-5 shrink-0" />
                      <span>
                        {name}
                        {network === 'linkedin' ? <span className="block font-normal text-ink-secondary">Personal profile</span> : null}
                        {network === 'x' ? <span className="block font-normal text-ink-secondary">Paid plans</span> : null}
                      </span>
                    </label>
                    <Input
                      id={`${id}-${network}`}
                      type="number"
                      inputMode="numeric"
                      min={0}
                      max={network === 'linkedin' ? 1 : MAX_ACCOUNTS}
                      aria-invalid={accounts === null}
                      className="h-11"
                      value={counts[network] ?? '0'}
                      onChange={(event) => {
                        const value = event.currentTarget.value;
                        setEditedNetworks((previous) => previous.includes(network) ? previous : [...previous, network]);
                        change({ counts: { ...current.current.counts, [network]: value } });
                      }}
                    />
                  </div>
                );
              })}
            </div>
            {hasUnusedNetworks ? (
              <button
                type="button"
                aria-controls={`${id}-networks`}
                aria-expanded={showAllNetworks}
                className={buttonVariants({ variant: 'outline', className: 'mt-2 min-h-11 gap-2' })}
                onClick={() => {
                  if (showAllNetworks) {
                    setEditedNetworks([]);
                  } else {
                    const first = networkCounts.find(({ network, accounts }) => accounts === 0 && !editedNetworks.includes(network));
                    focusNetwork.current = first?.network ?? null;
                  }
                  change({ showAllNetworks: !showAllNetworks });
                }}
              >
                {showAllNetworks ? <ChevronDown aria-hidden="true" className="size-4 rotate-180" /> : <Plus aria-hidden="true" className="size-4" />}
                {showAllNetworks ? 'Hide unused networks' : 'Add another network'}
              </button>
            ) : null}
          </fieldset>
          {hasX ? (
            <div className="rounded-xl border border-input-edge/30 p-3">
              <label htmlFor={`${id}-x-included`} className="flex items-center gap-2 text-lead font-semibold"><NetworkIcon network="x" className="size-4 shrink-0" /> X posts with links or images</label>
              <p id={`${id}-x-included-hint`} className="mt-1 text-body text-ink-secondary">
                How many of your X posts each month include a link or image? A post with both counts once. {!FEATURES.xImagePostsConfirmed ? X_IMAGE_UNCONFIRMED : null}
              </p>
              <Input
                id={`${id}-x-included`}
                type="number"
                inputMode="numeric"
                min={0}
                max={xTotal}
                aria-describedby={`${id}-x-included-hint`}
                aria-invalid={xIncluded === null}
                className="mt-2 h-11 w-24"
                value={preference.allLinked ? xTotal : xLinkOrImagePosts}
                readOnly={preference.allLinked}
                onChange={(event) => change({ xLinkOrImagePosts: event.currentTarget.value })}
              />
              <label className="mt-1 flex min-h-11 cursor-pointer items-center gap-2 text-body">
                <input type="checkbox" className="size-5 shrink-0" checked={!!preference.allLinked} onChange={(event) => change({ allLinked: event.currentTarget.checked })} />
                All my X posts include a link or image
              </label>
            </div>
          ) : null}
          <button
            type="button"
            className="flex min-h-12 w-full flex-wrap items-center justify-between gap-2 rounded-lg bg-scheduled p-3 text-left text-body font-semibold lg:hidden"
            onClick={() => {
              document.getElementById(`${id}-verdict`)?.focus({ preventScroll: true });
              details.current?.scrollIntoView({ block: 'start' });
            }}
          >
            {fit && destinations ? (
              <span>{fit.label} · {fit[period].price}{fit.name === 'free' ? '' : period === 'month' ? '/month' : '/year'}</span>
            ) : null}
            <span className={TEXT_LINK}>Review estimate ↑</span>
          </button>
        </div>
      </div>
    </details>
  );
}
