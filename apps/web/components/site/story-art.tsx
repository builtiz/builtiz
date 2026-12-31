import Image from 'next/image';
import { liveNetworks } from '@/lib/site-claims';
import { NetworkIcon } from './network-icon';
import styles from './story-art.module.css';

const positions = ['bluesky', 'linkedin', 'x', 'telegram', 'discord', 'mastodon'];

/** The tiles are shortcuts into the example below. Only show networks with an example. */
export function StoryHeroArt({ drafts = false }: { drafts?: boolean }) {
  const networks = liveNetworks();
  return (
    <div className={styles.sky} role="group" aria-label="Jump to a network example">
      <svg className={styles.trail} aria-hidden="true" viewBox="0 0 600 510" fill="none">
        <path d="M75 128C88 49 289 8 457 88S653 361 482 421C294 489 101 477 58 379C14 289 89 277 92 323C95 368 20 374 -28 344" stroke="white" strokeWidth="3" strokeLinecap="round" strokeDasharray="6 10" />
      </svg>
      <Image src="/brand/story/puffin.webp" alt="" width={960} height={960} unoptimized fetchPriority="high" loading="eager" />
      {positions.map((id, index) => {
        const item = networks.find(({ network }) => network === id);
        return item ? (
          <a key={id} className={styles['sky' + (index + 1)]}
            href={`#${drafts ? 'draft' : 'network'}-${id}`}
            aria-label={`Preview the ${item.name} ${drafts ? 'draft' : 'account'}${id === 'x' ? ' (paid plan)' : ''}`}>
            <NetworkIcon network={item.network} />
          </a>
        ) : null;
      })}
    </div>
  );
}
