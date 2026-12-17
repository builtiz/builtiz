import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { AssistantIntro } from './assistant-intro';
import { GuideList } from './guide-list';
import { AssistantLogo } from '@/components/site/assistant-logo';
import { ClosedLine } from '@/components/site/closed-line';
import { BlueskyMark, DiscordMark } from '@/components/network-mark';
import { CopyText } from '@/components/site/copy-text';
import { serverAddress } from '@/lib/assistants';
import { DraftExample } from '@/components/site/draft-example';
import { ArrowRight, ChevronDown } from 'lucide-react';
import Link from 'next/link';
import { TextLink } from '@/components/site/text-link';
import { NETWORKS_HREF } from '@/lib/site-networks';
import { liveNetworks, networksSentence, phaseFrom } from '@/lib/site-claims';
import { approvalsHref, ASSISTANT_PAGES, connectCount } from '@/lib/site-assistant-pages';
import { ASSISTANTS_WORDS, assistantHref, shownAssistants } from '@/lib/site-assistants';
import { siteOrigin } from '@/lib/site-crawl';
import { readSiteSettings } from '@/lib/site-host';
import { sampleTopics } from '@/lib/site-draft-examples';
import { pageMetadata } from '@/lib/site-map';
import { assistantsStructuredData, jsonLd } from '@/lib/site-structured-data';
import { Question, Questions } from '@/components/site/questions';
import { H2_REFERENCE, LEAD } from '@/components/site/site-pieces';

export function generateMetadata(): Metadata {
  // No title or description for a page that answers not-found (none drawn today): the site's not-found brings its own.
  return pageMetadata('/assistants');
}

const { siteHost, appUrl } = readSiteSettings(process.env);

