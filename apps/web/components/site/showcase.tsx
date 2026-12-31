'use client';

import { useState, type ReactNode } from 'react';
import Link from 'next/link';
import { ArrowRight, CalendarClock, MessageCircle, PenLine } from 'lucide-react';
import { HOME_HERO, HOME_WORDS, PUBLISHED_RELEASE } from '@/lib/site-claims';
import { demoNetworks, DEMO_MOMENTS, type DemoMoment } from '@/lib/site-demo';
import { canPreviewSchedule, schedulePosts, setupTime, walkTime } from '@/lib/site-demo-schedule';
import { demoChannel } from '@/lib/demo-identity';
import { Button } from '@/components/ui/button';
import { NetworkIcon } from './network-icon';
import { TextLink } from './text-link';
import css from './showcase.module.css';

const scenes = [
  { id: 'event', label: 'Event', name: 'Saturday photo walk', marks: [walkTime, setupTime] },
  { id: 'launch', label: 'Release', name: 'New character checker', marks: ['free tool', 'Mastodon address'] },
  { id: 'workshop', label: 'Workshop', name: 'Printmaking workshop', marks: ['ten minutes early', 'twenty minutes early'] },
] as const;

function detail(text: string, part: string) {
  const at = text.indexOf(part);
  return at < 0 ? text : <>{text.slice(0, at)}<mark>{part}</mark>{text.slice(at + part.length)}</>;
}

export type DemoStart = { moment: DemoMoment; schedule: boolean };
export function Showcase({ begin, prelaunch, networks, hasDraft, heroArt, aiAvailable }: {
  begin: (start: DemoStart) => void;
  prelaunch: boolean;
  networks: string[];
  hasDraft: boolean;
  heroArt?: ReactNode;
  aiAvailable?: boolean;
}) {
  const [id, setId] = useState<typeof scenes[number]['id']>('event');
  const available = scenes.filter(scene => {
    const pair = DEMO_MOMENTS.find(item => item.id === scene.id)?.pair;
    return pair && pair.every(network => networks.includes(network)) && canPreviewSchedule(pair);
  });
  const scene = available.find(item => item.id === id) ?? available[0];
  const moment = DEMO_MOMENTS.find(item => item.id === scene?.id);
  if (!scene || !moment?.pair) return null;
  const posts = schedulePosts(moment.text, {}, moment.pair);
  return (
    <div className={heroArt ? css.storyLayout : css.layout}>
      <div className={css.message}>
        <h1 id="hero" tabIndex={-1}>{HOME_HERO[0]}<br /><span>{HOME_HERO[1]}</span></h1>
        <p>{HOME_WORDS.subline}</p>
        <div className={css.actions}>
          <Button size="hero" type="button" data-main="" className={css.start} onClick={() => begin({ moment, schedule: true })}>
            <CalendarClock size={19} aria-hidden="true" /> Preview schedule
          </Button>
          <button type="button" className={css.edit} onClick={() => begin({ moment, schedule: false })}>
            <PenLine size={16} aria-hidden="true" />{hasDraft ? 'Resume editing' : 'Write your own'}
          </button>
        </div>
        {aiAvailable && <div className={css.discover}>
          <a href="#example" className={css.aiLink}>
            <MessageCircle size={17} aria-hidden="true" /> Try an AI draft example
          </a>
          <a href="#try-assistants" className={css.aiLink}>Choose your assistant <span aria-hidden="true">↓</span></a>
        </div>}
        <div className={css.disclosure}>
          Nothing will be posted.{prelaunch && ' New accounts aren’t open yet.'}
          {prelaunch && PUBLISHED_RELEASE ? (
            <>{' '}<span className="whitespace-nowrap"><TextLink href="/docs/self-host">{HOME_WORDS.ownCopy}</TextLink></span></>
          ) : null}
        </div>
        <noscript>
          <p id="example" className="scroll-mt-24">
            <span id="write" className="scroll-mt-24" />
            {demoNetworks().map(({ network }) => <span key={network} id={`write-${network}`} className="scroll-mt-24" />)}
            Enable JavaScript to edit the sample posts or preview a schedule.{' '}
            <Link href="/use-cases">Read more examples</Link>
          </p>
        </noscript>
      </div>
      {heroArt && <div className={css.heroArt}>{heroArt}</div>}
      {heroArt && <div className={css.sampleIntro}>
        <h2>One idea, shaped for every audience.</h2>
        <p>See how the words change for each audience. Try the full demo to follow your own post through delivery.</p>
      </div>}
      <div className={css.stage}>
        <div className={css.tabs} role="group" aria-label="Choose an example">
          {available.map(item => <button key={item.id} type="button" aria-pressed={scene.id === item.id} onClick={() => setId(item.id)}>{item.label}</button>)}
        </div>
        <div aria-live="polite" aria-atomic="true">
          <div className={css.brief}><strong>{scene.name}</strong><span>Sample posts</span></div>
          <div className={css.stack}>
            {posts.map((post, i) => (
              <article key={post.network} className={css.post}>
                <div className={css.who}>
                  <NetworkIcon className="size-6" network={post.network} /><strong>{post.name}</strong>
                  <span>{post.network === 'discord' ? demoChannel(moment.id) : post.audience ?? 'Product updates'}</span>
                </div>
                <p>{detail(post.text, scene.marks[i]!)}</p>
              </article>
            ))}
          </div>
        </div>
        <div className={css.demoLinks}>
          <Link className={css.more} href="/tour#demo">Try the full demo <ArrowRight size={16} aria-hidden="true" /></Link>
          <Link className={css.more} href="/use-cases">More post examples <ArrowRight size={15} aria-hidden="true" /></Link>
        </div>
      </div>
    </div>
  );
}
