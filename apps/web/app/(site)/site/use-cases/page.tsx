import band from '@/components/site/public-band.module.css';
import type { Metadata } from 'next';
import Link from 'next/link';
import Image from 'next/image';
import { ArrowDown, ArrowRight, ArrowUp, Bike, CalendarClock, Coffee, FileText, ImageIcon, ReceiptText, ShieldCheck, Wrench, Lightbulb, type LucideIcon } from 'lucide-react';
import { countText, RULES, type Network } from '@builtiz/connectors/rules';
import { NetworkIcon } from '@/components/site/network-icon';
import styles from './use-cases.module.css';
import { ExampleSelection } from './example-selection';
import { Button } from '@/components/ui/button';
import { STANDALONE_LINK } from '@/components/site/site-pieces';
import { TextLink } from '@/components/site/text-link';
import { scenarios } from '@/lib/publishing-scenarios';
import { LINKEDIN_FOLD } from '@/lib/network-words';
import { siteOrigin } from '@/lib/site-crawl';
import { readSiteSettings } from '@/lib/site-host';
import { exampleCollection, jsonLd } from '@/lib/site-structured-data';
import { pageMetadata } from '@/lib/site-map';
import { pricingStatus } from '@/lib/site-pricing';

const { siteHost } = readSiteSettings(process.env);
export const metadata: Metadata = pageMetadata('/use-cases');

const presentation = {
  launch: { Icon: ReceiptText, tone: 'blue', brand: 'Spruce Ledger', voices: ['Feature explanation', 'Early feedback'] },
  community: { Icon: Wrench, tone: 'mint', brand: 'Lantern Repair Club', voices: ['Volunteer instructions', 'Public invitation'] },
  event: { Icon: Bike, tone: 'peach', brand: 'Clover Cycle Workshop', voices: ['Workshop invitation', 'Attendee reminder'] },
  newsletter: { Icon: FileText, tone: 'lavender', brand: 'Clear Handoff', voices: ['Useful takeaway', 'Short reading prompt'] },
  'shop-hours': { Icon: Coffee, tone: 'gold', brand: 'Kettle & Fern Café', voices: ['Friendly reminder', 'Neighborhood update'] },
  disruption: { Icon: CalendarClock, tone: 'rose', brand: 'Northwindow Booking', voices: ['Customer update', 'Team instructions'] },
} as const;

type ScenarioId = (typeof scenarios)[number]['id'];

const postingTips: Record<ScenarioId, readonly [string, string]> = {
  launch: [
    `Lead with the benefit before LinkedIn’s estimated “see more” fold at about ${LINKEDIN_FOLD} characters.`,
    'Keep enough room for a release link and a question readers can answer.',
  ],
  community: [
    'Builtiz turns off mentions on Discord. Members can read the update without an @everyone notification.',
    'Mastodon uses your account’s own default visibility. Check it before sharing a public invitation.',
  ],
  event: [
    'Name the skill people can learn in the first lines, before longer booking details.',
    `Check the shorter ${RULES.telegram.images!.textMaxWithImages!.toLocaleString('en-US')}-character limit if you add a photo to the Telegram reminder.`,
  ],
  newsletter: [
    'Put an idea from the article near the start. Readers can learn something before opening the link.',
    'X counts every link as 23 characters. Shortening the address won’t give the post more room.',
  ],
  'shop-hours': [
    'Repeat the opening hours in the post. A photo can show the sign without carrying the details by itself.',
    'Mastodon reads the character limit from your account when you connect. The example uses the usual limit.',
  ],
  disruption: [
    'Keep the update readable as text. Review whether the Telegram channel is public before scheduling.',
    'Check the exact Discord channel. Builtiz can post to it without reading its messages.',
  ],
};

