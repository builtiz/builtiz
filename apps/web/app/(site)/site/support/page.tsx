import { ArrowDown, ArrowUpRight, Bot, CalendarCheck, CreditCard, Mail, MessageSquareText, ShieldCheck, Users } from 'lucide-react';
import { ReferenceHeader } from '@/components/site/reference-header';
import type { Metadata } from 'next';
import { H2_REFERENCE } from '@/components/site/site-pieces';
import { TEXT_LINK } from '@/components/site/text-link';
import { CONTACT_EMAIL } from '@/lib/site-claims';
import { CANCEL_CONSEQUENCES, CANCEL_FALLBACK, CANCEL_PLAN_PATH, CANCEL_ROUTE_LABEL, CANCEL_ROUTE_PREFIX, CANCEL_ROUTE_SUFFIX, CANCEL_TIMING } from '@/lib/site-cancellation';
import { pageMetadata, siteMap } from '@/lib/site-map';
import { readSiteSettings } from '@/lib/site-host';

export const metadata: Metadata = pageMetadata('/support');

const { appUrl } = readSiteSettings(process.env);

export default function SupportPage() {
  const pages = new Set(siteMap().map(page => page.href));
  return (
    <article className="pb-20 lg:pb-28">
      <ReferenceHeader title="Support" art="signup">
        <p className="max-w-md text-title leading-7 text-ink-secondary sm:text-xl">
          What do you need help with? Find the next step or write to us.
        </p>
        <a className="mt-5 inline-flex min-h-12 items-center gap-2 rounded-xl bg-foreground px-5 font-semibold text-card hover:underline" href={`mailto:${CONTACT_EMAIL}`}>
          <Mail className="size-5" aria-hidden="true" /> {CONTACT_EMAIL}
        </a>
      </ReferenceHeader>
      <div className="mx-auto grid w-[90%] max-w-6xl gap-7 pt-7 sm:pt-12 lg:grid-cols-[minmax(16rem,20rem)_minmax(0,42.5rem)] lg:gap-16">
        <nav aria-label="Support topics" className="grid grid-cols-2 content-start gap-2 lg:sticky lg:top-24 lg:grid-cols-1 lg:self-start">
          {[
            { href: '#before-writing', label: 'Posting help', icon: MessageSquareText },
            { href: '#cancel-plan', label: 'Cancel a plan', icon: CreditCard },
            { href: '#data-help', label: 'Privacy and data', icon: ShieldCheck },
            { href: '/tour#demo', label: 'Try a sample', icon: CalendarCheck },
            { href: '/assistants', label: 'AI assistants', icon: Bot },
            { href: '/networks', label: 'Social accounts', icon: Users },
          ].filter(({ href }) => href.startsWith('#') || pages.has(href.split('#')[0] ?? '')).map(({ href, label, icon: Icon }) => {
            const Arrow = href.startsWith('#') ? ArrowDown : ArrowUpRight;
            return (
              <a key={href} href={href} className="flex min-w-0 items-center gap-2 rounded-xl bg-[#f2f5ff] px-3 py-2 text-body font-semibold min-h-12 hover:bg-[#e1e8ff] lg:min-h-14 lg:gap-3 lg:px-4 lg:py-3 lg:text-base">
                <Icon className="size-4 shrink-0 lg:size-5" aria-hidden="true" /> {label}
                <Arrow className="ml-auto hidden size-4 shrink-0 sm:block" aria-hidden="true" />
              </a>
            );
          })}
        </nav>
        <div>
          <section aria-labelledby="contact-support" className="scroll-mt-24 rounded-panel bg-[#fff3ec] p-5 sm:p-8">
            <h2 id="contact-support" className="text-step font-bold">Email Builtiz</h2>
            <p className="mt-3 text-lead leading-6 sm:text-title sm:leading-7">
              Include what you were trying to do, the network or assistant involved, and any reference Builtiz showed.
            </p>
            <p className="mt-3 text-lead leading-6 sm:text-title sm:leading-7">
              Do not send passwords, sign-in codes, secret account access or payment details.
            </p>
          </section>

          <section aria-labelledby="before-writing" className="mt-9 border-t border-input-edge/30 pt-8">
            <h2 id="before-writing" className={H2_REFERENCE}>Waiting for confirmation?</h2>
            <p className="mt-3 text-lead leading-6 sm:text-title sm:leading-7">Check the post or draft in Builtiz for its latest status. If Builtiz has not confirmed posting, check the exact account on the network before trying again.</p>
            <div className="mt-5 grid gap-4 sm:grid-cols-2">
              <div className="rounded-2xl bg-[#e6f5ee] p-5">
                <h3 className="text-lead font-semibold">Found the post?</h3>
                <p className="mt-2">Already posted. Leave it in place. If Builtiz shows another status, tell us the network, date, time and time zone.</p>
              </div>
              <div className="rounded-2xl bg-[#f2f5ff] p-5">
                <h3 className="text-lead font-semibold">Still unsure?</h3>
                <p className="mt-2">Wait for a delayed post to appear. <a href="#contact-support" className={TEXT_LINK}>Ask us to help</a> before trying again to avoid a duplicate.</p>
              </div>
            </div>
            <p className="mt-4 text-body text-ink-secondary">Hide names, email addresses, account handles and private post text before sharing screenshots.</p>
            {pages.has('/tour') ? <a href="/tour#demo" className={`mt-3 inline-flex min-h-11 items-center gap-2 ${TEXT_LINK}`}>Try the example with two accounts <ArrowUpRight className="size-4" aria-hidden="true" /></a> : null}
          </section>

          <section aria-labelledby="cancel-plan" className="mt-9 border-t border-input-edge/30 pt-8">
            <h2 id="cancel-plan" className={H2_REFERENCE}>Cancel a plan</h2>
            <p className="mt-4 text-title leading-7">
              {CANCEL_ROUTE_PREFIX}<a className={TEXT_LINK} href={`${appUrl ?? ''}${CANCEL_PLAN_PATH}`}>{CANCEL_ROUTE_LABEL}</a>{CANCEL_ROUTE_SUFFIX} {CANCEL_FALLBACK}{' '}
              {CANCEL_TIMING} {CANCEL_CONSEQUENCES}
            </p>
          </section>

          <section aria-labelledby="data-help" className="mt-9 border-t border-input-edge/30 pt-8">
            <h2 id="data-help" className={H2_REFERENCE}>Privacy and data requests</h2>
            <p className="mt-4 text-title leading-7">
              The <a className={TEXT_LINK} href="/privacy">privacy policy</a> explains what Builtiz keeps. The <a className={TEXT_LINK} href="/data-deletion">data deletion page</a> explains how to remove your account and data.
            </p>
          </section>
        </div>
      </div>
    </article>
  );
}
