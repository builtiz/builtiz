'use client';

import Image from 'next/image';
import Link from 'next/link';
import { useState, useSyncExternalStore } from 'react';
import type { Network } from '@builtiz/connectors/rules';
import type { GuidePair } from '@/lib/guide-pairs';
import { AssistantLogo } from '@/components/assistant-logo';
import { NetworkIcon } from './network-icon';
import css from './story-sections.module.css';

export type StoryAssistant = { id: string; name: string };

type NetworkChoice = {
  network: Network;
  name: string;
  destination: string;
  details: string;
  guideHref: string;
  draftHref: string;
};

function subscribeToFragment(listener: () => void) {
  window.addEventListener('hashchange', listener);
  window.addEventListener('popstate', listener);
  return () => {
    window.removeEventListener('hashchange', listener);
    window.removeEventListener('popstate', listener);
  };
}

const fragment = () => window.location.hash;
const noFragment = () => '';

function BuiltizIcon({ size = 44 }: { size?: number }) {
  return <Image src="/brand/icon.svg" alt="" width={size} height={size} unoptimized />;
}

/** The selection can also be opened by links on the hero. No user data or real social account is read. */
export function NetworkExplorerContent({ networks, assistant }: { networks: NetworkChoice[]; assistant?: StoryAssistant }) {
  const hash = useSyncExternalStore(subscribeToFragment, fragment, noFragment);
  const [choice, setChoice] = useState<{ network: Network; hash: string } | null>(null);
  const fromHash = networks.find(({ network, draftHref }) => hash === `#network-${network}` || hash === draftHref);
  const linkedChoice = choice && (!fromHash || choice.hash === hash) && networks.find(({ network }) => network === choice.network);
  const active = linkedChoice || fromHash || networks.find(({ network }) => network === 'linkedin') || networks[0]!;
  // Use the circular diagram for the six or fewer live networks. When more open, a grid keeps every label readable.
  const circular = networks.length <= 6;
  const display = [
    ...networks.filter(({ network }) => network === 'linkedin'),
    ...networks.filter(({ network }) => network === 'bluesky'),
    ...networks.filter(({ network }) => network === 'discord'),
    ...networks.filter(({ network }) => network === 'mastodon'),
    ...networks.filter(({ network }) => network === 'telegram'),
    ...networks.filter(({ network }) => !['linkedin', 'bluesky', 'discord', 'mastodon', 'telegram'].includes(network)),
  ];
  const points = display.map((_, index) => {
    const angle = index * 2 * Math.PI / display.length;
    return { x: 250 + Math.sin(angle) * 177, y: 224 - Math.cos(angle) * 177 };
  });
  return (
    <section className={css.mapBand} id="networks" aria-labelledby="networks-title">
      <div className={css.mapLayout}>
        <header className={css.mapCopy}>
          <h2 className={css.heading} id="networks-title">Where can your posts go?</h2>
          <p>Connect your accounts once in Builtiz. Pick a destination to see what you will need.</p>
        </header>
        <div className={css.netDetail} aria-live="polite" aria-atomic="true">
          <div className={css.networkIdentity}>
            <NetworkIcon network={active.network} className="size-10" />
            <div>
              <h3>{active.name}</h3>
              <span>{active.destination}</span>
            </div>
          </div>
          <p>{active.details}</p>
          <div className={css.links}>
            <Link className={css.inlineLink} href={active.guideHref}>Setup guide <span aria-hidden="true">→</span></Link>
            <Link className={css.inlineLink} href={`${active.guideHref}#try-sample`}>Try {active.name} <span aria-hidden="true">→</span></Link>
            <a className={css.inlineLink} href={active.draftHref}>See draft <span aria-hidden="true">↑</span></a>
          </div>
        </div>
        <div className={circular ? css.diagram : css.networkGrid} role="group" aria-label="Choose an account type">
          {circular && (
            <svg className={css.tracks} aria-hidden="true" viewBox="0 0 500 448" fill="none">
              <circle cx="250" cy="224" r="177" stroke="white" strokeWidth="2" strokeDasharray="6 6" />
              <circle cx="250" cy="224" r="102" stroke="white" strokeWidth="2" />
              {points.map(({ x, y }, index) => <path key={index} d={`M250 224L${x} ${y}`} stroke="white" strokeWidth="3" />)}
            </svg>
          )}
          {circular && (
            <div className={css.centerMarks} aria-hidden="true">
              {assistant && <><AssistantLogo id={assistant.id} size="directory" /><span>+</span></>}
              <BuiltizIcon />
            </div>
          )}
          {display.map(({ network, name }, index) => (
            <button
              type="button"
              key={network}
              id={`network-${network}`}
              aria-pressed={active.network === network}
              onClick={() => setChoice({ network, hash })}
              className={css.destination}
              style={circular ? { left: `${points[index]!.x / 5}%`, top: `${points[index]!.y / 448 * 100}%` } : undefined}
            >
              <NetworkIcon network={network} className="size-7" />
              {name}
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}

const stages = [
  {
    title: 'Review the draft',
    detail: 'Check the text in Approvals.',
    when: 'Saved in Approvals · No time set',
    linkedin: 'Draft',
    discord: 'Draft',
    help: 'Read both versions before choosing a time. Neither has been scheduled.',
    next: 'Preview a schedule',
  },
  {
    title: 'Choose a time',
    detail: 'Check the date and accounts in Calendar.',
    when: 'Tuesday · 9 am in New York',
    linkedin: 'Scheduled',
    discord: 'Scheduled',
    help: 'Both versions are in Calendar. You can change the time or unschedule them until posting starts.',
    next: 'See delivery results',
  },
  {
    title: 'Check each delivery',
    detail: 'See what posted and what needs attention.',
    when: 'Tuesday · 9:02 am in New York',
    linkedin: 'Posted',
    discord: 'Check delivery',
    help: 'LinkedIn confirmed delivery. Discord hasn’t confirmed yet. Check the channel before retrying to avoid a duplicate.',
    next: 'Start again',
  },
] as const;

export function PublishingJourneyContent({ assistant, guide, pair }: { assistant?: StoryAssistant; guide: boolean; pair?: GuidePair }) {
  const [step, setStep] = useState(0);
  const current = stages[step]!;
  return (
    <section className={css.journey} id="journey" aria-labelledby="journey-title">
      <div className={css.storyLayout}>
        <div>
          <h2 id="journey-title" className={css.heading}>{guide ? `What happens after you close ${assistant?.name ?? 'the chat'}?` : 'From draft to delivery'}</h2>
          <p className={css.journeyIntro}>A saved draft waits for you. Once you schedule it, Builtiz handles each account separately. {pair ? <>Follow the example from {pair.brand}.</> : 'Follow this sample release.'}</p>
          <div className={css.stageChoice} role="group" aria-label="Explore a sample post">
            {stages.map((stage, index) => (
              <button key={stage.title} type="button" aria-pressed={step === index} onClick={() => setStep(index)}>
                <span className={css.stageNumber} aria-hidden="true">{index + 1}</span>
                <span><strong>{stage.title}</strong><small>{stage.detail}</small></span>
              </button>
            ))}
          </div>
        </div>
        <div className={css.sampleBox}>
          <header className={css.sampleHead}>
            <span><BuiltizIcon size={29} /> Builtiz</span>
            <small>Interactive example</small>
          </header>
          <div aria-live="polite" aria-atomic="true">
            <h3>{pair?.storyTitle ?? 'Dark mode release'}</h3>
            <p className={css.dateTime}>{pair && step === 1 ? pair.schedule : pair && step === 2 ? pair.delivered : current.when}</p>
            <div className={css.sampleChannel}>
              <div className={css.channelName}><NetworkIcon network={pair?.first.network ?? 'linkedin'} className="size-5" /> {pair?.first.name ?? 'LinkedIn'} <span className={css.state} data-step={step}>{current.linkedin}</span></div>
              <p>{pair?.first.text ?? 'For early starts and late edits, we have added dark mode to our writing app.'}</p>
            </div>
            <div className={css.sampleChannel}>
              <div className={css.channelName}><NetworkIcon network={pair?.second.network ?? 'discord'} className="size-5" /> {pair?.second.name ?? 'Discord'} <span className={css.state} data-step={step}>{current.discord}</span></div>
              <p>{pair?.second.text ?? 'Dark mode is here for our writers. What do you think of the contrast?'}</p>
            </div>
            <p className={css.explain}>{pair && step === 2 ? `${pair.first.name} confirmed delivery. Check ${pair.second.name} before trying again so you don’t post twice.` : current.help}</p>
            {step === 2 ? (
              <details className="mt-2 text-body">
                <summary className="cursor-pointer py-3 font-semibold underline underline-offset-4">What if I find the post?</summary>
                <p>Don’t send the post again. If Builtiz still shows an uncertain result, <Link href="/support#before-writing" className="underline">contact support</Link> with the network name and scheduled time.</p>
              </details>
            ) : null}
          </div>
          <button className={css.nextScene} type="button" onClick={() => setStep((step + 1) % stages.length)}>{current.next} <span aria-hidden="true">{step === 2 ? '↺' : '→'}</span></button>
        </div>
      </div>
    </section>
  );
}
