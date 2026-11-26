import type { Metadata } from 'next';
import Image from 'next/image';
import type { ReactNode } from 'react';
import { NetworkIcon } from '@/components/network-mark';
import { StateBadge } from '@/components/post-state';
import { Demo } from '@/components/site/demo';
import { EARLY_ACCESS_ID, EarlyAccessForm } from '@/components/site/early-access-form';
import { liveNetworkNames, networksSentence, phaseFrom } from '@/lib/site-claims';
import { demoNetworks } from '@/lib/site-demo';
import calendarWeek from '@/public/site/calendar-week.webp';
import calendarWeekPhone from '@/public/site/calendar-week-phone.webp';

/**
 * The home page of the public site (builtiz.com `/`), structure B, "Type and see" (chosen 26 Nov 2026): the visitor
 * types a post and sees it shaped for each network, then reads how Builtiz schedules and posts, and leaves an email
 * for launch. Every claim comes from lib/site-claims.ts; the demo runs on the composer's own rules (lib/site-demo.ts).
 */
export const metadata: Metadata = {
  title: { absolute: 'Builtiz: write once, shaped for each network' },
  description: 'Write a post once. Builtiz shows how it fits each network and posts it at the time you choose.',
  alternates: { canonical: '/' },
};

const H2 = 'text-display font-extrabold tracking-[-0.02em] sm:text-statement';

export default function SiteHome() {
  const prelaunch = phaseFrom(process.env.SIGNUPS) === 'prelaunch';
  const live = liveNetworkNames();
  const soon = demoNetworks()
    .filter((one) => one.soon)
    .map((one) => one.name);

  return (
    <>
      <section aria-labelledby="hero" className="pt-8 pb-20 sm:pt-12 lg:pt-14 lg:pb-28">
        <Demo
          intro={
            <>
              <h1 id="hero" className="max-w-[12ch] text-landing-phone lg:text-landing">
                Write once, shaped for each network.
              </h1>
              <p className="mt-5 max-w-[34rem] text-title leading-7 text-ink-secondary sm:mt-6">
                Type a post below. See how each network shows it: what fits, where it folds, and what it cuts.
              </p>
            </>
          }
        />
      </section>

      <section id="how-it-works" aria-labelledby="how" className="border-t border-input-edge/30 py-16 sm:py-section">
        <div className="grid grid-cols-[minmax(0,1fr)] gap-10 lg:grid-cols-[minmax(0,26rem)_minmax(0,1fr)] lg:gap-24">
          <div>
            <h2 id="how" className={H2}>
              How it works
            </h2>
            <p className="mt-4 max-w-[30rem] text-title leading-7 text-ink-secondary">
              The demo above uses Builtiz's own rules. The composer in Builtiz counts and shapes your words the same way.
            </p>
          </div>
          <ol className="flex flex-col">
            <Step number={1} title="Write it once.">
              Builtiz counts your words the way each network does. It shows the post as it will look there, before anything posts.
            </Step>
            <Step number={2} title="Give a network its own words.">
              When a post is too long for one network, write a shorter version for that network. The others keep the shared words.
            </Step>
            <Step number={3} title="Choose a time.">
              Builtiz suggests your next open time. Schedule the post, or post it now.
            </Step>
          </ol>
        </div>
      </section>

      <section aria-labelledby="week" className="pb-16 sm:pb-section">
        <h2 id="week" className={H2}>
          See your whole week.
        </h2>
        <p className="mt-4 max-w-[36rem] text-title leading-7 text-ink-secondary">
          Every post sits on a calendar. Drag a post to move it. Builtiz suggests your next open time.
        </p>
        <figure className="m-0 mt-10">
          <div className="overflow-hidden rounded-[20px] shadow-lift ring-1 ring-input-edge/40">
            {/* The whole week from 640px; on a phone, four days at a size that can be read. Only the one shown loads. Both are
                WebP made for this size (scripts/site-demo-seed.sql says how), so they are served as they are. */}
            <Image
              src={calendarWeek}
              alt="The Calendar in Builtiz, showing one week of posts with their times and networks. One post failed, and two drafts wait at the side."
              sizes="(min-width: 1200px) 1152px, 100vw"
              unoptimized
              className="hidden h-auto w-full sm:block"
            />
            <Image
              src={calendarWeekPhone}
              alt="The Calendar in Builtiz, showing four days of one week: posts with their times and network marks."
              sizes="100vw"
              unoptimized
              className="block h-auto w-full sm:hidden"
            />
          </div>
          <figcaption className="mt-3 text-xs text-muted-foreground">The Calendar in Builtiz, with sample posts.</figcaption>
        </figure>
      </section>

      <section aria-labelledby="once" className="py-16 sm:py-section">
        <div className="grid grid-cols-[minmax(0,1fr)] items-center gap-12 lg:grid-cols-[minmax(0,1fr)_minmax(0,32rem)] lg:gap-24">
          <div>
            <h2 id="once" className={H2}>
              It posts once.
            </h2>
            <p className="mt-4 max-w-[32rem] text-title leading-7 text-ink-secondary">
              Builtiz posts each post once, or marks it Failed. If a network does not answer, Builtiz checks with it before it tries again. If a post fails, you see why and try again in 1 click.
            </p>
          </div>
          <PostStates network={demoNetworks()[0]!.network} />
        </div>
      </section>

      <section aria-labelledby="promises" className="py-16 sm:py-section">
        <h2 id="promises" className="sr-only">
          What Builtiz will not do
        </h2>
        <ul className="flex max-w-[46rem] flex-col gap-3 text-[1.625rem] leading-9 font-bold tracking-[-0.015em] sm:text-statement sm:leading-[2.75rem]">
          <li>Builtiz never posts without your yes.</li>
          <li className="text-ink-secondary">It never sends messages for you.</li>
          <li className="text-muted-foreground">{`It never replies as you in other people's conversations.`}</li>
        </ul>
      </section>

      <section aria-labelledby="questions" className="py-16 sm:py-section">
        <div className="grid grid-cols-[minmax(0,1fr)] gap-10 lg:grid-cols-[minmax(0,26rem)_minmax(0,1fr)] lg:gap-24">
          <h2 id="questions" className={H2}>
            Questions
          </h2>
          <dl className="flex flex-col divide-y divide-input-edge/30 border-y border-input-edge/30">
            {prelaunch ? (
              <Question q="Can I use Builtiz now?">Not yet. Leave your email below, and Builtiz emails you once when it opens.</Question>
            ) : null}
            {live.length > 0 ? (
              <Question q="Which networks can I use?">
                {`${networksSentence(live)} today.`}
                {soon.length > 0 ? ` ${networksSentence(soon)} ${soon.length === 1 ? 'is' : 'are'} built and ${soon.length === 1 ? 'opens' : 'open'} soon.` : null}
              </Question>
            ) : null}
            <Question q="Will Builtiz post without asking?">No. Builtiz posts only after you schedule a post or press Post now. You can unschedule a post until it posts.</Question>
            <Question q="Is the demo saved anywhere?">No. The demo runs in your browser. Nothing you type in it is sent to Builtiz.</Question>
          </dl>
        </div>
      </section>

      {prelaunch ? (
        <section id={EARLY_ACCESS_ID} aria-labelledby="launch" className="pt-8 pb-20 sm:pb-28">
          <div className="grid grid-cols-[minmax(0,1fr)] gap-8 rounded-[20px] bg-card px-6 py-10 shadow-lift sm:px-12 sm:py-14 lg:grid-cols-[minmax(0,1fr)_minmax(0,30rem)] lg:items-end lg:gap-20">
            <div>
              <h2 id="launch" className={H2}>
                Get an email when Builtiz opens.
              </h2>
              <p className="mt-4 max-w-[30rem] text-title leading-7 text-ink-secondary">Builtiz is not open to new accounts yet.</p>
            </div>
            <EarlyAccessForm />
          </div>
        </section>
      ) : null}
    </>
  );
}

