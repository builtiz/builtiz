'use client';

import { useSyncExternalStore } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { ArrowRight } from 'lucide-react';
import { NetworkIcon } from '@/components/site/network-icon';
import type { ShownNetworkPage } from '@/lib/site-networks';
import css from './network-story.module.css';
import directory from './directory.module.css';

type Example = Pick<ShownNetworkPage, 'slug' | 'name' | 'destination' | 'example' | 'counts' | 'line'>;
const hash = () => window.location.hash;
const noHash = () => null;

function selectNetwork(slug: Example['slug']) {
  // Keep the link shareable without jumping the page or adding a history entry for every choice.
  const oldURL = window.location.href;
  window.history.replaceState(null, '', `#network-${slug}`);
  window.dispatchEvent(new HashChangeEvent('hashchange', { oldURL, newURL: window.location.href }));
}

function subscribeToHash(listener: () => void) {
  window.addEventListener('hashchange', listener);
  window.addEventListener('popstate', listener);
  return () => {
    window.removeEventListener('hashchange', listener);
    window.removeEventListener('popstate', listener);
  };
}

export function DirectoryExample({ pages }: { pages: Example[] }) {
  const currentHash = useSyncExternalStore(subscribeToHash, hash, noHash);
  const page = pages.find(({ slug }) => currentHash === `#network-${slug}`) ?? pages[0];
  if (!page) return null;
  return (
    <section className={css.sampleSection} data-guide-network={page.slug} id="examples" aria-labelledby="example-title">
      <h2 className={css.storyHeading} id="example-title">Find the right format for each network</h2>
      <p className={css.sampleIntro}>{currentHash === null ? 'Open a setup guide to see a sample post and its limits.' : 'Choose a destination to see a sample post and its limits.'}</p>
      <div className={css.sampleChoices} role="group" aria-label="Choose a network example">
        {pages.map(({ slug, name }) => {
          const label = <><NetworkIcon network={slug} className="size-5 shrink-0" />{name}</>;
          return currentHash === null ? (
            <a key={slug} data-guide-network={slug} id={`network-${slug}`} href={`/networks/${slug}`}>{label}</a>
          ) : (
            <button key={slug} data-guide-network={slug} id={`network-${slug}`} type="button" aria-pressed={slug === page.slug} aria-controls="sample-post" onClick={() => selectNetwork(slug)}>
              {label}
            </button>
          );
        })}
      </div>
      <div className={directory.examplePair}>
        <div className={directory.source}>
          <Image src="/brand/story/draft.svg" width={96} height={96} alt="" unoptimized />
          <h3>Start with one idea</h3>
          <p>Invite people to a free photo walk this Saturday morning. Meet outside the library and bring a phone.</p>
          <div className={directory.sourceArrow}><span>Adapt it for {page.name}</span><ArrowRight size={20} aria-hidden="true" /></div>
          <p className={directory.whyVersion}>{page.line}</p>
        </div>
        <div className={css.samplePanel} id="sample-post">
          <div className={css.sampleCard}>
            <div aria-live="polite" key={page.slug} className={directory.sampleContent}>
              <div className={css.sampleHead}>
                <NetworkIcon network={page.slug} className="size-9 shrink-0" />
                <span><strong>{page.name}</strong><small>{page.destination}</small></span>
                <span className={css.sampleTag}>Sample</span>
              </div>
              <p className={css.sampleDetail}>{page.example.format}</p>
              {page.example.title ? <p className={css.sampleTitle}>{page.example.title}</p> : null}
              <blockquote className={css.sampleText}>{page.example.text}</blockquote>
              {page.example.details ? <p className={css.sampleDetail}>{page.example.details}</p> : null}
              <p className="mt-2 font-semibold">{page.counts}</p>
            </div>
            <div className={css.sampleFooter}>
              <Link className={css.link} href={`/#write-${page.slug}`}>Try your own words <ArrowRight size={16} aria-hidden="true" /></Link>
              <Link className={css.link} href={`/networks/${page.slug}`}>{page.name} setup guide</Link>
            </div>
            <p className={css.sampleDetail}>Example only. Nothing is saved or posted.</p>
          </div>
        </div>
      </div>
    </section>
  );
}
