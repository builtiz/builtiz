'use client';

import type { DraftVersions, SocialAccount, SocialNetwork } from '@builtiz/contracts';
import { ChevronDown } from 'lucide-react';
import { RULES, type PostNetwork } from '@builtiz/connectors/rules';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { cardLink } from '../lib/link-card';
import { CHOOSE_TO_PREVIEW, counters, counterWords, wordsFor, formattedFor } from '../lib/network-words';
import { useLinkPreview } from '../lib/use-link-preview';
import type { RailNetwork } from '../lib/network-rail';
import { shownName } from '../lib/shown-name';
import { NetworkIcon } from './network-mark';
import { previewFor, type PreviewItem } from './previews';
import { possessive } from '../lib/possessive';

export type { PreviewItem } from './previews';

/** A first draft can be previewed locally without a real destination or a request to a social network. */
export function ExamplePostPreview({ words }: {
  words: { text: string; versions: DraftVersions; formattedWords?: ReadonlyArray<string> };
}) {
  const examples = ['bluesky', 'linkedin'] as const;
  const [network, setNetwork] = useState<(typeof examples)[number]>('bluesky');
  const counter = counters([network], words)[0]!;
  const Preview = previewFor(network);
  return (
    <div className="flex min-w-0 flex-col gap-2 rounded-xl border bg-background/60 p-3">
      <div>
        <h2 className="text-sm font-semibold">Example preview</h2>
        <p className="mt-0.5 text-xs text-ink-secondary">See how your words fit before connecting an account.</p>
      </div>
      <div role="group" aria-label="Example network" className="grid grid-cols-2 gap-1.5">
        {examples.map((example) => (
          <Button key={example} variant="outline" size="sm" type="button" aria-pressed={network === example}
            className={`min-w-0 gap-1 px-1 pointer-coarse:h-11 ${network === example ? 'border-foreground bg-card' : ''}`}
            onClick={() => setNetwork(example)}>
            <NetworkIcon network={example} className="size-4" />
            {RULES[example].name}
          </Button>
        ))}
      </div>
      <p className={`text-xs font-medium ${counter.over > 0 ? 'text-not-posted-foreground' : 'text-ink-secondary'}`}>{counterWords(counter)}</p>
      <Preview item={{
        key: network,
        network,
        account: null,
        words: wordsFor(network, words),
        formatted: formattedFor(network, words),
      }} />
      <p className="text-xs text-ink-secondary">Example only. No account selected.</p>
    </div>
  );
}


/**
 * The card a network shows under the first link in its words: picture, site and title, read once typing has
 * stopped and kept per address (lib/link-card.ts). Nothing while there is no card, or none yet.
 */
export function LinkCard({ network, words, textMax }: { network: PostNetwork; words: string; textMax?: number | null }) {
  const card = useLinkPreview(cardLink(network, words, textMax));
  if (!card) return null;
  return (
    <div className="mt-1 overflow-hidden rounded-lg border bg-card" data-link-card>
      {card.image ? <LinkPicture key={card.image} src={card.image} /> : null}
      <div className="flex min-w-0 flex-col px-2.5 py-1.5">
        <span className="truncate text-xs text-muted-foreground">{card.site}</span>
        <span className="truncate font-medium text-foreground">{card.title}</span>
      </div>
    </div>
  );
}

/** The link card's picture, from whatever host the page names: loaded when it comes into view, sending no referrer, and gone if it fails. */
function LinkPicture({ src }: { src: string }) {
  const [failed, setFailed] = useState(false);
  const picture = useRef<HTMLImageElement>(null);
  // A picture that failed before this code ran never fires onError: look once it is on the page.
  useEffect(() => {
    const img = picture.current;
    if (img?.complete && img.naturalWidth === 0) setFailed(true);
  }, []);
  if (failed) return null;
  return <img ref={picture} src={src} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setFailed(true)} className="h-28 w-full object-cover" />;
}

type Frame = 'phone' | 'computer';
type AccountReview = {
  problems: ReadonlyMap<string, string>;
  tailored?: ReadonlySet<SocialNetwork>;
  onEdit?: (network: SocialNetwork) => void;
};

