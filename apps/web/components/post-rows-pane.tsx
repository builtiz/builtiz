'use client';

import type { Post, SocialAccount } from '@builtiz/contracts';
import { RULES } from '@builtiz/connectors/rules';
import { useRef, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { openConnectForm } from '../lib/connect-form';
import { leavingWords, signsInOnItsPage } from '../lib/network-sign-in';
import { useLeaving } from '../lib/network-sign-in-go';
import { settleShown } from '../lib/post-actions';
import { postRows, wholeLine, type AccountRow } from '../lib/post-rows';
import { whenWithCity } from '../lib/schedule-times';
import { needsYou } from '../lib/social-accounts';
import { shownName } from '../lib/shown-name';
import { NetworkIcon } from './network-mark';
import { StateBadge } from './post-state';

/**
 * The post pane: one row per account (its network's mark, the account's name, its state in words, the reason in the
 * row, the link once posted, and the next step), the line for the whole post when it is partly posted, and "Add to
 * this post" for a chosen account that has no post yet. What each row says and offers is plain code
 * (lib/post-rows.ts `postRows`, `wholeLine`); this only shows it.
 */
export function PostRowsPane({
  posts,
  zone,
  owner,
  addable,
  busy,
  onTryAgain,
  onAdd,
  onUpdate,
}: {
  posts: Post[];
  zone: string;
  owner: string | null;
  /** Chosen accounts with no post of this draft yet. */
  addable: SocialAccount[];
  /** The id of the account a press is working on, or null. */
  busy: string | null;
  onTryAgain: (post: Post) => void;
  onAdd: (account: SocialAccount) => void;
  onUpdate: () => void;
}) {
  const now = Date.now();
  const rows = postRows(posts, { zone, now });
  const whole = wholeLine(posts);
  if (rows.length === 0 && addable.length === 0) return null;
  return (
    <section aria-label="Where this post goes" className="flex flex-col border-b">
      {whole.badge ? (
        <p className="flex flex-wrap items-center gap-2 px-4 pt-2.5 text-ink-secondary">
          <Badge variant="needs-you">{whole.badge}</Badge>
          <span>{whole.words}</span>
        </p>
      ) : null}
      <ul className="flex flex-col">
        {rows.map((row) => (
          <Row key={row.id} row={row} post={posts.find((post) => post.id === row.id)!} zone={zone} now={now} owner={owner} busy={busy !== null && busy === posts.find((post) => post.id === row.id)?.socialAccount?.id} onTryAgain={onTryAgain} onUpdate={onUpdate} />
        ))}
        {addable.map((account) => (
          <li key={account.id} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t px-4 py-2.5 text-ink-secondary first:border-t-0">
            <AccountName network={account.network} name={shownName(account)} />
            <Badge variant="needs-you">Not in this post yet</Badge>
            <Button variant="secondary" size="sm" className="pointer-coarse:h-11" aria-disabled={busy === account.id || undefined} onClick={() => (busy === account.id ? undefined : onAdd(account))}>
              {busy === account.id ? 'Adding…' : 'Add to this post'}
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function AccountName({ network, name }: { network: Post['network']; name: string }) {
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5 font-semibold text-foreground">
      <NetworkIcon network={network} className="size-3.5" />
      <span className="sr-only">{`${RULES[network].name}, `}</span>
      <span className="truncate">{name}</span>
    </span>
  );
}

function Row({ row, post, zone, now, owner, busy, onTryAgain, onUpdate }: { row: AccountRow; post: Post; zone: string; now: number; owner: string | null; busy: boolean; onTryAgain: (post: Post) => void; onUpdate: () => void }) {
  const [settling, setSettling] = useState(false);
  const going = useLeaving() && signsInOnItsPage(post.network);
  const rowRef = useRef<HTMLLIElement>(null);
  const settle = (posted: boolean) => {
    if (settling) return;
    setSettling(true);
    // The two buttons go once answered: the keyboard stays on this row, which then says what is true.
    void settleShown(post, posted, RULES[post.network].name, owner).finally(() => {
      setSettling(false);
      requestAnimationFrame(() => rowRef.current?.focus());
    });
  };
  const { line, next } = row;
  return (
    <li ref={rowRef} tabIndex={-1} data-post-id={post.id} className="flex flex-col gap-1 border-t px-4 py-2.5 text-ink-secondary outline-none first:border-t-0 focus-visible:ring-2 focus-visible:ring-ring">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <AccountName network={row.network} name={row.name} />
        {/* The first time this screen shows the post's time, so it names the city (docs/ui-copy.md rule 9). */}
        {post.state === 'scheduled' ? <Badge variant="scheduled">{`Scheduled for ${whenWithCity(Date.parse(post.publishAt), zone, now)}`}</Badge> : <StateBadge state={post.state} needsYou={needsYou(post)} />}
        {post.state === 'posted' ? <span>{whenWithCity(Date.parse(post.postedAt ?? post.publishAt), zone, now)}</span> : null}
        {post.state === 'on_hold' ? <span className="whitespace-nowrap">{whenWithCity(Date.parse(post.publishAt), zone, now)}</span> : null}
        {line.link ? (
          <a href={line.link.href} target="_blank" rel="noopener noreferrer" data-slot="quiet-link" className="rounded-sm text-primary underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center">
            {line.link.label}
            <span className="sr-only"> (opens in a new tab)</span>
          </a>
        ) : null}
      </div>
      {/* The reason sits in the row, never only on hover. */}
      {line.words ? <p className="[overflow-wrap:anywhere]">{line.words}</p> : null}
      {line.action || next ? (
        <div className="flex flex-wrap items-center gap-2">
          {line.action ? (
            <Button variant="secondary" size="sm" className="pointer-coarse:h-11" aria-disabled={going || undefined} onClick={() => openConnectForm(line.action ? line.action.accountId : null)}>
              {going ? leavingWords(post.network) : line.action.label}
            </Button>
          ) : null}
          {next?.kind === 'try_again' ? (
            <Button variant="secondary" size="sm" className="pointer-coarse:h-11" aria-disabled={busy || undefined} onClick={() => (busy ? undefined : onTryAgain(post))}>
              {busy ? 'Posting…' : next.label}
            </Button>
          ) : null}
          {next?.kind === 'settle' ? (
            <>
              <Button variant="secondary" size="sm" className="pointer-coarse:h-11" aria-disabled={settling || undefined} onClick={() => settle(true)}>
                {next.yes}
              </Button>
              <Button variant="secondary" size="sm" className="pointer-coarse:h-11" aria-disabled={settling || undefined} onClick={() => settle(false)}>
                {next.no}
              </Button>
            </>
          ) : null}
          {next?.kind === 'update' ? (
            <Button variant="secondary" size="sm" className="pointer-coarse:h-11" onClick={onUpdate}>
              {next.label}
            </Button>
          ) : null}
        </div>
      ) : null}
      {row.note ? <p className="text-xs">{row.note}</p> : null}
    </li>
  );
}
