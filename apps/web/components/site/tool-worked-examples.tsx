import type { ReactNode } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { ArrowUp, ArrowRight, Check, CircleAlert } from 'lucide-react';
import { countSeen, countText, RULES, type Network } from '@builtiz/connectors/rules';
import { NetworkIcon } from './network-icon';
import { checkText } from '@/lib/post-checker';
import { photoCheck, type PhotoInfo } from '@/lib/photo-checker';
import { BIO_DESTINATIONS } from '@/lib/site-bio-destinations';
import { siteMap } from '@/lib/site-map';
import styles from './tool-worked-examples.module.css';

const number = (value: number) => value.toLocaleString('en-US');

/** The example uses public sample text and the same rules as the checker. */
const launch = 'Our new habit tracker is ready for a first look. It helps people who lose track of small daily routines by showing one week at a time. Mark each finished habit and see what you kept up without digging through a long history. The early version is free to try. I am looking for feedback from people who want a simpler way to keep a daily routine.';
const shortLaunch = 'Trying to keep a daily habit? Our new tracker shows one week at a time. Free to try. I am looking for feedback on what would make it easier to use.';
const shortLink = 'https://example.com/news';
const longLink = 'https://example.com/news/december/notes-from-our-first-year';

function FormatCard({ network, title, children }: {
  network?: Network;
  title: string;
  children: ReactNode;
}) {
  return (
    <article className={styles.card}>
      <h3>{network ? <NetworkIcon network={network} className="size-5 shrink-0" /> : null}{title}</h3>
      {children}
    </article>
  );
}

function Result({ good, children }: { good: boolean; children: ReactNode }) {
  const Icon = good ? Check : CircleAlert;
  return (
    <p className={good ? styles.good : styles.warning}>
      <Icon size={17} className="shrink-0" aria-hidden="true" />{children}
    </p>
  );
}

function Example({ title, lead, children, action, anchor, related }: {
  title: string;
  lead: string;
  children: ReactNode;
  action: string;
  anchor: string;
  related?: { href: string; label: string };
}) {
  const showRelated = related && siteMap().some(page => page.href === related.href.split('#')[0]);
  return (
    <section className={styles.example} aria-labelledby="worked-example">
      <div className={styles.intro}>
        <h2 id="worked-example">{title}</h2>
        <p>{lead}</p>
      </div>
      <div className={styles.cards}>{children}</div>
      <div className={styles.actions}>
        <a href={anchor}><ArrowUp className="shrink-0" size={16} aria-hidden="true" />{action}</a>
        {showRelated ? <Link href={related.href} target="_blank" rel="noopener noreferrer">{related.label}<ArrowRight size={16} className="shrink-0" aria-hidden="true" /><span className="sr-only"> (opens in a new tab)</span></Link> : null}
      </div>
    </section>
  );
}

function PostVersion({ text, title, network }: { text: string; title: string; network: 'bluesky' | 'linkedin' }) {
  const result = checkText(network, text);
  return (
    <FormatCard network={network} title={title}>
      <p className={styles.sample}>{text}</p>
      <div className={styles.meter} aria-hidden="true">
        <span data-over={result.over} style={{ width: `${Math.min(100, result.used / result.limit * 100)}%` }} />
      </div>
      <p className={styles.count}>{number(result.used)} / {number(result.limit)} characters</p>
      <Result good={!result.over}>{result.over ? `Shorten by ${number(-result.difference)} characters` : 'Fits the text limit'}</Result>
    </FormatCard>
  );
}

export function PostWorkedExample() {
  return (
    <Example title="One launch, two versions" lead="Keep the details on LinkedIn. On Bluesky, open with the benefit and ask for feedback." action="Check your own post" anchor="#post-check-source" related={{ href: '/tour#demo', label: 'Try choosing a time' }}>
      <PostVersion network="linkedin" title="Full launch post" text={launch} />
      <PostVersion network="bluesky" title="Short launch post" text={shortLaunch} />
      <div className={styles.strip}>
        <NetworkIcon network="bluesky" className="size-6 shrink-0" />
        <p>The full version is {number(countText('bluesky', launch) - RULES.bluesky.text.max)} characters over the Bluesky limit. The shorter one fits.</p>
      </div>
    </Example>
  );
}