export default function AssistantsPage() {
  // Read when the page is drawn: at build, then on the first visit more than a day later (ISR, app/(site)/layout.tsx).
  const shown = shownAssistants().sort((a, b) => a.name.localeCompare(b.name, 'en'));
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
      {siteHost ? <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(assistantsStructuredData(siteOrigin(siteHost), shown)) }} /> : null}
      <article className="pt-4 pb-16 sm:pt-6 lg:pb-24">
        <AssistantIntro>
          <h1 className="text-hero-phone text-balance sm:text-hero">{ASSISTANTS_WORDS.title}</h1>
          <p className={`mt-3 ${LEAD}`}>{ASSISTANTS_WORDS.lead}</p>
          <ClosedLine />
          {shown.length > 8 && showSample ? <a href="#draft-example" className="mt-1 inline-flex min-h-11 items-center font-semibold underline underline-offset-4">See an example</a> : null}
        </AssistantIntro>

        <section aria-labelledby="setup" className="mt-8 sm:mt-10">
          <GuideList guides={shown.map((assistant) => {
            const setup = ASSISTANT_PAGES[assistant.id]?.connect?.guide.setup;
            const steps = connectCount(assistant);
            return {
              id: assistant.id,
              name: assistant.name,
              link: (
                <Link href={assistantHref(assistant)} prefetch={false} className="group flex h-full items-center gap-3 rounded-2xl border border-input-edge/30 bg-card p-4 shadow-card transition-[box-shadow,border-color] hover:border-foreground/60 hover:shadow-lift min-[23rem]:max-sm:flex-wrap min-[23rem]:max-sm:gap-y-3">
                  <AssistantLogo id={assistant.id} size="directory" />
                  <span className="min-w-0 flex-1 [overflow-wrap:anywhere] min-[23rem]:max-sm:order-last min-[23rem]:max-sm:basis-full">
                    <span className="block text-title font-bold group-hover:underline group-hover:underline-offset-4">{assistant.name}</span>
                    <span className="mt-0.5 block text-body text-ink-secondary">{setup ? `${setup} · ` : null}{steps} {steps === 1 ? 'step' : 'steps'}</span>
                  </span>
                  <ArrowRight className="ml-auto size-5 shrink-0 text-ink-secondary motion-safe:transition-transform motion-safe:group-hover:translate-x-1" aria-hidden="true" />
                </Link>
              ),
            };
          })} />
          {URL.canParse(address) && /^https?:\/\//.test(address) ? (
            <details id="other-assistants" className="group mt-2 max-w-[44rem] rounded-2xl open:bg-card open:shadow-card">
              <summary className="flex min-h-12 w-fit cursor-pointer list-none items-center gap-2 rounded-xl text-lead font-semibold group-open:px-5 hover:underline [&::-webkit-details-marker]:hidden">
                Using another AI assistant?
                <ChevronDown aria-hidden="true" className="size-4 group-open:rotate-180" />
              </summary>
              <div className="px-5 pb-5 text-lead leading-6">
                <p className="mb-3">If your assistant supports remote MCP, try adding Builtiz with this address. Compatibility may vary.</p>
                <CopyText kind="address" inCard joined text={address} what="the Builtiz MCP address" />
                <p className="mt-4">To try it without signing in to Builtiz, ask “Use Builtiz to preview the post ‘Hello’.”</p>
                <p className="mt-3">To save drafts or schedule posts, sign in to Builtiz in your browser and choose what your assistant can do.</p>
              </div>
            </details>
          ) : null}
        </section>

        <div className={`mt-6 grid items-center overflow-hidden rounded-3xl border border-input-edge/25 bg-card shadow-card sm:mt-8 ${showSample ? 'lg:grid-cols-[1.2fr_1fr]' : ''}`}>
          {showSample ? (
            <DraftExample
              topics={sampleTopics(networks.map(({ name }) => name))}
              bluesky={bluesky.name}
              discord={discord.name}
              blueskyMark={<BlueskyMark className="size-5" />}
              discordMark={<DiscordMark className="size-5" />}
            />
          ) : null}
          <section aria-labelledby="try" className="min-w-0 p-5 sm:p-8">
            <h2 className={H2_REFERENCE} id="try">Try it without posting</h2>
            <p className="mt-2 text-lead leading-6 text-ink-secondary">{example.intro} {prelaunch ? null : example.signup}</p>
            <ol role="list" className="mt-5 space-y-4">
              {([
                ['Set permissions', <>{example.allow} Your assistant can read posts and drafts in Builtiz and edit drafts.</>],
                ['Send a message', <>{showSample ? example.send : 'Ask your assistant to save a draft in Builtiz.'} {shown.some(({ id }) => id === 'chatgpt') ? 'In ChatGPT, select @Builtiz first.' : null}</>],
                ['Review your draft', <>{showSample ? 'Read both versions in your chat. ' : null}Find the draft in {approvals ? <TextLink href={approvals}>Approvals</TextLink> : 'Approvals'}.</>],
              ] as const).map(([title, detail], index) => (
                <li key={title} className="flex items-start gap-3">
                  <span aria-hidden="true" className="flex size-7 shrink-0 items-center justify-center rounded-full bg-foreground text-body font-bold text-card">{index + 1}</span>
                  <div>
                    <h3 className="text-title leading-7">{title}</h3>
                    <p className="mt-1 text-lead leading-6 text-ink-secondary">{detail}</p>
                  </div>
                </li>
              ))}
            </ol>
            <p className="mt-5 border-t border-input-edge/30 pt-4 text-body leading-5 text-ink-secondary">{example.existing}</p>
          </section>
        </div>
        <section aria-labelledby="questions" className="mt-10 grid gap-4 border-t border-input-edge/50 pt-7 lg:grid-cols-[1fr_2fr] lg:gap-10">
          <h2 id="questions" className={H2_REFERENCE}>Common questions</h2>
          <Questions flush>
            {networks.length > 0 ? (
              <Question q="Which networks does Builtiz support?">
                Builtiz supports {networksSentence(networks.map(({ name }) => name))}. <TextLink href={NETWORKS_HREF}>See network guides</TextLink>.
              </Question>
            ) : null}
            <Question q="Do I need AI to write different versions?">
              No. You can edit each network’s version yourself in Builtiz. If you ask your assistant to write or translate, your usual AI plan limits apply.
            </Question>
            <Question q={asks.q}>{asks.a}</Question>
          </Questions>
        </section>
      </article>
    </>
  );
}
