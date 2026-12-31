import { NetworkSample, networkSampleDetails } from './network-sample';
import { DraftPair } from '@/components/site/draft-pair';
import { TrySample } from './try-sample';
import { companion, guidePair, guideStory } from '@/lib/guide-pairs';
import { CopyText } from '@/components/site/copy-text';
import { PublishingJourneyContent } from '@/components/site/story-sections-interactive';
import depth from './guide-depth.module.css';
import band from '@/components/site/public-band.module.css';
import { GuideDraftExampleLink, GuideSwitch } from '@/components/site/home-example';
import type { Metadata } from 'next';
import { ArrowRight, ChevronDown } from 'lucide-react';
import Image from 'next/image';
import { countText } from '@builtiz/connectors/rules';
import { GuideImage } from '@/components/site/guide-image';
import { HelpRow } from '@/components/site/guide-help';
import { TextLink } from '@/components/site/text-link';
import css from '../network-story.module.css';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { NetworkIcon } from '@/components/site/network-icon';
import { serverAddress } from '@/lib/assistants';
import { assistantRows } from '@/lib/site-assistant-pages';
import { firstDraftNetworks } from '../../assistants/first-draft-preview';
import { ClosedLine } from '@/components/site/closed-line';
import { Bullets } from '@/components/site/site-pieces';
import { phaseFrom, reviewLabel } from '@/lib/site-claims';
import { siteOrigin } from '@/lib/site-crawl';
import { readSiteSettings } from '@/lib/site-host';
import { networkPage, networkPages } from '@/lib/site-networks';
import { pricingNotice, pricingStatus } from '@/lib/site-pricing';
import { pageMetadata, siteMap } from '@/lib/site-map';
import { jsonLd, networkPageStructuredData } from '@/lib/site-structured-data';
import { NETWORK_PICTURES } from './pictures';

export const dynamicParams = false;

export function generateStaticParams(): { network: string }[] {
  return networkPages().map((page) => ({ network: page.slug }));
}

export async function generateMetadata({ params }: { params: Promise<{ network: string }> }): Promise<Metadata> {
  const page = networkPage((await params).network);
  return page ? pageMetadata(page.href) : {};
}

const { siteHost, appUrl } = readSiteSettings(process.env);

