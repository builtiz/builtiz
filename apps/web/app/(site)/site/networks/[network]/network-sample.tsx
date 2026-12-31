import Image from 'next/image';
import { Camera, CheckCircle2, Eye, LockKeyhole, Play, VolumeX } from 'lucide-react';
import { barsFor, carouselRatio, countText, INSTAGRAM_RATIO, RULES, YOUTUBE_TITLE_MAX } from '@builtiz/connectors/rules';
import { NetworkIcon } from '@/components/site/network-icon';
import { LINKEDIN_FOLD, previewOf } from '@/lib/network-words';
import { HOSTED_NETWORKS } from '@/lib/site-claims';
import { NETWORK_PAGES, type ShownNetworkPage } from '@/lib/site-networks';
import type { ReactNode } from 'react';
import css from './network-sample.module.css';

type Slug = ShownNetworkPage['slug'];

interface SampleDetails {
  headline: string;
  lead: string;
  choices: readonly [string, string];
  name: string;
}

const format = (number: number) => number.toLocaleString('en-US');
const mastodonExampleLimits = [RULES.mastodon.text.max, RULES.mastodon.text.max * 2] as const;

const details: Partial<Record<Slug, SampleDetails>> = {
  linkedin: {
    headline: 'Put the good part first',
    lead: 'See how your LinkedIn post opens in the feed. Put the news at the top to give readers a reason to keep going.',
    choices: ['First lines', 'Full post'],
    name: 'Studio North · Personal profile',
  },
  bluesky: {
    headline: 'Make room for the link',
    lead: 'See how much room a link takes in a Bluesky post. Try a short release note and leave the details for your product page.',
    choices: ['Release note', 'Add a link'],
    name: 'Pebble Desk · Personal profile',
  },
  mastodon: {
    headline: 'Will it fit on your server?',
    lead: 'Try the same Mastodon announcement with two sample server limits. Your own server decides how much you can write.',
    choices: [`${format(mastodonExampleLimits[0])} limit`, `${format(mastodonExampleLimits[1])} limit`],
    name: 'Sunday Letterbox · Sample Mastodon address',
  },
  x: {
    headline: 'Make every character count',
    lead: 'Try two different addresses in an X post. Both links use the same number of characters, so choose the clearer address.',
    choices: ['Short link', 'Long link'],
    name: 'Stone and Grain · Sample profile',
  },
  discord: {
    headline: 'Know who gets a ping',
    lead: 'Try adding @everyone to a Discord announcement. See what members can read and how Builtiz handles mentions.',
    choices: ['Message', 'Add @everyone'],
    name: 'Fix-It Club · #workshop-crew',
  },
  telegram: {
    headline: 'Add a photo, check the caption',
    lead: 'A Telegram text post can be longer than a photo caption. Switch formats to see why the same update may need a trim.',
    choices: ['Text only', 'With photo'],
    name: 'Cedar Circle · Private Telegram channel',
  },
  instagram: {
    headline: 'See how a carousel fits',
    lead: 'The first Instagram photo sets the shape of a carousel. Preview how Builtiz adds white space to keep a wide second image whole.',
    choices: ['First photo', 'Second photo'],
    name: 'Harbor Sketches · Carousel preview',
  },
  youtube: {
    headline: 'Check the title and visibility',
    lead: 'Choose who can watch a sample YouTube video. Review the separate question about whether it is made for kids.',
    choices: ['Private', 'Public'],
    name: 'Paper Trail · Video preview',
  },
};

export function networkSampleDetails(slug: Slug): Pick<SampleDetails, 'headline' | 'lead' | 'choices'> | undefined {
  return details[slug];
}

const example = (slug: Slug) => NETWORK_PAGES[slug]!.example;

const LINKEDIN = `${example('linkedin').text}\n\nWe’ll spend the morning finding the best light on familiar streets, then compare our favourite shots over coffee. What would you photograph first?`;
const BLUESKY_LINK = 'https://example.com/pebble';
const BLUESKY = example('bluesky').text.replace(` ${BLUESKY_LINK}`, '');
const MASTODON = [
  example('mastodon').text,
  'Start your next update with one sentence on what has changed. Then name the people who need to know about it. Leave background details for a short note at the end. Readers can catch up without searching through a whole week of messages.',
  'Before sending the update, read the last line on its own. It should tell someone what action comes next. If nothing needs their attention, say when you will share the next update. We’ve included an example for a small team and another for someone working alone.',
].join('\n\n');
const X_LINK = 'https://example.com/menu';
const X_POST = example('x').text.replace(X_LINK, '');
const DISCORD = example('discord').text;

