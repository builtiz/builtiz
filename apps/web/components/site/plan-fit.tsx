'use client';

import { useId, useState, useSyncExternalStore } from 'react';
import { ChevronDown } from 'lucide-react';
import type { Network } from '@builtiz/connectors/rules';
import { estimatePosts, planFitLimits } from '@/lib/site-plan-fit';
import type { PlanLimits } from '@/lib/site-prices';
import { FEATURES, X_IMAGE_UNCONFIRMED, CLOSED_WORDS } from '@/lib/site-claims';
import type { PlanColumn } from '@/lib/site-pricing';
import { Input } from '@/components/ui/input';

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
}

function wholeCount(value: string, minimum: number, maximum: number): number | null {
  const count = /^[0-9]+$/.test(value) ? Number(value) : NaN;
  return Number.isSafeInteger(count) && count >= minimum && count <= maximum ? count : null;
}

export function PlanFit({ networks, plans, prelaunch, paidAvailable, xFirstWeek }: PlanFitProps) {
  const interactive = useSyncExternalStore(subscribe, ready, pending);
  const id = useId();
  const [updates, setUpdates] = useState('4');
  const [counts, setCounts] = useState<Partial<Record<Network, string>>>(() =>
    Object.fromEntries(networks.map(({ network }) => [network, network === 'linkedin' || network === 'discord' ? '1' : '0'])),
  );
  const [xLinkOrImagePosts, setXLinkOrImagePosts] = useState('0');

  const updateCount = wholeCount(updates, 1, MAX_UPDATES);
  const networkCounts = networks.map(({ network, name }) => ({
    network, name, accounts: wholeCount(counts[network] ?? '0', 0, network === 'linkedin' ? 1 : MAX_ACCOUNTS),
  }));
  const hasX = networkCounts.some(({ network, accounts }) => network === 'x' && Boolean(accounts));
  const xTotal = (updateCount ?? 0) * (networkCounts.find(({ network }) => network === 'x')?.accounts ?? 0);
  const xIncluded = hasX ? wholeCount(xLinkOrImagePosts, 0, xTotal) : 0;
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

  return (
    <details hidden={!interactive} className="group/fit mt-6 rounded-2xl border border-input-edge bg-card px-4 sm:px-5">
      <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-4 rounded-md text-lead font-semibold hover:underline [&::-webkit-details-marker]:hidden">
        Check which plan fits your posting
        <ChevronDown aria-hidden="true" className="size-5 shrink-0 group-open/fit:rotate-180" />
      </summary>
      <div className="grid gap-5 border-t border-input-edge/50 pt-4 pb-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:gap-8">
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
              onChange={(event) => setUpdates(event.currentTarget.value)}
            />
          </div>
          <fieldset aria-describedby={`${id}-accounts-hint`}>
            <legend className="text-lead font-semibold">Accounts on each network</legend>
            <p id={`${id}-accounts-hint`} className="mt-1 text-body text-ink-secondary">Enter 0 to skip a network. LinkedIn supports your personal profile only. This estimate assumes one LinkedIn profile.</p>
            <div className="mt-2 grid gap-x-5 gap-y-2 sm:grid-cols-2">
              {networkCounts.map(({ network, name, accounts }) => (
                <div key={network} className="grid min-w-0 grid-cols-[minmax(0,1fr)_4.5rem] items-center gap-2">
                  <label htmlFor={`${id}-${network}`} className="text-body">
                    {name}
                    {network === 'linkedin' ? <span className="block text-ink-secondary">Personal profile</span> : null}
                    {network === 'x' ? <span className="block text-ink-secondary">Paid plans</span> : null}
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
                      setCounts((current) => ({ ...current, [network]: value }));
                    }}
                  />
                </div>
              ))}
            </div>
          </fieldset>
          {hasX ? (
            <div>
              <label htmlFor={`${id}-x-included`} className="text-lead font-semibold">X posts with links or images</label>
              <p id={`${id}-x-included-hint`} className="mt-1 text-body text-ink-secondary">
                Use the monthly total across all your X accounts. A post with both counts once. {!FEATURES.xImagePostsConfirmed ? X_IMAGE_UNCONFIRMED : null}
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
                value={xLinkOrImagePosts}
                onChange={(event) => setXLinkOrImagePosts(event.currentTarget.value)}
              />
            </div>
          ) : null}
        </div>
        <div role="status" className="min-w-0 self-start space-y-2 rounded-xl bg-accent p-4 text-body text-ink-secondary">
          {updateCount === null ? <p>Enter a whole number from 1 to {MAX_UPDATES} for monthly updates.</p>
            : networkCounts.some(({ network, accounts }) => network === 'linkedin' && accounts === null) ? <p>Enter 0 or 1 for your LinkedIn profile.</p>
            : networkCounts.some(({ accounts }) => accounts === null) ? <p>Enter a whole number from 0 to {MAX_ACCOUNTS} for each network.</p>
            : xIncluded === null ? <p>Enter a whole number from 0 to {xTotal} for X posts with links or images.</p>
            : estimate && destinations ? (
              <>
                <p className="text-lead font-semibold text-foreground">
                  {fit ? `${fit.label} fits this estimate` : 'No plan fits this estimate'}
                </p>
                <p>
                  {estimate.otherPosts} {estimate.otherPosts === 1 ? 'post' : 'posts'} outside X per month.
                  {hasX ? <> {estimate.xPosts} on X, including {estimate.xLinkOrImagePosts} with links or images.</> : null}
                </p>
                {fit ? <p>{fit.name === 'free'
                  ? `${fit.month.price}. No card required.`
                  : `${fit.month.price} billed monthly or ${fit.year.price} billed once a year. Prices in US dollars, before tax.`}</p> : null}
                {tighter?.unmet.length ? (
                  <div>
                    <p>Above {tighter.plan.label} limits</p>
                    <ul className="ml-5 list-disc">{tighter.unmet.map((limit) => <li key={limit}>{limit}</li>)}</ul>
                    <p className="mt-2">Try fewer accounts or posts to see what fits.</p>
                  </div>
                ) : null}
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
      </div>
    </details>
  );
}
