import band from '@/components/site/public-band.module.css';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { NetworkIcon } from '@/components/site/network-icon';
import { ClosedLine } from '@/components/site/closed-line';
import { FEATURES } from '@/lib/site-claims';
import { pricingStatus } from '@/lib/site-pricing';
import { siteOrigin } from '@/lib/site-crawl';
import { demoNetworks } from '@/lib/site-demo';
import { readSiteSettings } from '@/lib/site-host';
import { networkPages } from '@/lib/site-networks';
import { pageMetadata } from '@/lib/site-map';
import { jsonLd, networksStructuredData } from '@/lib/site-structured-data';
import { GuideCard } from '@/components/site/guide-card';
import { DraftPair } from '@/components/site/draft-pair';
import { DirectoryExample } from './directory-example';
import { DirectoryCatalog, NetworkCards } from './directory-catalog';
import { directoryCard } from './directory-data';
import { PublishingJourney } from '@/components/site/story-sections';
import directory from './directory.module.css';
import css from './network-story.module.css';
import { TextLink } from '@/components/site/text-link';
import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import Image from 'next/image';
import { Question, Questions } from '@/components/site/questions';

export const metadata: Metadata = pageMetadata('/networks');

const siteHost = readSiteSettings(process.env).siteHost;

export default function NetworksPage() {
  const pages = networkPages();
  if (!pages.length) notFound();
  const supported = pages.filter((page) => !page.inReview);
  const paidAvailable = pricingStatus() === 'open';
  const previews = pages.filter((page) => page.inReview);
  const hasExample = ['bluesky', 'discord'].every((slug) => supported.some((page) => page.slug === slug));
  const hasThreadsPreview = demoNetworks().some((network) => network.network === 'threads' && network.soon);

  return (
    <>
      {siteHost ? <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(networksStructuredData(siteOrigin(siteHost), pages)) }} /> : null}
      <article className={css.story}>
        <header className={`${band.band} ${css.hero} ${directory.directoryHero}`}>
          <div>
            <h1>One update. The right words for each audience.</h1>
            <p className={css.lead}>Share your news without starting from scratch for each audience. Explore account types, <TextLink href="/tools/social-post-checker">compare character limits</TextLink>, and try an example before you connect.</p>
            <ClosedLine />
            <div className={css.actions}>
              {supported.length ? <a href="#choose-network" className={css.action}>Find my network <ArrowRight aria-hidden="true" size={18} /></a> : null}
              <a href="#examples" className={css.link}>Try an example</a>
            </div>
          </div>
          {supported.length > 0 ? (
            <div className={directory.guidePanel}>
              <div className={directory.guidePanelHeading}>
                <h2>Explore networks</h2>
                <Image src="/brand/story/puffin.webp" alt="" width={960} height={960} unoptimized loading="eager" />
              </div>
              <nav aria-label="Network setup guides" className={directory.quickGuides}>
                {supported.map(({ slug, name, href }) => (
                  <Link key={slug} href={href} prefetch={false} className={directory.quickGuide} data-guide-network={slug}>
                    <span className={directory.quickMark}><NetworkIcon network={slug} className="size-6 shrink-0" /></span>
                    <span>{name}{slug === 'x' ? <small>Paid plan</small> : null}</span>
                    <ArrowRight size={15} aria-hidden="true" />
                  </Link>
                ))}
              </nav>
              <div className={directory.quickPanelFooter}>
                <span>See a sample post</span>
                <div role="group" aria-label="Jump to a network example">
                  {supported.map(({ slug, name }) => (
                    <a href={`#network-${slug}`} key={slug} aria-label={`Preview the ${name} account${slug === 'x' ? ' (paid plan)' : ''}`} data-guide-network={slug}>
                      <NetworkIcon network={slug} className="size-5 shrink-0" />
                    </a>
                  ))}
                </div>
              </div>
            </div>
          ) : null}
        </header>
        <DirectoryExample pages={supported.map(({ slug, name, destination, example, counts, line }) => ({ slug, name, destination, example, counts, line }))} />

        <DirectoryCatalog cards={supported.map(directoryCard)} paidAvailable={paidAvailable} hasPreviews={previews.length > 0} />
        {hasThreadsPreview ? (
          <section aria-labelledby="public-preview" className={css.section}>
            <div className={css.sectionIntro}><div><h2 id="public-preview">Preview only</h2>
            <p>Check how your post fits on Threads. Posting there is unavailable.</p></div></div>
            <div className="mt-3 max-w-sm"><GuideCard href="/#write-threads" name="Threads" mark={<NetworkIcon network="threads" className="size-7 shrink-0" />}>Preview a Threads post</GuideCard></div>
          </section>
        ) : null}
        {previews.length ? (
          <section aria-labelledby="previews" className={`${css.section} ${css.restricted}`}>
            <div className={css.sectionIntro}><div><h2 id="previews">Builtiz test accounts only</h2>
            <p>Explore the examples and see how setup would work.</p></div></div>
            <NetworkCards cards={previews.map(directoryCard)} />
          </section>
        ) : null}

        <DraftPair />
        <section aria-labelledby="workflow" className={css.section}>
          <div className={css.sectionIntro}>
            <div><h2 id="workflow">Give the same news a different voice</h2><p>Choose a way to prepare and check your post before you schedule it.</p></div>
          </div>
          <div className={directory.workflow}>
            <div>
              <Image src="/brand/story/draft.svg" alt="" width={84} height={84} unoptimized />
              <h3>Fit each version</h3>
              <p>Shorten one version, leave another as it is, and compare how each looks.</p>
              <Link className={css.link} href="/#write">Try the editor <ArrowRight size={16} aria-hidden="true" /></Link>
            </div>
            <div>
              <Image src="/brand/story/media.svg" alt="" width={84} height={84} unoptimized />
              <h3>Check a photo before posting</h3>
              <p>Compare file size, dimensions and description limits for networks that support images.</p>
              <Link className={css.link} href="/tools/social-image-checker">Check an image <ArrowRight size={16} aria-hidden="true" /></Link>
            </div>
            <div>
              <Image src="/brand/story/approval.svg" alt="" width={84} height={84} unoptimized />
              <h3>Write with an AI assistant</h3>
              <p>Ask your assistant to adapt your draft for each audience, then check the words and accounts yourself.</p>
              <Link className={css.link} href="/assistants#draft-example">See a draft example <ArrowRight size={16} aria-hidden="true" /></Link>
            </div>
          </div>
        </section>
        <PublishingJourney />
        <section aria-labelledby="questions" className={css.questions}>
          <div><h2 id="questions">Common questions</h2><p className="mt-3 text-ink-secondary">Still need help?</p><Link className={css.link} href="/support">Get support from Builtiz</Link></div>
          <Questions flush>
            <Question q="How do I tailor a post for each network?">
              Write your update once. Then edit the version for each network in the same draft.
              {hasExample ? <> <TextLink href="/assistants#draft-example">See one update on Bluesky and Discord</TextLink>.</> : null}
            </Question>
            <Question q="Can I use the same post on several networks?">
              You can write one draft and edit its words separately for each selected account. Check the version on each network before you schedule it.
            </Question>
            <Question q="What if one post has not arrived yet?">
              Check the result for that account. If a network has not confirmed delivery, check the network itself before you try again.
              {' '}<TextLink href="/tour">See the post workflow</TextLink>.
            </Question>
            <Question q="Do I need an AI assistant to post?">
              No. Write and schedule directly in Builtiz or use a connected assistant to prepare drafts.
              {' '}<TextLink href="/assistants">Explore AI assistants</TextLink>.
            </Question>
            {FEATURES.plansShown && supported.some((page) => page.slug === 'x') ? (
              <Question q="Is X included on the free plan?">
                Posting to X requires a paid plan. {paidAvailable ? null : 'Paid plans aren’t available yet. '}<TextLink href="/pricing">Compare plans</TextLink>.
              </Question>
            ) : null}
          </Questions>
        </section>
        <section className={css.finish}>
          <div>
            <h2 className={css.storyHeading}>Try your first update</h2>
            <p>Compare different versions of your post and see how each reads before you schedule it.</p>
            <div className={css.actions}>
              <Link className={css.action} href="/#write">Try the editor <ArrowRight aria-hidden="true" size={18} /></Link>
              <Link className={css.link} href="/assistants">Explore AI assistants</Link>
            </div>
          </div>
          <Image src="/brand/story/signup.webp" width={960} height={640} alt="" unoptimized />
        </section>
      </article>
    </>
  );
}
