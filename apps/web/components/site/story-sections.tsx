import { sampleDrafts } from '@/lib/site-story-drafts';
import Image from 'next/image';
import Link from 'next/link';
import { liveNetworks } from '@/lib/site-claims';
import { NETWORK_PAGES } from '@/lib/site-networks';
import { pricingStatus } from '@/lib/site-pricing';
import { NetworkExplorerContent, PublishingJourneyContent, type StoryAssistant } from './story-sections-interactive';
import css from './story-sections.module.css';

type StoryProps = { assistant?: StoryAssistant; guide?: boolean };

export function Capabilities({ assistant, guide = !!assistant }: StoryProps = {}) {
  const features = [
    {
      art: 'draft',
      title: 'Write for each audience',
      description: 'Turn one release note into a short update for Bluesky and a longer explanation for LinkedIn.',
      href: '#example',
      label: 'Compare drafts',
    },
    {
      art: 'templates',
      title: 'Start with a template',
      description: guide
        ? 'Give your assistant access to a saved template, then ask it to fill in this week’s news.'
        : 'Save a format you like and turn it into a new draft whenever you have news.',
      href: guide ? '#weekly' : '/assistants#weekly',
      label: guide ? 'Try a weekly update' : 'See a template example',
    },
    {
      art: 'media',
      title: 'Reuse a photo',
      description: guide
        ? 'Ask for a photo from an earlier Builtiz post. If it’s still available to reuse, add it to a draft.'
        : 'Find a photo from an earlier post and use it again if it’s still available.',
      href: guide ? '#reuse' : '/assistants#reuse',
      label: 'See a media request',
    },
    {
      art: 'groups',
      title: 'Use an account group',
      description: guide
        ? 'Choose a group you saved in Builtiz. Your assistant can check the individual accounts before you use it.'
        : 'Group accounts you often post to together so you can select them at once.',
      href: guide ? '#group' : '/assistants#group',
      label: guide ? 'See a group request' : 'See an account group example',
    },
    {
      art: 'approval',
      title: 'Review every version',
      description: guide
        ? 'Choose Drafts only. Read the words, check attachments and select the accounts in Approvals.'
        : 'Read the words, check attachments and select the accounts in Approvals.',
      href: guide ? '#permissions' : '/tour',
      label: guide ? 'Compare permissions' : 'Take the product tour',
    },
    {
      art: 'calendar',
      title: 'Schedule ahead',
      description: guide
        ? 'Choose a time in Builtiz or give your assistant scheduling access for specific accounts. Follow each delivery in Calendar.'
        : 'Choose when your post should go out. Follow each delivery in Calendar.',
      href: '#journey',
      label: 'Follow a post',
    },
  ];
  return (
    <section className={css.capabilities} id="features" aria-labelledby="features-title">
      <h2 className={css.heading} id="features-title">{assistant ? `What can ${assistant.name} do with Builtiz?` : 'What can you do with Builtiz?'}</h2>
      <p className={css.intro}>Bring a rough idea, a favorite format or a photo you have already used.</p>
      <div className={css.gallery}>
        {features.map((feature) => (
          <article key={feature.art}>
            <Image src={`/brand/story/${feature.art}.svg`} alt="" width={106} height={89} loading="eager" unoptimized />
            <div>
              <h3>{feature.title}</h3>
              <p>{feature.description}</p>
              {feature.href.startsWith('#') ? (
                <a className={css.inlineLink} href={feature.href}>{feature.label} <span aria-hidden="true">→</span></a>
              ) : (
                <Link className={css.inlineLink} href={feature.href}>{feature.label} <span aria-hidden="true">→</span></Link>
              )}
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}

/** Only networks available on the public site appear in the navigator. Account types and text counts come from the network guides. */
export function NetworkExplorer({ assistant, guide = !!assistant }: StoryProps = {}) {
  const paidOpen = pricingStatus() === 'open';
  const networks = liveNetworks().map(({ network, name, line }) => {
    const page = NETWORK_PAGES[network];
    return {
      network,
      name,
      destination: page?.destination ?? name,
      details: network === 'x' && !paidOpen ? `${line} Paid checkout is not open yet.` : line,
      guideHref: `/networks/${network}${assistant ? `?assistant=${encodeURIComponent(assistant.id)}` : ''}`,
      draftHref: guide && Object.hasOwn(sampleDrafts, network) ? `#draft-${network}` : `${guide ? "/" : ""}#write-${network}`,
    };
  });
  if (!networks.length) return null;
  return <NetworkExplorerContent networks={networks} assistant={assistant} />;
}

export function PublishingJourney({ assistant, guide = !!assistant }: StoryProps = {}) {
  if (!liveNetworks().some(({ network }) => network === 'linkedin') || !liveNetworks().some(({ network }) => network === 'discord')) return null;
  return <PublishingJourneyContent assistant={assistant} guide={guide} />;
}