function PreviewAccounts({ items, review }: { items: PreviewItem[]; review: AccountReview }) {
  const blocked = items.filter(({ key }) => review.problems.has(key)).length;
  return (
    <details className="group min-w-0 border-b px-3">
      <summary className="flex min-h-10 cursor-pointer list-none flex-wrap items-center gap-x-2 gap-y-1 rounded-md py-2 text-xs font-semibold pointer-coarse:min-h-11 [&::-webkit-details-marker]:hidden">
        <span>Selected accounts</span>
        <span className="text-ink-secondary">{items.length}</span>
        {blocked > 0 && <span className="font-medium text-not-posted-foreground">{blocked} need{blocked === 1 ? 's' : ''} attention</span>}
        <ChevronDown aria-hidden className="ml-auto size-4 shrink-0 group-open:rotate-180" />
      </summary>
      <ul aria-label="Account versions" className="divide-y divide-border">
        {items.map((item) => {
          const { account, network } = item;
          const identity = account ? shownName(account) : RULES[network].name;
          const tailored = network !== 'test' && review.tailored?.has(network);
          const label = RULES[network].name;
          const problem = review.problems.get(item.key);
          return (
            <li key={item.key} className="min-w-0 py-2 [overflow-wrap:anywhere]">
              <div className="flex items-start gap-2">
                <NetworkIcon network={network} className="mt-0.5 size-4" />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold">{identity}</p>
                  <p className="text-xs text-ink-secondary">
                    {label}{account?.handle && account.name && account.name !== account.handle ? ` · ${account.name}` : ''}
                    {network === 'telegram' && account && !account.handle ? ' · Private' : ''}
                    {network === 'linkedin' && account && !account.handle ? ' · Personal profile' : ''}
                  </p>
                  {account?.senderName && <p className="text-xs text-ink-secondary">As {account.senderName}</p>}
                </div>
              </div>
              {review.tailored && <p className="mt-1 text-xs font-medium text-ink-secondary">{tailored ? 'Tailored words' : 'Shared words'}</p>}
              <p className="mt-1 max-h-28 overflow-auto whitespace-pre-wrap text-sm" tabIndex={item.words.length > 200 ? 0 : undefined}>
                {item.words || 'No words'}
              </p>
              {problem && <p className="mt-1 text-xs text-not-posted-foreground">{problem}</p>}
              {network !== 'test' && review.onEdit && (
                <Button type="button" variant="ghost" size="sm" className="-ml-2 mt-1 pointer-coarse:h-11"
                  aria-label={`${tailored ? 'Edit tailored words' : 'Edit shared words'} for ${identity} on ${label}`}
                  onClick={() => review.onEdit?.(network)}>
                  {tailored ? 'Edit tailored words' : 'Edit shared words'}
                </Button>
              )}
            </li>
          );
        })}
      </ul>
    </details>
  );
}

/**
 * The rail's Preview: one chosen network at a time, picked from a strip of their marks ("All" shows them side by
 * side), as on a phone or on a computer. A network left out says why, with its fixes, over its preview.
 * `extra(item)`: the files or link card for that specific account.
 */