function SamplePost({ network, text, tip, brand, Icon, voice }: {
  network: Network;
  text: string;
  tip: string;
  brand: string;
  Icon: LucideIcon;
  voice: string;
}) {
  const used = countText(network, text);
  const limit = RULES[network].text.max;
  const name = RULES[network].name;
  return (
    <div className={styles.post}>
      <div className={styles.postHeader}>
        <div className={styles.postIdentity}>
          <span className={styles.iconTile}><Icon size={21} aria-hidden="true" /></span>
          <div>
            <h3>{brand}</h3>
            <small>{voice}</small>
          </div>
        </div>
        <div className={styles.networkLabel}><NetworkIcon network={network} className="size-5 shrink-0" />{name}</div>
      </div>
      <blockquote dir="auto">{text}</blockquote>
      <div className={styles.postCheck}>
        <div className={styles.postCount}>
          <span>{network === 'mastodon' ? 'Example length limit' : 'Characters used'}</span>
          <strong>{used.toLocaleString('en-US')} / {limit.toLocaleString('en-US')}</strong>
        </div>
        <div className={styles.postMeter} aria-hidden="true"><i style={{ width: `${Math.min(100, used / limit * 100)}%` }} /></div>
        <p>{tip}</p>
        <Link href={`/networks/${network}#limits`} className={STANDALONE_LINK}>{name} posting guide <ArrowRight aria-hidden="true" className="ml-2 size-4 shrink-0" /></Link>
      </div>
    </div>
  );
}

