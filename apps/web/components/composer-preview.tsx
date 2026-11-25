'use client';

import type { SocialAccount, SocialNetwork } from '@builtiz/contracts';
import { RULES, type PostNetwork } from '@builtiz/connectors/rules';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { cardLink } from '../lib/link-card';
import { previewOf } from '../lib/network-words';
import { useLinkPreview } from '../lib/use-link-preview';
import type { RailNetwork } from '../lib/network-rail';
import { markedParts } from '../lib/posted-text';
import { shownName } from '../lib/shown-name';
import { AccountPicture } from './account-picture';
import { NetworkIcon } from './network-mark';

export interface PreviewItem {
  key: string;
  network: PostNetwork;
  account: Pick<SocialAccount, 'handle' | 'name' | 'avatarUrl'> | null;
  /** The words this network posts (its own, else the shared words; once posted, the words that went). */
  words: string;
}

/** Words as a network shows them: links and hashtags marked, as in the editor. */
function Marked({ text }: { text: string }) {
  return (
    <>
      {markedParts(text).map((part, index) =>
        part.mark ? (
          <span key={index} className={part.mark === 'link' ? 'text-primary underline underline-offset-2' : 'text-primary'}>
            {part.text}
          </span>
        ) : (
          part.text
        ),
      )}
    </>
  );
}

/**
 * The post as one network shows it in a feed: the account's name and picture, then its words: LinkedIn's "…see
 * more" fold after about 210 characters, Bluesky's cut at 300 (words past it are marked, since Bluesky never shows
 * them). The rules are plain code (lib/network-words.ts `previewOf`). `extra`: stage B's link card goes here.
 */
export function PreviewCard({ item, extra }: { item: PreviewItem; extra?: ReactNode }) {
  const preview = previewOf(item.network, item.words);
  const network = RULES[item.network].name;
  return (
    <article aria-label={`${network} preview`} className="flex min-w-0 gap-3 rounded-[10px] border bg-card p-3">
      <AccountPicture network={item.network} avatarUrl={item.account?.avatarUrl} size="row" />
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <p className="flex min-w-0 flex-col leading-tight">
          <span className="truncate font-semibold text-foreground">{item.account ? shownName(item.account) : network}</span>
          <span className="text-xs text-muted-foreground">{network}</span>
        </p>
        {item.words.trim() === '' ? (
          <p className="text-muted-foreground">The words show here as you write.</p>
        ) : (
          <p className="whitespace-pre-wrap text-foreground [overflow-wrap:break-word]">
            <Marked text={preview.shown} />
            {preview.folded ? <span className="text-ink-secondary">…see more</span> : null}
            {preview.cut ? (
              <>
                <span className="sr-only">{` Over the ${network} limit, not posted: `}</span>
                <span className="rounded-xs bg-not-posted text-not-posted-foreground line-through">{preview.cut}</span>
              </>
            ) : null}
          </p>
        )}
        {extra}
      </div>
    </article>
  );
}

/**
 * The card a network shows under the first link in its words: picture, site and title, read once typing has
 * stopped and kept per address (lib/link-card.ts). Nothing while there is no card, or none yet.
 */
