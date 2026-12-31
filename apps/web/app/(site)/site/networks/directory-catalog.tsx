'use client';

import { useState, useSyncExternalStore } from 'react';
import Link from 'next/link';
import { ArrowRight, SlidersHorizontal } from 'lucide-react';
import { NetworkIcon } from '@/components/site/network-icon';
import { DEFAULT_FILTERS, matchingNetworks, type DirectoryCard, type DirectoryFilters } from './directory-filters';
import css from './network-story.module.css';
import directory from './directory.module.css';

const subscribe = () => () => {};
const client = () => true;
const server = () => false;

export function NetworkCards({ cards }: { cards: DirectoryCard[] }) {
  return (
    <ul className={css.cardList}>
      {cards.map((card) => (
        <li key={card.slug} id={`guide-${card.slug}`}>
          <Link href={card.href} prefetch={false} className={css.card} data-guide-network={card.slug}>
            <span className={css.cardTop}>
              <span className={css.cardMark}><NetworkIcon network={card.slug} className="size-7 shrink-0" /></span>
              <strong>{card.name}</strong>
            </span>
            <span className={directory.cardFacts}>
              {card.review ? <span className={directory.review}>{card.review}</span> : null}
              <span className={css.cardInfo}>{card.destination}</span>
              <span className={directory.format}>{card.formatLabel}</span>
            </span>
            <span className={directory.cardBottom}>
              {card.review ? null : <span>{card.steps}</span>}
              <span className={css.cardArrow}>{card.review ? 'Preview setup' : 'Setup guide'} <ArrowRight size={16} aria-hidden="true" /></span>
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** Give visitors a way to narrow their choices without hiding the links on the server or moving previews into the supported list. */
export function DirectoryCatalog({ cards, paidAvailable, hasPreviews }: {
  cards: DirectoryCard[];
  paidAvailable: boolean;
  hasPreviews: boolean;
}) {
  const hydrated = useSyncExternalStore(subscribe, client, server);
  const [filters, setFilters] = useState(DEFAULT_FILTERS);
  const matches = matchingNetworks(cards, filters);
  const free = matches.filter((card) => card.plan === 'free');
  const paid = matches.filter((card) => card.plan === 'paid');
  const hasFree = cards.some((card) => card.plan === 'free');
  if (!cards.length) return null;

  function update<Key extends keyof DirectoryFilters>(key: Key, value: DirectoryFilters[Key]) {
    setFilters((previous) => ({ ...previous, [key]: value }));
  }

  return (
    <section id="choose-network" className={directory.catalog} aria-labelledby="choose-network-title">
      <div className={css.sectionIntro}>
        <div>
          <h2 id="choose-network-title">Find your networks</h2>
          <p>Check which accounts and formats fit your plans, then see how to connect.</p>
        </div>
      </div>
      {hydrated ? (
        <div className={directory.filters}>
          <div className={directory.filterIntro}>
            <span><SlidersHorizontal aria-hidden="true" size={19} /> Narrow your choices</span>
            <button type="button" className={css.link} onClick={() => setFilters(DEFAULT_FILTERS)}>Clear filters</button>
          </div>
          {cards.length > 8 && (
            <input type="search" value={filters.search ?? ''} onChange={event => update('search', event.target.value)}
              aria-label="Search networks" placeholder="Search networks"
              className="mb-3 h-11 w-full rounded-xl border border-input-edge/60 bg-card px-3 text-base" />
          )}
          <div className={directory.filterFields}>
            <label>
              Account type
              <select value={filters.account} onChange={(event) => update('account', event.target.value as DirectoryFilters['account'])}>
                <option value="all">All accounts</option>
                <option value="personal">Personal profile</option>
                <option value="community">Group or channel</option>
                <option value="professional">Business or creator</option>
                <option value="video">Video channel</option>
              </select>
            </label>
            <label>
              Post format
              <select value={filters.format} onChange={(event) => update('format', event.target.value as DirectoryFilters['format'])}>
                <option value="all">All formats</option>
                <option value="text">Text post</option>
                <option value="photo">Photo post</option>
                <option value="video">Video post</option>
              </select>
            </label>
            <label>
              Builtiz plan
              <select value={filters.plan} onChange={(event) => update('plan', event.target.value as DirectoryFilters['plan'])}>
                <option value="all">All plans</option>
                <option value="free">Included on Free</option>
                <option value="paid">Paid plan required</option>
              </select>
            </label>
          </div>
          <p className={directory.resultCount} role="status">{matches.length} of {cards.length} supported {cards.length === 1 ? 'network' : 'networks'}</p>
        </div>
      ) : null}
      {matches.length === 0 ? (
        <div className={directory.empty}>
          <h3>No networks match these choices</h3>
          <p>Try a different account type, post format or plan.</p>
          <div className={css.actions}>
            <button type="button" className={css.action} onClick={() => setFilters(DEFAULT_FILTERS)}>Show all networks</button>
            {hasPreviews ? <a href="#previews" className={css.link}>See network previews</a> : null}
          </div>
        </div>
      ) : null}
      {hasFree ? (
        <section aria-labelledby="supported" className={directory.results} hidden={!free.length}>
          <h3 id="supported">Included on Free</h3>
          <NetworkCards cards={free} />
        </section>
      ) : null}
      {paid.length ? (
        <section aria-labelledby="paid" className={directory.results}>
          <div className={css.sectionIntro}>
            <div>
              <h3 id="paid">Paid plan required</h3>
              {!paidAvailable ? <p>Paid plans aren’t available yet.</p> : null}
            </div>
            <Link className={css.link} href="/pricing">Compare plans</Link>
          </div>
          <NetworkCards cards={paid} />
        </section>
      ) : null}
    </section>
  );
}
