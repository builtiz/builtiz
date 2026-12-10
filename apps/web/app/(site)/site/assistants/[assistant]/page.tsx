import type { Metadata } from 'next';
import Image from 'next/image';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { AssistantLogo } from '@/components/site/assistant-logo';
import { CopyText } from '@/components/site/copy-text';
import { serverAddress } from '@/lib/assistants';
import { ASSISTANT_CAN, ASSISTANT_PAGES, DISCONNECT_IN_BUILTIZ } from '@/lib/site-assistant-pages';
import { ASSISTANTS_HREF, assistantHref, shownAssistants, stepWith } from '@/lib/site-assistants';
import { siteOrigin } from '@/lib/site-crawl';
import { readSiteSettings } from '@/lib/site-host';
import { possessive } from '@/lib/possessive';
import { checkedWords } from '@/lib/site-networks';
import { assistantSeo, metadataOf } from '@/lib/site-seo';
import { assistantPageStructuredData, jsonLd } from '@/lib/site-structured-data';
import captureList from '@/lib/site-captures.json';
import { ASSISTANT_PICTURES } from './pictures';

/**
 * An AI assistant's own page (builtiz.com/assistants/{id}, docs/site-guide.md "AI assistant"): how to connect Builtiz
 * to it, in its own words and commands, what it can do there, prompts to try, its limits, how to disconnect, and
 * questions. Drawn only while the assistant is shown (tested on the real assistant within 90 days,
 * lib/site-assistants.ts); any other address under /assistants answers the site's not-found.
 */
export const dynamicParams = false;

/** Builtiz's address for assistants: the hosted copy's, read at build. */
const settings = readSiteSettings(process.env);
const address = serverAddress(settings.appUrl ?? '');
const siteHost = settings.siteHost;

export function generateStaticParams(): { assistant: string }[] {
  // No page without a whole address to paste: a copy built with no app address and no MCP_URL draws none.
  return address.startsWith('http') ? shownAssistants().map((one) => ({ assistant: one.id })) : [];
}

function shown(id: string) {
  return shownAssistants().find((one) => one.id === id) ?? null;
}

export async function generateMetadata({ params }: { params: Promise<{ assistant: string }> }): Promise<Metadata> {
  const assistant = shown((await params).assistant);
  return assistant ? metadataOf(assistantHref(assistant), assistantSeo(assistant.name)) : {};
}


const H2 = 'text-display font-extrabold tracking-[-0.02em] sm:text-heading';
const LEAD = 'text-title leading-7 text-ink-secondary';
/** A step reads in ink: `LEAD` with `text-foreground` added drew grey, as the stylesheet puts the grey later. */
const STEP = 'text-title leading-7 text-foreground';