export function LinkCard({ network, words }: { network: PostNetwork; words: string }) {
  const card = useLinkPreview(cardLink(network, words));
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

/**
 * The rail's Preview: one chosen network at a time, picked from a strip of their marks ("All 2" shows them side by
 * side), as on a phone or on a computer. A network left out says why, with its fixes, over its preview.
 * `extra(network)`: stage B's link card.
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
  extra?: (network: PostNetwork) => ReactNode;
  /** One network connected: no strip, the network is named above. */
  solo?: boolean;
}) {
  const [frame, setFrame] = useState<Frame>('computer');
  const nets = rail.filter((one) => one.on > 0 && items.some((item) => item.network === one.network));
  const first = (network: SocialNetwork) => items.find((item) => item.network === network)!;
  if (nets.length === 0) {
    return (
      <div className="flex flex-col items-center gap-3 px-6 py-12 text-center text-ink-secondary">
        <p>{solo ? 'Choose an account above to see how this post looks there.' : 'Choose where this posts to see how it looks there.'}</p>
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
  const frameSwitch = (
    <div role="group" aria-label="Show it as on" className="inline-flex h-8 items-center rounded-lg bg-muted p-[3px]">
      {(['phone', 'computer'] as const).map((value) => (
        <button
          key={value}
          type="button"
          aria-pressed={frame === value}
          onClick={() => setFrame(value)}
          className="h-full rounded-md px-2.5 text-xs font-semibold text-ink-secondary outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring aria-pressed:bg-card aria-pressed:text-foreground aria-pressed:shadow-card pointer-coarse:min-h-11"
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
                {`All ${nets.length}`}
              </Button>
            ) : null}
            {nets.map((one) => {
              const on = !all && one.network === current.network;
              const red = !!one.problem?.leftOut;
              return (
                <button
                  key={one.network}
                  type="button"
                  aria-pressed={on}
                  aria-label={`${RULES[one.network].name}: ${one.state}`}
                  title={`${RULES[one.network].name} · ${one.state}`}
                  onClick={() => onShow(one.network)}
                  className={`relative flex size-9 items-center justify-center rounded-[10px] outline-none hover:bg-card hover:ring-1 hover:ring-input-edge focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:size-11 ${on ? 'bg-card ring-[1.5px] ring-foreground' : ''}`}
                >
                  <NetworkIcon network={one.network} className="size-6" />
                  {red ? (
                    <span aria-hidden="true" className="absolute top-0.5 right-0.5 flex size-3.5 items-center justify-center rounded-full border border-card bg-not-posted-foreground text-xs leading-none font-bold text-primary-foreground">
                      !
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>
        )}
        {all ? null : <span className="ml-auto flex flex-none py-0.5 pl-2">{frameSwitch}</span>}
      </div>
      <div className="bg-background">
        {all ? (
          <div className="flex flex-col gap-3 px-4 pt-3 pb-6">
            {nets.map((one) => (
              <section key={one.network} aria-label={RULES[one.network].name} className="flex flex-col gap-1">
                <button type="button" onClick={() => onShow(one.network)} className="flex h-7 w-full items-center gap-2 rounded-lg px-1 text-left text-xs outline-none hover:bg-card focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:h-11" aria-label={`${RULES[one.network].name}: show it larger`}>
                  <NetworkIcon network={one.network} className="size-4" />
                  <span className="font-semibold text-ink-secondary">{RULES[one.network].name}</span>
                  <State one={one} />
                </button>
                <PreviewCard item={first(one.network)} extra={extra?.(one.network)} />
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
            {current.problem?.leftOut ? <div className="mb-2 rounded-[10px] border border-not-posted bg-not-posted/50 px-3 py-2">{problem(current)}</div> : null}
            <div className={frame === 'phone' ? 'rounded-[30px] border-[7px] border-foreground bg-card px-1.5 pt-2 pb-3' : ''}>
              {frame === 'phone' ? <div aria-hidden="true" className="mx-auto mb-2 h-1 w-12 rounded-full bg-accent" /> : null}
              <PreviewCard item={first(current.network)} extra={extra?.(current.network)} />
            </div>
            <p className="mt-4 text-xs text-muted-foreground">{`This looks close to ${RULES[current.network].name}. It is not ${RULES[current.network].name}'s own screen.`}</p>
          </div>
        )}
      </div>
    </div>
  );
}

/** "288 left", or the reason it is left out in red. */
function State({ one }: { one: RailNetwork<SocialAccount> }) {
  const red = !!one.problem;
  return <span className={`ml-auto flex-none ${red ? 'font-medium text-not-posted-foreground' : 'text-muted-foreground'}`}>{one.tag ?? `${one.left.toLocaleString('en-US')} left`}</span>;
}