export function LinkWorkedExample() {
  return (
    <Example title="Two addresses, different counts" lead="For a newsletter, try a short and a long address. Both are examples." action="Check your link" anchor="#link-check-url" related={{ href: '/networks/x', label: 'X guide and posting limits' }}>
      <div className={styles.fullCard}>
        <div className={styles.addresses}>
          <div><strong>Short address</strong><p>{shortLink}</p></div>
          <div><strong>Long address</strong><p>{longLink}</p></div>
        </div>
        <table className={styles.comparison}>
          <thead><tr><th scope="col">Network</th><th scope="col">Short</th><th scope="col">Long</th></tr></thead>
          <tbody>
            {(['bluesky', 'x', 'mastodon', 'linkedin'] as const).map(network => (
              <tr key={network}>
                <th scope="row"><span><NetworkIcon network={network} className="size-4 shrink-0" />{RULES[network].name}</span></th>
                <td>{number(countText(network, shortLink))}</td>
                <td>{number(countText(network, longLink))}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className={styles.small}>Counts include characters used by the address alone.</p>
      </div>
      <div className={styles.strip}>
        <NetworkIcon network="x" className="size-6 shrink-0" />
        <p>X counts both addresses as {countText('x', shortLink)} characters. On Bluesky, the shorter address saves {countText('bluesky', longLink) - countText('bluesky', shortLink)}.</p>
      </div>
    </Example>
  );
}

const photos: { title: string; photo: PhotoInfo }[] = [
  { title: 'Original JPEG', photo: { format: 'image/jpeg', bytes: 3_000_000, width: 1800, height: 1200 } },
  { title: 'Smaller JPEG', photo: { format: 'image/jpeg', bytes: 900_000, width: 1800, height: 1200 } },
];

export function ImageWorkedExample() {
  const description = 'Poster announcing a book club meeting, Saturday at 10 AM at the library.';
  return (
    <Example title="Can the photo fit?" lead="A poster for a book club can have the same dimensions in two files of different sizes." action="Check your own photo" anchor="#photo-check-input-heading" related={{ href: '/networks/bluesky', label: 'Bluesky photo limits' }}>
      {photos.map(({ title, photo }) => {
        const result = photoCheck('bluesky', photo, description);
        return (
          <FormatCard key={title} network="bluesky" title={title}>
            <div className={styles.photoFrame}>
              <Image src="/brand/story/media.svg" alt="" width={112} height={88} unoptimized />
              <dl>
                <div><dt>File size</dt><dd>{photo.bytes / 1_000_000} MB</dd></div>
                <div><dt>Dimensions</dt><dd>{number(photo.width)} × {number(photo.height)} px</dd></div>
              </dl>
            </div>
            <Result good={!result.tooLarge}>{result.tooLarge ? `Over the ${result.maxBytes / 1_000_000} MB Bluesky limit` : 'Fits the Bluesky size limit'}</Result>
          </FormatCard>
        );
      })}
      <div className={styles.strip}>
        <NetworkIcon network="telegram" className="size-6 shrink-0" />
        <p>Keep essential details such as the meeting time in the Telegram caption. Builtiz sends no separate image description there.</p>
      </div>
    </Example>
  );
}

export function MastodonWorkedExample() {
  const post = 'Thanks @reader@mastodon.social for sharing the newsletter. https://example.com/news/december/notes-from-our-first-year';
  const characters = countText('mastodon', post);
  return (
    <Example title="Count an @name and a link" lead="Mastodon counts addresses and @names differently from their visible length." action="Look up your Mastodon address" anchor="#mastodon-server" related={{ href: '/networks/mastodon', label: 'Mastodon guide' }}>
      <FormatCard network="mastodon" title="Example announcement">
        <p className={styles.sample}>{post}</p>
        <dl className={styles.metrics}>
          <div><dt>Raw visible characters</dt><dd>{number(countSeen(post))}</dd></div>
          <div><dt>Mastodon count</dt><dd>{number(characters)}</dd></div>
        </dl>
      </FormatCard>
      <FormatCard title="Room with two example limits">
        <dl className={styles.metrics}>
          {[500, 1000].map(limit => (
            <div key={limit}><dt>{number(limit)} character limit</dt><dd>{number(limit - characters)} left</dd></div>
          ))}
        </dl>
        <p className={styles.small}>These are illustrative limits. Enter your Mastodon address above for its current limit.</p>
      </FormatCard>
    </Example>
  );
}

export function ProfileWorkedExample() {
  return (
    <Example title="One story, two introductions" lead="A LinkedIn headline can name your role. A Bluesky bio can invite people to join in." action="Write your own bios" anchor="#bios" related={{ href: '/networks', label: 'See where Builtiz posts' }}>
      {(['linkedin', 'bluesky'] as const).map(network => {
        const destination = BIO_DESTINATIONS.find(d => d.id === network)!;
        return (
          <FormatCard key={network} network={network} title={`${destination.name} ${destination.field.toLowerCase()}`}>
            <div className={styles.profile}>
              <Image src="/brand/story/puffin.webp" alt="" width={50} height={50} className="shrink-0" unoptimized />
              <span><strong>Sunday Walks</strong><small>Example profile</small></span>
            </div>
            <p className={styles.sample}>{destination.example}</p>
            <p className={styles.small}>{number(countSeen(destination.example))} characters. Suggested writing budget: {number(destination.target)}.</p>
          </FormatCard>
        );
      })}
    </Example>
  );
}

export function SkillWorkedExample() {
  return (
    <Example title="Give your assistant the facts" lead="Share what you made, who it helps and how someone can try it." action="See how to add the skill" anchor="#add" related={{ href: '/assistants/claude', label: 'Connect Claude to Builtiz' }}>
      <FormatCard title="Start with a fact">
        <p className={styles.sample}>We made a tool that tells people how many characters they can use in a Mastodon post.</p>
        <p className={styles.small}>This says what the tool does. The price and where someone can find it are missing.</p>
      </FormatCard>
      <FormatCard title="Add the missing details">
        <p className={styles.sample}>It looks up the limit for a person’s Mastodon address. It’s free, and people can try it without a Builtiz account at builtiz.com/tools/mastodon-character-limit.</p>
        <Result good>Benefit, price and address for a reader</Result>
      </FormatCard>
      <div className={styles.strip}>
        <Image src="/brand/story/draft.svg" alt="" width={44} height={40} unoptimized />
        <p>Read each draft against your facts before posting. Use the character counter to check the wording on each network.</p>
      </div>
    </Example>
  );
}