export default async function AssistantPage({ params }: { params: Promise<{ assistant: string }> }) {
  const assistant = shown((await params).assistant);
  const page = assistant ? ASSISTANT_PAGES[assistant.id] : undefined;
  if (!assistant || !page || !address.startsWith('http')) notFound();
  const steps = [assistant.step, ...assistant.steps].map((step) => stepWith(step, address));
  const picture = ASSISTANT_PICTURES[assistant.id];
  const pictureAlt = captureList.captures.find((one) => one.id === `approvals-${assistant.id}`)?.alt ?? '';

  return (
    <>
      {siteHost ? <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(assistantPageStructuredData(siteOrigin(siteHost), assistant)) }} /> : null}
      {/* A long file path in a step (~/.config/devin/mcp_config.json) breaks rather than widens the page on a phone. */}
      <article className="pt-8 pb-20 [overflow-wrap:break-word] sm:pt-12 lg:pb-28">
        <header className="max-w-[44rem]">
          <p className="text-body font-semibold text-ink-secondary">
            <Link href={ASSISTANTS_HREF} className="inline-flex min-h-11 items-center underline underline-offset-4">
              AI assistants
            </Link>
          </p>
          {/* Its maker's logo above the name, as its row on /assistants shows it (Register 10 Dec, 7). */}
          <div className="mt-3">
            <AssistantLogo id={assistant.id} size="page" />
          </div>
          <h1 className="mt-5 text-hero-phone font-extrabold sm:text-hero">{`Builtiz in ${assistant.name}`}</h1>
          <p className={`mt-5 max-w-[36rem] ${LEAD}`}>{page.lead}</p>
          <p className="mt-3 text-body text-muted-foreground">
            {`Last tested in ${assistant.name} on `}
            <time dateTime={assistant.lastTested!}>{checkedWords(assistant.lastTested!)}</time>
            {`. What ${assistant.name} needs comes from ${possessive(assistant.name)} help page, read on `}
            <time dateTime={assistant.source.readOn}>{checkedWords(assistant.source.readOn)}</time>.
          </p>
        </header>

        {picture ? (
          <figure className="m-0 mt-10 w-full max-w-[42.5rem]">
            <Image src={picture} alt={pictureAlt} width={Math.round(picture.width / 2)} height={Math.round(picture.height / 2)} unoptimized loading="eager" fetchPriority="high" className="h-auto w-full rounded-panel shadow-lift" />
            <figcaption className="mt-3 text-xs text-muted-foreground">{`Approvals in Builtiz, where a draft from ${assistant.name} waits for you. Sample draft.`}</figcaption>
          </figure>
        ) : null}

        <section aria-labelledby="connect" className="mt-12 max-w-[48rem]">
          <h2 id="connect" className={H2}>
            {`Connect in ${steps.length} ${steps.length === 1 ? 'step' : 'steps'}`}
          </h2>
          {/* `role="list"`: the site's CSS takes the list style away, and Safari then drops the list from screen readers. */}
          <ol role="list" className="mt-6 flex flex-col">
            {steps.map((step, index) => (
              <li key={step.words} className="grid grid-cols-[2.5rem_minmax(0,1fr)] gap-x-4 border-t border-input-edge/30 py-6 first:border-t-0 first:pt-0">
                <span aria-hidden="true" className="text-display font-extrabold tabular-nums">
                  {index + 1}
                </span>
                <div className="min-w-0">
                  <p className={STEP}>
                    {/* The big number is hidden from screen readers, so they hear the step's number here, as "Copy step 1" names it. */}
                    <span className="sr-only">{`Step ${index + 1}. `}</span>
                    {step.words}
                  </p>
                  {step.copy ? <CopyText text={step.copy} what={`step ${index + 1}`} /> : null}
                </div>
              </li>
            ))}
          </ol>
        </section>

        <Block id="can" title={`What ${assistant.name} can do`} lines={ASSISTANT_CAN} />
        <Block id="prompts" title="Things to ask" lines={page.prompts} />
        <Block id="limits" title={`What ${assistant.name} needs`} lines={page.limits} />
        <Block id="disconnect" title="How to disconnect" lines={[DISCONNECT_IN_BUILTIZ, page.disconnect]} />

        <section aria-labelledby="questions" className="mt-16 max-w-[48rem] border-t border-input-edge/30 pt-12">
          <h2 id="questions" className={H2}>
            Questions
          </h2>
          <dl className="mt-6 flex flex-col divide-y divide-input-edge/30">
            {page.faq.map((item) => (
              <div key={item.q} className="py-5 first:pt-0">
                <dt className="text-title font-semibold">{item.q}</dt>
                <dd className={`mt-2 ${LEAD}`}>{item.a}</dd>
              </div>
            ))}
          </dl>
        </section>
      </article>
    </>
  );
}

function Block({ id, title, lines }: { id: string; title: string; lines: readonly string[] }) {
  return (
    <section aria-labelledby={id} className="mt-16 max-w-[48rem] border-t border-input-edge/30 pt-12">
      <h2 id={id} className={H2}>
        {title}
      </h2>
      <ul className="mt-6 flex flex-col gap-3">
        {lines.map((line) => (
          <li key={line} className={`relative pl-5 ${LEAD} before:absolute before:top-[0.7rem] before:left-0 before:size-1.5 before:rounded-full before:bg-ink-secondary/60`}>
            {line}
          </li>
        ))}
      </ul>
    </section>
  );
}