function Step({ number, title, children }: { number: number; title: string; children: ReactNode }) {
  return (
    <li className="grid grid-cols-[2.5rem_minmax(0,1fr)] gap-x-4 border-t border-input-edge/30 py-7 first:border-t-0 first:pt-0 sm:grid-cols-[3.5rem_minmax(0,1fr)] sm:py-8">
      <span aria-hidden="true" className="text-display font-extrabold text-primary tabular-nums sm:text-statement">
        {number}
      </span>
      <div>
        <h3 className="text-[1.375rem] leading-8 font-bold tracking-[-0.01em]">{title}</h3>
        <p className="mt-2 max-w-[34rem] text-title leading-7 text-ink-secondary">{children}</p>
      </div>
    </li>
  );
}

function Question({ q, children }: { q: string; children: ReactNode }) {
  return (
    <div className="py-6">
      <dt className="text-title font-semibold">{q}</dt>
      <dd className="mt-2 max-w-[38rem] text-title leading-7 text-ink-secondary">{children}</dd>
    </div>
  );
}

/**
 * The states a post can be in, as the app shows them: its own state badges on sample posts. Drawn out of the tab
 * order, with one sentence for screen readers.
 */
function PostStates({ network }: { network: Parameters<typeof NetworkIcon>[0]['network'] }) {
  const rows = [
    { when: 'Tomorrow, 9:05 AM', words: 'Paperkite 2.4 is out. You can now export any board as a PDF', state: 'scheduled' as const },
    { when: 'Today, 4:30 PM', words: 'Dark mode covers every screen in Paperkite, menus too', state: 'checking' as const },
    { when: 'Today, 9:00 AM', words: 'Big boards open twice as fast in the new version', state: 'posted' as const },
  ];
  const failedAt = 'Yesterday, 6:15 PM';
  return (
    <figure className="m-0">
      <figcaption className="sr-only">Sample posts in Builtiz. One is scheduled, one is being checked, one is posted, and one failed.</figcaption>
      <div aria-hidden="true" inert className="overflow-hidden rounded-[20px] bg-card text-body shadow-lift">
        <ul className="divide-y">
          {rows.map((row) => (
            <li key={row.state} className="flex items-center gap-3 px-5 py-4">
              <NetworkIcon network={network} className="size-5 shrink-0" />
              <div className="min-w-0 flex-1">
                <p className="font-semibold">{row.when}</p>
                <p className="truncate text-ink-secondary">{row.words}</p>
              </div>
              <StateBadge state={row.state} />
            </li>
          ))}
          <li className="flex items-start gap-3 bg-not-posted/40 px-5 py-4">
            <NetworkIcon network={network} className="mt-0.5 size-5 shrink-0" />
            <div className="min-w-0 flex-1">
              <p className="font-semibold">{failedAt}</p>
              <p className="text-ink-secondary">The network did not answer, and the post is not there. Nothing was posted.</p>
              <span className="mt-2.5 inline-flex h-8 items-center rounded-lg border border-input-edge/60 bg-card px-3 font-semibold">Try again</span>
            </div>
            <StateBadge state="failed" />
          </li>
        </ul>
      </div>
    </figure>
  );
}