export function PostPreviews({
  items,
  rail,
  shown,
  onShow,
  onChoose,
  problem,
  extra,
  solo,
  review,
}: {
  /** One per chosen account. */
  items: PreviewItem[];
  rail: RailNetwork<SocialAccount>[];
  /** The network shown large; 'all' for every one. */
  shown: SocialNetwork | 'all' | null;
  onShow: (network: SocialNetwork | 'all') => void;
  /** Back to Posting to, to choose where it goes. Null when there is nowhere else to choose (one network). */
  onChoose: (() => void) | null;
  /** Why a network is left out, with its fixes, over its preview. */
  problem: (one: RailNetwork<SocialAccount>) => ReactNode;
  extra?: (item: PreviewItem) => ReactNode;
  /** One network connected: no strip, the network is named above. */
  solo?: boolean;
  review?: AccountReview;
}) {
  const [frame, setFrame] = useState<Frame>('computer');
  const [previewAccounts, setPreviewAccounts] = useState<Partial<Record<SocialNetwork, string>>>({});
  // The mark under the pointer and the one with the keyboard's focus, by network: their words beside the marks, so a
  // touch or a Tab shows a mark's name and state too (a tooltip shows them only to a mouse, and would cover the next
  // mark). Kept as networks, so the words follow a state that changes and fall back when a mark goes away.
  const [hovered, setHovered] = useState<SocialNetwork | null>(null);
  const [focused, setFocused] = useState<SocialNetwork | null>(null);
  const nets = rail.filter((one) => one.on > 0 && items.some((item) => item.network === one.network));
  // A network's preview is of an account that gets the post, when one does: one left out by its own limit is not shown.
  const first = (network: SocialNetwork) => {
    const selected = items.find(item => item.network === network && item.key === previewAccounts[network]);
    if (selected) return selected;
    const out = nets.find((one) => one.network === network)?.problem?.accounts ?? [];
    return items.find((item) => item.network === network && !out.includes(item.key)) ?? items.find((item) => item.network === network)!;
  };
  if (nets.length === 0) {
    return (
      <div className="flex flex-col items-center gap-3 px-6 py-12 text-center text-ink-secondary">
        <p>{solo ? 'Choose an account above to see how this post looks there.' : CHOOSE_TO_PREVIEW}</p>
        {onChoose ? (
          <Button variant="secondary" size="sm" className="pointer-coarse:h-11" onClick={onChoose}>
            Choose in Posting to
          </Button>
        ) : null}
      </div>
    );
  }
  const all = shown === 'all' && nets.length > 1;
  const current = nets.find((one) => one.network === shown) ?? nets[0]!;
  const currentAccounts = items.filter(item => item.network === current.network);
  const accountProblem = review?.problems.get(first(current.network).key);
  const labelOf = (one: (typeof nets)[number]) => `${RULES[one.network].name}: ${one.state}`;
  // The hovered mark first, then the focused one, else the one shown.
  const pointed = nets.find((one) => one.network === hovered) ?? nets.find((one) => one.network === focused);
  const hintShown = pointed ? labelOf(pointed) : all ? null : labelOf(current);
  const frameSwitch = (
    <div role="group" aria-label="Show it as on" className="inline-flex h-8 items-center rounded-lg bg-muted p-[3px] pointer-coarse:h-12">
      {(['phone', 'computer'] as const).map((value) => (
        <button
          key={value}
          type="button"
          aria-pressed={frame === value}
          onClick={() => setFrame(value)}
          className="h-full rounded-md px-2.5 text-xs font-semibold text-ink-secondary hover:text-foreground aria-pressed:bg-card aria-pressed:text-foreground aria-pressed:shadow-card pointer-coarse:min-h-11"
        >
          {value === 'phone' ? 'Phone' : 'Computer'}
        </button>
      ))}
    </div>
  );
  return (
    <div className="flex flex-col">
      <div className="flex flex-wrap items-center gap-1 border-b px-3 py-1.5">
        {solo ? (
          <h2 className="px-1 text-xs font-semibold text-ink-secondary">Preview</h2>
        ) : (
          <div role="group" aria-label="Preview on" className="flex flex-wrap items-center gap-0.5">
            {nets.length > 1 ? (
              <Button variant="secondary" size="sm" aria-pressed={all} className="mr-1 h-7 rounded-full aria-pressed:bg-foreground aria-pressed:text-card pointer-coarse:h-11" onClick={() => onShow('all')}>
                All
              </Button>
            ) : null}
            {nets.map((one) => {
              const on = !all && one.network === current.network;
              const red = !!one.problem?.leftOut;
              const label = labelOf(one);
              return (
                <button
                  key={one.network}
                  type="button"
                  aria-pressed={on}
                  aria-label={label}
                  onClick={() => onShow(one.network)}
                  onPointerEnter={() => setHovered(one.network)}
                  onPointerLeave={() => setHovered(null)}
                  onFocus={() => setFocused(one.network)}
                  onBlur={() => setFocused(null)}
                  className={`relative flex size-9 items-center justify-center rounded-[10px] hover:bg-card hover:ring-1 hover:ring-input-edge pointer-coarse:size-11 ${on ? 'bg-card ring-[1.5px] ring-foreground' : ''}`}
                >
                  <NetworkIcon network={one.network} className="size-6" />
                  {red ? (
                    <span aria-hidden="true" className="absolute top-0.5 right-0.5 flex size-3.5 items-center justify-center rounded-full border border-card bg-not-posted-foreground text-xs leading-none font-bold text-card">
                      !
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>
        )}
        {/* Said by the marks' own names to screen readers; this is for the eyes. */}
        {solo || !hintShown ? null : (
          <span aria-hidden="true" className="order-last w-full px-1 text-xs text-ink-secondary">
            {hintShown}
          </span>
        )}
        {all ? null : <span className="ml-auto flex flex-none py-0.5 pl-2">{frameSwitch}</span>}
      </div>
      {review && <PreviewAccounts items={items} review={review} />}
      <div>
        {all ? (
          <div className="flex flex-col gap-3 px-4 pt-3 pb-6">
            {nets.map((one) => (
              <section key={one.network} aria-label={RULES[one.network].name} className="flex flex-col gap-1">
                <button type="button" onClick={() => onShow(one.network)} className="flex h-7 w-full items-center gap-2 rounded-lg px-1 text-left text-xs hover:bg-card pointer-coarse:h-11" aria-label={`${RULES[one.network].name}: show it larger`}>
                  <NetworkIcon network={one.network} className="size-4" />
                  <span className="font-semibold text-ink-secondary">{RULES[one.network].name}</span>
                  <State one={one} />
                </button>
                {one.problem?.leftOut ? <div className="rounded-[10px] border border-not-posted bg-not-posted/50 px-3 py-2">{problem(one)}</div> : null}
                <Preview item={first(one.network)} extra={extra?.(first(one.network))} />
                {items.filter(item => item.network === one.network).length > 1 ? <p className="px-1 text-xs text-ink-secondary">Open this network to preview its other accounts.</p> : null}
              </section>
            ))}
          </div>
        ) : (
          <div className={`mx-auto flex flex-col px-4 pt-3 pb-8 ${frame === 'phone' ? 'max-w-[372px]' : 'max-w-[512px]'}`}>
            <div className="flex items-center gap-2 pb-2 text-xs">
              <NetworkIcon network={current.network} className="size-4" />
              <span className="truncate font-semibold text-ink-secondary">
                {RULES[current.network].name}
                {first(current.network).account ? <span className="font-normal text-muted-foreground">{` · as ${shownName(first(current.network).account!)}`}</span> : null}
              </span>
              <State one={current} />
            </div>
            {currentAccounts.length > 1 ? (
              <label className="mb-3 grid gap-1 text-xs font-semibold text-ink-secondary">
                Preview account
                <select className="min-h-10 w-full min-w-0 rounded-lg border border-input-edge bg-card px-2 py-2 text-sm font-normal text-foreground pointer-coarse:min-h-11" value={first(current.network).key} onChange={event => setPreviewAccounts(before => ({ ...before, [current.network]: event.target.value }))}>
                  {currentAccounts.map(item => <option key={item.key} value={item.key}>{item.account ? shownName(item.account) : item.network}</option>)}
                </select>
              </label>
            ) : null}
            {accountProblem && !current.problem?.leftOut ? <p className="mb-2 rounded-lg bg-not-posted/50 px-3 py-2 text-xs text-not-posted-foreground">{accountProblem}</p> : null}
            {current.problem?.leftOut ? <div className="mb-2 rounded-[10px] border border-not-posted bg-not-posted/50 px-3 py-2">{problem(current)}</div> : null}
            <div className={frame === 'phone' ? 'rounded-[30px] border-[7px] border-foreground bg-card px-1.5 pt-2 pb-3' : ''}>
              {frame === 'phone' ? <div aria-hidden="true" className="mx-auto mb-2 h-1 w-12 rounded-full bg-accent" /> : null}
              <Preview item={first(current.network)} extra={extra?.(first(current.network))} />
            </div>
            <p className="mt-4 text-xs text-muted-foreground">{`This looks close to ${RULES[current.network].name}. It is not ${possessive(RULES[current.network].name)} own screen.`}</p>
          </div>
        )}
      </div>
    </div>
  );
}

/** A network's own preview where it has one, else the shared card. */
function Preview({ item, extra }: { item: PreviewItem; extra?: ReactNode }) {
  const Card = previewFor(item.network);
  return <Card item={item} extra={extra} />;
}

/** "288 left", or the reason it is left out in red. */
function State({ one }: { one: RailNetwork<SocialAccount> }) {
  const red = !!one.problem;
  return <span className={`ml-auto flex-none ${red ? 'font-medium text-not-posted-foreground' : 'text-muted-foreground'}`}>{one.tag ?? `${one.left.toLocaleString('en-US')} left`}</span>;
}
