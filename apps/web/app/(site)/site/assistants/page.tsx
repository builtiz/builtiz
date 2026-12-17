import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { AssistantLogo } from '@/components/site/assistant-logo';
import { ClosedLine } from '@/components/site/closed-line';
import { BlueskyMark, DiscordMark } from '@/components/network-mark';
import { CopyText } from '@/components/site/copy-text';
import { serverAddress } from '@/lib/assistants';
import { DraftExample } from '@/components/site/draft-example';
import { ArrowUpRight, MessageSquareText, ShieldCheck, FilePenLine } from 'lucide-react';
import Link from 'next/link';
import { TextLink } from '@/components/site/text-link';
import { liveNetworks, phaseFrom } from '@/lib/site-claims';
import { approvalsHref, connectCount } from '@/lib/site-assistant-pages';
import { ASSISTANTS_WORDS, assistantHref, shownAssistants } from '@/lib/site-assistants';
import { siteOrigin } from '@/lib/site-crawl';
import { readSiteSettings } from '@/lib/site-host';
import { sampleTopics } from '@/lib/site-draft-examples';
import { pageMetadata } from '@/lib/site-map';
import { assistantsStructuredData, jsonLd } from '@/lib/site-structured-data';
import { Question, Questions } from '@/components/site/questions';
import { H2_REFERENCE, LEAD } from '@/components/site/site-pieces';

/**
 * The list of AI assistants (builtiz.com/assistants, docs/site-guide.md "AI assistants", picked 7 Dec 2026): one row
 * per assistant tested within 90 days (lib/site-assistants.ts), each to its own page, saying what the click costs,
 * "Connect Claude in 3 steps", as the home page's rows do (Register 13 Dec, 3); the day it was tested is on its page.
 * While none is shown, it answers the site's not-found, and no link, footer or sitemap names it.
 */
export function generateMetadata(): Metadata {
  // No title or description for a page that answers not-found (none drawn today): the site's not-found brings its own.
  return pageMetadata('/assistants');
}

const { siteHost, appUrl } = readSiteSettings(process.env);