export default async function NetworkPage({ params }: { params: Promise<{ network: string }> }) {
  const page = networkPage((await params).network);
  if (!page) notFound();
  const demo = networkSampleDetails(page.slug);
  const other = companion(page);
  const pair = guidePair(page, other);
  const story = guideStory(page.slug);
  const facts = [
    ['groups', 'Destination', page.destination],
    ['draft', 'Example format', page.example.format.replace(/^Sample /, '')],
    ['approval', 'Writing limit', page.counts],
  ] as const;
  const picture = NETWORK_PICTURES[page.capture];
  if (!picture) throw new Error(`No picture for the capture "${page.capture}": import it in pictures.ts.`);
  const accounts = !page.inReview && appUrl && phaseFrom(process.env.SIGNUPS) !== 'prelaunch' ? `${appUrl}/social-accounts` : null;
  // The public checkout flag tells us whether someone can buy a plan, not who already has X access.
  const xNotice = page.slug === 'x' && pricingStatus() === 'before'
    ? pricingNotice({ prelaunch: false, emailList: false }).strong
    : null;
  const draftNetworks = firstDraftNetworks();
  const hasDraftExample = page.slug === draftNetworks?.bluesky.slug || page.slug === draftNetworks?.discord.slug;
  const assistantGuides = assistantRows(serverAddress(appUrl ?? ''));
  const [firstGuide, ...otherGuides] = hasDraftExample ? assistantGuides : [];
  const networkGuides = networkPages().map(({ slug, name, href, inReview }) => ({
    id: slug, name, href, availability: inReview ? reviewLabel(slug) : undefined,
  }));
  const exampleCount = page.slug === 'bluesky' ? countText('bluesky', page.example.text) : null;
  const setup = (
    <div className={css.setupLayout}>
      <ol role="list" className={css.stepList}>
        {page.steps.map((step, index) => (
          <li key={step.title} className={css.step}>
            <span aria-hidden="true" className={css.stepNumber}>{index + 1}</span>
            <h2><span className="sr-only">{`Step ${index + 1}. `}</span>{step.title}</h2>
            <p>{step.body}</p>
          </li>
        ))}
      </ol>
      <figure className={css.capture}>
        <p>Setup in Builtiz</p>
        <GuideImage image={picture} capture={page.capture} label={`Enlarge the ${page.name} setup screenshot`} />
        {page.captureNote ? <figcaption>{page.captureNote}</figcaption> : null}
      </figure>
    </div>
  );

  return (
    <>
      {siteHost ? <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(networkPageStructuredData(siteOrigin(siteHost), page)) }} /> : null}
      <article className={css.story} data-guide-network={page.slug}>
        <header className={`${band.band} ${css.hero}`}>
          <div>
            <div className={css.guideIdentity}>
              <span className={css.identityMark}><NetworkIcon network={page.slug} className="size-8 shrink-0" /></span>
              <span>{page.name}</span>
              <span>+</span>
              <Image src="/brand/icon.svg" alt="" width={32} height={32} unoptimized />
              <span>Builtiz</span>
              <span className={css.identityLabel}>{page.destination}</span>
            </div>
            {page.inReview ? <p className="mb-2 text-lead font-semibold text-ink-secondary">{reviewLabel(page.slug)} Only Builtiz test accounts can connect.</p> : null}
            <h1>{demo ? <><span className="sr-only">{page.name} · </span>{demo.headline}</> : page.title}</h1>
            <p className={css.lead}>{demo?.lead ?? page.line}</p>
            {xNotice ? <p className="mt-2 text-lead font-semibold">{xNotice}</p> : null}
            {page.inReview ? null : <ClosedLine />}
            <div className={css.actions}>
              {demo ? <TrySample /> : null}
              <a href="#steps" className={css.link}>{page.inReview ? 'Preview setup' : 'Setup steps'} <ArrowRight size={18} aria-hidden="true" /></a>
            </div>
          </div>
          <div id="try-sample" className={css.postStack}>
            {demo ? <NetworkSample slug={page.slug} /> : <blockquote className={css.sampleCard}>{page.example.text}</blockquote>}
          </div>
        </header>
        <div className={css.guideNav}>
          <GuideSwitch group="networks" id={page.slug} guides={networkGuides} originAssistantIds={assistantGuides.map(({ id }) => id)} linksInExample={firstGuide ? [firstGuide.href, ...otherGuides.map(({ href }) => href)] : []} />
        </div>
        <nav className="flex flex-wrap justify-center gap-x-5 py-3" aria-label="In this guide">
          <a href="#limits" className={css.link}>Post limits</a>
          <a href="#example" className={css.link}>Examples</a>
          <a href="#steps" className={css.link}>Setup</a>
          {pair ? <a href="#journey" className={css.link}>Delivery</a> : null}
          <a href="#questions" className={css.link}>Questions</a>
        </nav>
        <dl id="limits" className={depth.facts}>
          {facts.map(([icon, title, body]) => (
            <div key={title} className={depth.fact}>
              <dt>
                <Image src={`/brand/story/${icon}.svg`} alt="" width={84} height={72} unoptimized />
                <span className="sr-only">{title}</span>
              </dt>
              <dd><span aria-hidden="true" className="block mb-1 text-sm font-normal text-ink-secondary">{title}</span>{body}</dd>
            </div>
          ))}
        </dl>
        <section id="example" className={css.section} aria-labelledby="pair-title">
          <h2 id="pair-title" className={css.storyHeading}>{story?.heading ?? `A post for ${page.name}`}</h2>
          {story ? <p className={depth.storyLabel}><span className={depth.storyMark} data-accent={story.accent} aria-hidden="true">{story.brand[0]}</span><span><strong>{story.brand}</strong><small>Fictional example · {story.title}</small></span></p> : null}
          <p className="mt-3 text-lead text-ink-secondary">{page.inReview ? `The ${page.name} example is a preview. Only test accounts can connect.` : 'Keep the facts. Change the opening, the details and what you ask readers to do.'}</p>
          <div className={other ? depth.pair : 'mt-4'}>
            <figure className={css.sampleCard}>
              <div className={css.sampleHead}>
                <NetworkIcon network={page.slug} className="size-9 shrink-0" />
                <span>
                  <strong>{page.name} example</strong>
                  <small>{page.destination}</small>
                </span>
                <span className={css.sampleTag}>Sample</span>
              </div>
              <p className="mt-3 text-sm text-ink-secondary">
                {page.example.format}{exampleCount === null ? null : <> · {exampleCount} characters</>}
              </p>
              {page.example.title ? <p className={css.sampleTitle}>{page.example.title}</p> : null}
              <blockquote className={css.sampleText}>{page.example.text}</blockquote>
              {page.example.details ? <p className={css.sampleDetail}>{page.example.details}</p> : null}
              <p className={depth.note}>{story?.firstNote}</p>
              <figcaption className={css.sampleFooter}>
                <span className={css.sampleDetail}>Example only. Nothing is saved or posted.</span>
                {page.slug === 'x' ? <TextLink href="/pricing">Compare X posting limits by plan</TextLink> : null}
                {firstGuide ? (
                  <GuideDraftExampleLink network={page.slug} guides={[firstGuide, ...otherGuides]} />
                ) : hasDraftExample ? (
                  <TextLink href="/assistants#draft-example">See an AI draft example</TextLink>
                ) : null}
              </figcaption>
            </figure>
            {other ? (
              <figure className={css.sampleCard}>
                <div className={css.sampleHead}>
                  <NetworkIcon network={other.slug} className="size-9 shrink-0" />
                  <span><strong>{other.name} example</strong><small>{other.destination}</small></span>
                </div>
                <p className="mt-3 text-sm text-ink-secondary">{other.slug === 'discord' ? 'Message for members' : 'Text post'}</p>
                <blockquote className={css.sampleText}>{story?.counterpart ?? other.example.text}</blockquote>
                <p className={depth.note}>{story?.secondNote}</p>
                <figcaption className={css.sampleFooter}>
                  <Link className={css.link} href={other.href}>Explore {other.name} <ArrowRight size={17} aria-hidden="true" /></Link>
                </figcaption>
              </figure>
            ) : null}
          </div>
          {pair ? (
            <>
              <div className={css.actions}>
                <Link className={css.action} href={`/tools/social-post-checker#${pair.id}`}>Edit both versions <ArrowRight size={18} aria-hidden="true" /></Link>
                <Link className={css.link} href={`/#write-${page.slug}`}>Try your own post</Link>
              </div>
              {story && siteMap().some(({ href }) => href === '/assistants') ? (
                <details className={depth.promptDisclosure}>
                  <summary className={css.link}>Copy a request for both versions <ChevronDown size={18} aria-hidden="true" /></summary>
                  <div className={depth.prompt}>
                    <div>
                      <h3>Start in your AI assistant</h3>
                      <p>Copy this request into your assistant. Review both versions before saving a draft in Builtiz.</p>
                      <Link className={css.link} href="/assistants">Choose an assistant <ArrowRight size={17} aria-hidden="true" /></Link>
                    </div>
                    <div className={depth.promptText}>
                      <CopyText inCard joined kind="message" what="the example request" text={`${story.brief} For ${page.name} — ${story.firstNote} For ${pair.second.name} — ${story.secondNote} Show me both here. Don’t save, schedule or post.`} />
                    </div>
                  </div>
                </details>
              ) : null}
            </>
          ) : null}
        </section>
        {!page.inReview ? <DraftPair network={page.slug} /> : null}
        {accounts ? (
          <p className="mt-3 text-lead">
            {xNotice ? <>If you already have access to X in Builtiz, <TextLink href={accounts}>open Social accounts</TextLink>.</>
              : <TextLink href={accounts}>Open Social accounts in Builtiz</TextLink>}
          </p>
        ) : null}
        <section id="steps" aria-label="Setup" className={css.setupSection}>
          <h2 className={css.storyHeading}>{page.title}</h2>
          {page.inReview ? (
            <details className="group">
              <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-4 py-3 text-title font-semibold hover:underline focus-visible:-outline-offset-4 [&::-webkit-details-marker]:hidden">
                Preview setup for {page.name}<ChevronDown aria-hidden="true" className="size-5 group-open:rotate-180" />
              </summary>
              {setup}
            </details>
          ) : setup}
          <section aria-labelledby="check-heading" className={`${css.limitBlock} selection:bg-card selection:text-foreground`}>
            <h2 id="check-heading">Before you post</h2>
            <div>
              <p>{page.line}</p>
              {page.tool ? <Link className="mt-2 inline-flex min-h-11 items-center underline underline-offset-4 focus-visible:outline-card" href={page.tool.href}>{page.tool.label}</Link> : null}
            </div>
          </section>
        </section>

        {pair ? <PublishingJourneyContent pair={pair} guide={false} /> : null}

        <section aria-labelledby="questions" className={css.questions}>
          <div>
            <h2 id="questions">Common questions</h2>
            <p className="mt-2 text-ink-secondary">Still need help?</p>
            <Link className={css.link} href="/support">Get support from Builtiz</Link>
            {page.accessLink ? <p className="mt-3 text-lead"><TextLink href={page.accessLink.href}>{page.accessLink.label}</TextLink></p> : null}
          </div>
          <div className="min-w-0">
            <HelpRow title={`What can I post on ${page.name}?`}><Bullets lines={page.limits} /></HelpRow>
            <div id="not-done" className="scroll-mt-2">
              <HelpRow title="What isn’t supported?"><Bullets lines={page.notDone} /></HelpRow>
            </div>
            <div id="access" className="scroll-mt-2">
              <HelpRow title="What can Builtiz access?"><Bullets lines={page.access} /></HelpRow>
            </div>
            {page.faq.map(({ q, a }) => (
              <HelpRow key={q} title={q}>{a}</HelpRow>
            ))}
            <div id="disconnect" className="scroll-mt-2">
              <HelpRow title={`How do I disconnect ${page.name}?`}><Bullets lines={[page.disconnect.builtiz, page.disconnect.network]} /></HelpRow>
            </div>
          </div>
        </section>

        <section className={css.finish}>
          <div>
            <h2 className={css.storyHeading}>{page.inReview ? 'Find another network' : 'Try your own idea'}</h2>
            <p>{page.inReview ? 'See the networks you can use with Builtiz and compare their formats.' : 'Try writing a post and see how it fits across your accounts before you schedule it.'}</p>
            <div className={css.actions}>
              <Link className={css.action} href={page.inReview ? '/networks' : `/#write-${page.slug}`}>{page.inReview ? 'See all networks' : 'Try the editor'} <ArrowRight size={18} aria-hidden="true" /></Link>
              <Link className={css.link} href={page.inReview ? '/#write' : '/networks'}>{page.inReview ? 'Try the editor' : 'See all networks'}</Link>
            </div>
          </div>
          <Image src="/brand/story/signup.webp" width={960} height={640} alt="" unoptimized />
        </section>
      </article>
    </>
  );
}