// A real long announcement, so the sample measures the same words in each format.
const TELEGRAM = [
  example('telegram').text,
  'Our volunteers will be at the garden gate from a quarter to ten. If this is your first planting day, we’ll show you where to leave your bag and pick up supplies. There’s no need to bring any special tools.',
  'We’ll start with a quick tour of the beds and explain which plants go where. The first group will prepare the soil while the second group sorts out the seed trays. Afterwards we’ll work together to put the seedlings into their new beds. Feel free to choose a task you are comfortable doing.',
  'Bring gloves, water and clothes that can get muddy. We will have a few spare pairs of gloves and drinking water available. If you need a quieter place for a break, there’s a shaded bench beside the gate. You can take a break whenever you need one.',
  'At lunchtime we will tidy the tools and label the new plants. If you have spare seed packets, let a volunteer know before putting them into a bed. We’ll share a few photos of what we planted so anyone who missed the morning can follow how the beds progress.',
  'Thanks for helping look after the garden. New volunteers are welcome. If a friend is coming with you, pass along the meeting time and place so nobody misses the group.',
].join('\n\n');

const INSTAGRAM_CAPTION = example('instagram').text;
const VIDEO_TITLE = example('youtube').title!;

function Count({ used, limit, label = 'Characters' }: { used: number; limit: number; label?: string }) {
  const remaining = limit - used;
  return (
    <div className={css.measure}>
      <div className={css.meter} aria-hidden="true">
        <span style={{ width: `${Math.min(100, (100 * used) / limit)}%` }} data-over={remaining < 0 || undefined} />
      </div>
      <div className={css.result}>
        <span>{label}<small>{format(used)} / {format(limit)}</small></span>
        {remaining < 0
          ? <strong className={css.warning}>{format(-remaining)} over</strong>
          : <strong className={css.good}>{format(remaining)} left</strong>}
      </div>
    </div>
  );
}

function Status({ label, value, icon }: { label: string; value: string; icon?: ReactNode }) {
  return (
    <div className={css.result}>
      <span>{label}</span>
      <strong className={css.good}>{icon}{value}</strong>
    </div>
  );
}

function Words({ text }: { text: string }) {
  return <div className={css.words}>{text}</div>;
}