export default function AssistantsPage() {
  // Read when the page is drawn: at build, then on the first visit more than a day later (ISR, app/(site)/layout.tsx).
  const shown = shownAssistants();
  if (shown.length === 0) notFound();
  const prelaunch = phaseFrom(process.env.SIGNUPS) === 'prelaunch';
  const approvals = approvalsHref({ prelaunch, appUrl });
  const address = serverAddress(appUrl ?? '');
  const { example, asks } = ASSISTANTS_WORDS;
  const networks = liveNetworks();
  const bluesky = networks.find(({ network }) => network === 'bluesky');
  const discord = networks.find(({ network }) => network === 'discord');
  const showSample = bluesky && discord;

  return (
    <>
      {siteHost ? <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(assistantsStructuredData(siteOrigin(siteHost))) }} /> : null}
      <article className="pt-7 pb-16 sm:pt-10 lg:pt-14 lg:pb-24">
        <div className="grid items-start gap-7 lg:grid-cols-[0.83fr_1.17fr] lg:gap-x-14 lg:gap-y-8">
          <header className="min-w-0 max-w-[32rem] lg:self-end">
            <h1 className="text-hero-phone text-balance sm:text-hero">{ASSISTANTS_WORDS.title}</h1>
            <p className={`mt-4 ${LEAD}`}>{ASSISTANTS_WORDS.lead}</p>
            <ClosedLine />
            <a href="#setup" className="mt-2 inline-flex min-h-11 items-center gap-1 font-semibold underline underline-offset-4 lg:hidden">Choose your assistant</a>
          </header>

          {showSample ? (
            <DraftExample
              topics={sampleTopics(networks.map(({ name }) => name))}
              bluesky={bluesky.name}
              discord={discord.name}
              blueskyMark={<BlueskyMark className="size-5" />}
              discordMark={<DiscordMark className="size-5" />}
            />
          ) : null}

          <section aria-labelledby="setup" className="min-w-0 lg:col-start-1">
            <h2 id="setup" className={H2_REFERENCE}>Choose your assistant</h2>
            <ul className="mt-3 divide-y divide-input-edge/30 border-y border-input-edge/30">
              {shown.map((assistant) => (
                <li key={assistant.id}>
                  <Link href={assistantHref(assistant)} className="group flex min-h-16 items-center gap-3 rounded-lg py-2">
                    <AssistantLogo id={assistant.id} />
                    <span className="flex-1 text-title font-bold underline-offset-4 group-hover:underline">{assistant.name}</span>
                    <span className="text-body text-ink-secondary">{connectCount(assistant)} steps</span>
                    <ArrowUpRight className="size-5 text-ink-secondary" aria-hidden="true" />
                  </Link>
                </li>
              ))}
            </ul>
            {URL.canParse(address) && /^https?:\/\//.test(address) ? (
              <details id="other-assistants" className="group mt-2 rounded-2xl open:bg-card open:shadow-card">
                <summary className="cursor-pointer rounded-xl py-3 text-lead font-semibold underline underline-offset-4 group-open:px-4 hover:decoration-2">
                  Using another AI assistant?
                </summary>
                <div className="px-4 pb-4 text-lead leading-6">
                  <p className="text-ink-secondary">We haven’t tested other assistants. Look for remote MCP in your assistant’s settings.</p>
                  <p className="mt-3 mb-2">Add a connection named Builtiz and paste this address.</p>
                  <CopyText kind="address" inCard text={address} what="the Builtiz MCP address" />
                  <p className="mt-4"><strong>Try without signing in to Builtiz</strong><br />“Use Builtiz to preview the post ‘Hello’.”</p>
                  <p className="mt-3"><strong>To save drafts</strong><br />Sign in to Builtiz in your browser. Choose “Drafts only” before you press Allow.</p>
                </div>
              </details>
            ) : null}
          </section>
        </div>
        <section className="mt-10 border-t border-input-edge/30 pt-8 sm:mt-14 sm:pt-10" aria-labelledby="try">
          <h2 className={H2_REFERENCE} id="try">Try it without posting</h2>
          <p className="mt-2 text-lead text-ink-secondary">{example.intro} {prelaunch ? null : example.signup}</p>
          <ol className="mt-6 grid gap-6 md:grid-cols-3 md:gap-10">
            <li>
              <h3 className="flex items-center gap-2 text-title"><ShieldCheck className="size-5" aria-hidden="true" />Set permissions</h3>
              <p className="mt-2 text-lead leading-6 text-ink-secondary">{example.allow} Your assistant can read posts and drafts in Builtiz and edit drafts.</p>
            </li>
            <li>
              <h3 className="flex items-center gap-2 text-title"><MessageSquareText className="size-5" aria-hidden="true" />Send a message</h3>
              <p className="mt-2 text-lead leading-6 text-ink-secondary">{showSample ? example.send : 'Ask your assistant to save a draft in Builtiz.'} {shown.some(({ id }) => id === 'chatgpt') ? 'In ChatGPT, select @Builtiz first.' : null}</p>
            </li>
            <li>
              <h3 className="flex items-center gap-2 text-title"><FilePenLine className="size-5" aria-hidden="true" />Review your draft</h3>
              <p className="mt-2 text-lead leading-6 text-ink-secondary">{showSample ? 'Read both versions in your chat. ' : null}Find the draft in {approvals ? <TextLink href={approvals}>Approvals</TextLink> : 'Approvals'}.</p>
            </li>
          </ol>
          <p className="mt-7 border-t border-input-edge/30 pt-5 text-lead text-ink-secondary">{example.existing}</p>
        </section>
        <Questions columns={2} className="mt-6">
          <Question q="Do I need AI to write different versions?">
            No. You can edit each network’s version yourself in Builtiz. If you ask your assistant to write or translate, your usual AI plan limits apply.
          </Question>
          <Question q={asks.q}>{asks.a}</Question>
        </Questions>
      </article>
    </>
  );
}