export default function UseCasesPage() {
  const paidAvailable = pricingStatus() === 'open';
  return (
    <article className={styles.page}>
      {siteHost ? <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(exampleCollection(siteOrigin(siteHost), scenarios)) }} /> : null}
      <header className={`${band.band} ${styles.hero}`}>
        <div>
          <h1>Social media post examples</h1>
          <p>Pick an example to see the same update written for two audiences. Edit either version for free, without signing in.</p>
          <div className={styles.actionRow}>
            <Button asChild data-main="" size="hero"><a href="#examples">Choose an example <ArrowDown aria-hidden="true" /></a></Button>
            <Link href="/tools/social-post-checker" className={STANDALONE_LINK}>Check your own post <ArrowRight aria-hidden="true" className="ml-2 size-4 shrink-0" /></Link>
          </div>
        </div>
        <div className={styles.heroArt} aria-hidden="true">
          <div className={styles.source}><Image src="/brand/story/draft.svg" alt="" width={106} height={89} unoptimized />CSV export is ready</div>
          <div className={styles.branches}><ArrowDown size={24} /><ArrowDown size={24} /></div>
          <div className={styles.smallPost}>
            <strong><NetworkIcon network="linkedin" className="size-5" />LinkedIn</strong>
            <span>Export every paid invoice for the selected month in one file.</span>
          </div>
          <div className={styles.smallPost}>
            <strong><NetworkIcon network="bluesky" className="size-5" />Bluesky</strong>
            <span>Which column would make your month-end routine easier?</span>
          </div>
        </div>
      </header>
      <ExampleSelection>
        <nav id="examples" aria-label="Jump to an example" className={styles.index}>
          <h2>What are you sharing?</h2>
          <div className={styles.indexGrid}>
            {scenarios.map(({ id, title, first, second }) => {
              const { Icon, tone, brand } = presentation[id];
              return (
                <a key={id} href={`#${id}`} className={styles.indexCard} data-tone={tone}>
                  <span className={styles.iconTile}><Icon size={21} aria-hidden="true" /></span>
                  <span className="min-w-0">
                    <span className={styles.brandLabel}>{brand}</span>
                    <strong className={styles.itemTitle}>{title}</strong>
                    <span className={styles.marks}>
                      {[first, second].map(({ network }) => (
                        <span key={network}><NetworkIcon network={network} className="size-3.5" />{RULES[network].name}</span>
                      ))}
                    </span>
                  </span>
                  <ArrowDown aria-hidden="true" className="size-4 shrink-0 text-ink-secondary" />
                </a>
              );
            })}
          </div>
          <p className={styles.indexNotice}>Fictional examples. Adjust the details before you share them.</p>
        </nav>
        <div className={styles.exampleStage}>
          {scenarios.map((scenario) => {
            const { Icon, tone, brand, voices } = presentation[scenario.id];
            return (
              <section key={scenario.id} id={scenario.id} aria-labelledby={`${scenario.id}-heading`} className={styles.scenario} data-tone={tone}>
                <div className={styles.scenarioHead}>
                  <span className={styles.iconTile}><Icon size={24} aria-hidden="true" /></span>
                  <div>
                    <p className={styles.brandLabel}>{brand}</p>
                    <h2 id={`${scenario.id}-heading`}>{scenario.title}</h2>
                  </div>
                </div>
                <p className={styles.scenarioSummary}>{scenario.summary}</p>
                <div className={styles.sample}>
                  <div className={styles.sampleHeader}>
                    <div>
                      <strong>Example posts</strong>
                      <p>Two versions of the same announcement</p>
                    </div>
                    <Button asChild data-main="" className="min-h-11 text-lead font-semibold">
                      <Link href={`/tools/social-post-checker#${scenario.id}`}>
                        Edit these posts <span className="sr-only">for {scenario.title.toLowerCase()}</span>
                        <ArrowRight aria-hidden="true" />
                      </Link>
                    </Button>
                  </div>
                  <div className={styles.posts}>
                    <SamplePost {...scenario.first} tip={postingTips[scenario.id][0]} brand={brand} Icon={Icon} voice={voices[0]} />
                    <SamplePost {...scenario.second} tip={postingTips[scenario.id][1]} brand={brand} Icon={Icon} voice={voices[1]} />
                  </div>
                  {scenario.relatedTool ? (
                    <div className={styles.actionRow}>
                      <Link href={scenario.relatedTool.href} className={STANDALONE_LINK}>{scenario.relatedTool.label}</Link>
                    </div>
                  ) : null}
                </div>
                {scenario.imageDescription ? (
                  <aside aria-label="Example image description" className={styles.imageDescription}>
                    <span><ImageIcon aria-hidden="true" size={20} /></span>
                    <div>
                      <h3>Example image description</h3>
                      <p>{scenario.imageDescription}</p>
                    </div>
                  </aside>
                ) : null}
                <div className={styles.tips}>
                  <div className={styles.tip}>
                    <span><Lightbulb aria-hidden="true" size={20} /></span>
                    <div>
                      <h3>What to include</h3>
                      <p>{scenario.audienceTip}</p>
                    </div>
                  </div>
                  <div className={styles.tip}>
                    <span><ShieldCheck aria-hidden="true" size={20} /></span>
                    <div>
                      <h3>Before you share</h3>
                      <p>{scenario.privacyTip}</p>
                    </div>
                  </div>
                </div>
                {scenario.requiresPaidPlan ? (
                  <p className="mt-4 text-lead text-ink-secondary">
                    Checking an X post is free. Posting to X with Builtiz requires a <TextLink href="/pricing">paid plan</TextLink>.
                    {paidAvailable ? null : ' Paid plans aren’t available yet.'}
                  </p>
                ) : null}
                <div className="mt-2 flex flex-wrap items-center justify-end">
                  <a href="#examples" className="inline-flex min-h-11 items-center gap-1.5 text-body font-medium text-ink-secondary hover:underline">
                    <ArrowUp aria-hidden="true" className="size-4" /> All examples
                  </a>
                </div>
              </section>
            );
          })}
        </div>
      </ExampleSelection>
      <section aria-labelledby="next" className={styles.finish}>
        <div>
          <h2 id="next">From your example to your own post</h2>
          <p>Replace the example with your news and adjust each version in the free social post checker. See where you can schedule posts with Builtiz and what each account needs in the network guides.</p>
          <div className={styles.actionRow}>
            <Button asChild data-main="" size="hero"><Link href="/tools/social-post-checker">Try the post checker <ArrowRight aria-hidden="true" /></Link></Button>
            <Link href="/networks" className={STANDALONE_LINK}>Explore the network guides</Link>
            <Link href="/tour#demo" className={STANDALONE_LINK}>See how a draft becomes a scheduled post</Link>
          </div>
        </div>
        <Image src="/brand/story/signup.webp" alt="" width={960} height={640} unoptimized />
      </section>
    </article>
  );
}
