'use client';

import Link from 'next/link';
import { useId, useLayoutEffect, useRef, useState } from 'react';
import { ArrowRight, CheckCircle2 } from 'lucide-react';
import type { Network } from '@builtiz/connectors/rules';
import { estimateLink } from '@/lib/site-preview';
import type { SchedulePost } from '@/lib/site-demo-schedule';
import { StateBadge } from '@/components/post-state';
import { Button } from '@/components/ui/button';
import { NetworkIcon } from './network-icon';

/** Only a rehearsal. A visitor checks the destination themselves when confirmation is missing. */
export function SampleResults({ first, second, accountLabels }: {
  first: SchedulePost;
  second: SchedulePost;
  accountLabels?: Partial<Record<Network, string>>;
}) {
  const [checked, setChecked] = useState(false);
  const [confirmed, uncertain] = first.network === 'discord' ? [second, first] : [first, second];
  const headingId = useId();
  const resultId = useId();
  const resultTitle = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => {
    if (!checked) return;
    resultTitle.current?.focus({ preventScroll: true });
    resultTitle.current?.scrollIntoView({ block: 'nearest' });
  }, [checked]);
  const planLink = (
    <Link href={estimateLink(first.network, second.network)} className="inline-flex min-h-11 items-center gap-2 font-semibold text-link underline underline-offset-4">
      Check my plan for {first.name} and {second.name}
      <ArrowRight className="size-4 shrink-0" aria-hidden="true" />
    </Link>
  );
  return (
    <section aria-labelledby={headingId} className="mt-4 rounded-2xl border border-scheduled-foreground/15 bg-scheduled/60 p-4 sm:p-5">
      <h3 id={headingId} className="text-title font-semibold">Sample delivery results</h3>
      <p className="mt-1 text-body text-ink-secondary">Simulation only. Nothing you wrote was sent.</p>
      <ul className="mt-3 grid gap-2 sm:grid-cols-2">
        {[confirmed, uncertain].map((post) => {
          const account = accountLabels?.[post.network] ?? post.audience;
          return (
            <li className="flex flex-wrap items-center gap-2 rounded-xl border border-input-edge/30 bg-card p-3" key={post.network}>
              <NetworkIcon network={post.network} className="size-6 shrink-0" />
              <div className="min-w-0 flex-1">
                <p className="font-semibold">{post.name}</p>
                {account ? <p className="text-body text-ink-secondary [overflow-wrap:anywhere]">{account}</p> : null}
              </div>
              {post === confirmed ? <StateBadge state="posted" /> : <StateBadge state="checking" deliveryUnconfirmed />}
            </li>
          );
        })}
      </ul>
      <p className="mt-3 text-body text-ink-secondary">{uncertain.name} didn’t confirm delivery. Check the account before trying again.</p>
      <div id={resultId} hidden={!checked} className="mt-3 rounded-xl border border-posted-foreground/20 bg-card p-3 sm:p-4" aria-live="polite">
        {checked ? (
          <>
            <p ref={resultTitle} tabIndex={-1} className="flex scroll-mt-3 items-center gap-2 rounded-sm font-semibold text-posted-foreground">
              <CheckCircle2 aria-hidden="true" className="size-5 shrink-0" /> Found in the sample account
            </p>
            <blockquote dir="auto" className="mt-2 text-lead whitespace-pre-wrap [overflow-wrap:anywhere]">{uncertain.text}</blockquote>
            <p className="mt-2 text-body font-semibold">The sample post is already there. No need to send it again.</p>
          </>
        ) : null}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2">
        <Button
          type="button"
          size="hero"
          variant={checked ? 'secondary' : 'default'}
          data-main={checked ? undefined : ''}
          aria-controls={resultId}
          aria-expanded={checked}
          className="min-h-12 h-auto w-full whitespace-normal px-4 py-2 text-center sm:w-auto"
          onClick={() => setChecked((before) => !before)}
        >
          {checked ? 'Hide sample account' : `Check the sample ${uncertain.name} account`}
          {!checked ? <ArrowRight aria-hidden="true" /> : null}
        </Button>
        {checked ? (
          <Button size="hero" asChild data-main="" className="min-h-12 h-auto w-full whitespace-normal px-4 py-2 text-center sm:w-auto">
            <Link href={estimateLink(first.network, second.network)}>
              Check my plan for {first.name} and {second.name}
              <ArrowRight aria-hidden="true" />
            </Link>
          </Button>
        ) : planLink}
      </div>
    </section>
  );
}