function NetworkPreview({ slug, second }: { slug: Slug; second: boolean }) {
  switch (slug) {
    case 'linkedin': {
      const folded = previewOf(slug, LINKEDIN);
      return (
        <>
          <Words text={second ? LINKEDIN : folded.shown} />
          {!second && folded.folded ? <span className={css.seeMore}>…see more</span> : null}
          {second
            ? <Count used={countText(slug, LINKEDIN)} limit={RULES.linkedin.text.max} />
            : <Status label="Feed preview" value={`About ${format(LINKEDIN_FOLD)} characters`} />}
          <p className={css.note}>Builtiz estimates where “see more” appears. The exact point varies by screen.</p>
        </>
      );
    }
    case 'bluesky': {
      const link = BLUESKY_LINK;
      const text = second ? `${BLUESKY} ${link}` : BLUESKY;
      return (
        <>
          <Words text={text} />
          <Count used={countText(slug, text)} limit={RULES.bluesky.text.max} />
          <p className={css.note}>{second ? `The address itself uses ${format(countText(slug, link))} characters. ` : ''}Bluesky counts the rocket emoji as one character.</p>
        </>
      );
    }
    case 'mastodon': {
      const limit = mastodonExampleLimits[second ? 1 : 0];
      return (
        <>
          <details className={css.longWords}>
            <summary>{MASTODON.split('\n\n')[0]} <span className={css.readMore}>Read the full post</span><span className={css.readLess}>Show less</span></summary>
            <Words text={MASTODON.split('\n\n').slice(1).join('\n\n')} />
          </details>
          <Count used={countText(slug, MASTODON)} limit={limit} />
          <p className={css.note}>This is a sample Mastodon limit. Builtiz uses the actual limit of your Mastodon server.</p>
        </>
      );
    }
    case 'x': {
      const link = second ? 'https://example.com/stone-and-grain/menus/saturday-breakfast-and-lunch' : X_LINK;
      return (
        <>
          <Words text={X_POST + link} />
          <Count used={countText(slug, X_POST + link)} limit={RULES.x.text.max} />
          <p className={css.note}>The link uses {format(countText(slug, link))} characters in either version. X needs a paid Builtiz plan.</p>
        </>
      );
    }
    case 'discord':
      return (
        <>
          <p className={css.words}>{second ? <mark className={css.mention}>@everyone</mark> : null}{second ? ' ' : ''}{DISCORD}</p>
          <div className={css.notification}>
            <VolumeX size={22} aria-hidden="true" />
            <div><strong>No mention pings</strong><small>Builtiz sends messages with mentions turned off, including @everyone.</small></div>
          </div>
          <Count used={countText(slug, second ? '@everyone ' + DISCORD : DISCORD)} limit={RULES.discord.text.max} />
        </>
      );
    case 'telegram': {
      const limit = second ? RULES.telegram.images?.textMaxWithImages ?? RULES.telegram.text.max : RULES.telegram.text.max;
      return (
        <>
          {second ? <div className={css.captionPhoto}><Image src="/brand/story/media.svg" width={84} height={84} alt="" unoptimized /><span>Sample photo</span></div> : null}
          <details className={css.longWords}>
            <summary>{TELEGRAM.split('\n\n')[0]} <span className={css.readMore}>Read the full post</span><span className={css.readLess}>Show less</span></summary>
            <Words text={TELEGRAM.split('\n\n').slice(1).join('\n\n')} />
          </details>
          <Count used={countText(slug, TELEGRAM)} limit={limit} label={second ? 'Photo caption' : 'Text post'} />
          <p className={css.note}>Both formats use the same announcement. A text post holds {format(RULES.telegram.text.max)} characters. A photo caption holds {format(RULES.telegram.images?.textMaxWithImages ?? RULES.telegram.text.max)}.</p>
        </>
      );
    }
    case 'instagram': {
      const ratio = carouselRatio([{ width: 960, height: 960 }, { width: 960, height: 640 }], INSTAGRAM_RATIO);
      const bars = barsFor(960, second ? 640 : 960, ratio);
      return (
        <>
          <div className={css.carousel}>
            <div className={css.carouselFrame}>
              <div className={css.illustration} style={{
                width: `${100 * 960 / (960 + bars.across)}%`,
                height: `${100 * (second ? 640 : 960) / ((second ? 640 : 960) + bars.down)}%`,
              }}>
                <Image src={second ? '/brand/story/signup.webp' : '/brand/story/puffin.webp'} alt={second ? 'A wide sample illustration' : 'A square sample illustration'} width={960} height={second ? 640 : 960} unoptimized />
              </div>
            </div>
            <div className={css.carouselSteps} role="img" aria-label={second ? 'Image 2 of 2' : 'Image 1 of 2'}>
              <span data-active={!second || undefined} />
              <span data-active={second || undefined} />
            </div>
          </div>
          <Words text={INSTAGRAM_CAPTION} />
          <Status label="Square carousel" value={second ? 'Wide image fitted' : 'Square original'} icon={<Camera size={14} aria-hidden="true" />} />
          <p className={css.note}>The first image sets the shape. Builtiz adds white bars to the second so none is cut.</p>
        </>
      );
    }
    case 'youtube':
      return (
        <>
          <div className={css.videoCover}>
            <Image src="/brand/story/signup.webp" alt="" width={960} height={640} unoptimized />
            <span><Play size={20} fill="currentColor" aria-hidden="true" /> Sample video</span>
          </div>
          <p className={css.videoTitle}>{VIDEO_TITLE}</p>
          <Count used={countText(slug, VIDEO_TITLE)} limit={YOUTUBE_TITLE_MAX} label="Title" />
          <Status label="Visibility" value={second ? 'Public · Anyone' : 'Private · Restricted'} icon={second ? <Eye size={15} aria-hidden="true" /> : <LockKeyhole size={15} aria-hidden="true" />} />
          <p className={css.note}>You also choose whether your video is made for kids before scheduling it.</p>
        </>
      );
    default:
      return null;
  }
}

/**
 * A native radio group switches the two examples with CSS. Both examples use the app's own counting rules and
 * work without JavaScript. A visitor can use arrow keys to switch, or expand a long sample to see every word.
 */
export function NetworkSample({ slug }: { slug: Slug }) {
  const sample = details[slug];
  if (!sample) return null;
  const name = RULES[slug].name;
  return (
    <div className={css.card} data-sample-network={slug}>
      <fieldset className={css.experiment}>
        <legend className="sr-only">{name} example formats</legend>
        <div className={css.choices}>
          {sample.choices.map((choice, index) => (
            <label className={css.choice} key={choice}>
              <input type="radio" name={`${slug}-example-format`} value={index} defaultChecked={index === 0}
                aria-controls={`${slug}-example-format-${index}`} />
              <span>{choice}</span>
            </label>
          ))}
        </div>
        <div className={css.identity}>
          <NetworkIcon network={slug} className="size-9 shrink-0" />
          <div><strong>{name} example</strong><small>{sample.name}</small></div>
        </div>
        <div aria-live="polite">
          {sample.choices.map((choice, index) => (
            <div id={`${slug}-example-format-${index}`} role="group" aria-label={choice} key={choice} className={index === 0 ? css.first : css.second}>
              <NetworkPreview slug={slug} second={index === 1} />
            </div>
          ))}
        </div>
      </fieldset>
      <div className={css.sampleEnd}><CheckCircle2 size={16} aria-hidden="true" /> {HOSTED_NETWORKS[slug] === 'review' ? 'Preview only.' : 'Sample only.'} Nothing is saved or posted.</div>
    </div>
  );
}
