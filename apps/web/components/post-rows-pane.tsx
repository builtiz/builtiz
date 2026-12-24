'use client';

import type { Post, SocialAccount } from '@builtiz/contracts';
import { RULES } from '@builtiz/connectors/rules';
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { deliverySupportHref, deliverySupportReference } from '@/lib/support-message';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { openConnectForm } from '../lib/connect-form';
import { leavingWords, signsInOnItsPage } from '../lib/network-sign-in';
import { useLeaving } from '../lib/network-sign-in-go';
import { postAsPlannedShown, settleShown } from '../lib/post-actions';
import { addRow, allAlike, couldStillAppear, postRows, writeSummary, type AccountRow } from '../lib/post-rows';
import { whenWithCity } from '../lib/schedule-times';
import { needsYou } from '../lib/social-accounts';
import { shownName } from '../lib/shown-name';
import { NetworkIcon, NetworkMarks } from './network-mark';
import { StateBadge } from './post-state';
import { scheduledByAlike, scheduledByLine } from '@/lib/assistants';
import { deliveryRowLine } from '@/lib/delivery-row';

/**
 * The post pane: one row per account (its network's mark, the account's name, its state in words, the reason in the
 * row, the link once posted, and the next step), the line for the whole post when it is partly posted, and "Post now
 * on …" or "Schedule on …" for a chosen account that has no post yet. What each row says and offers is plain code
 * (lib/post-rows.ts `postRows`, `writeSummary`, `addRow`); this only shows it. A waiting row with edits says so; the
 * composer's one Update post acts for every account.
 */
export function PostRowsPane({
  posts,
  accounts,
  zone,
  owner,
  addable,
  busy,
  onTryAgain,
  onAdd,
  wide = '',
}: {
  posts: Post[];
  accounts: readonly SocialAccount[];
  zone: string;
  owner: string | null;
  /** Chosen accounts with no post of this draft yet. */
  addable: SocialAccount[];
  /** The id of the account a press is working on, or null. */
  busy: string | null;
  onTryAgain: (post: Post) => void;
  onAdd: (account: SocialAccount) => void;
  /** Classes that widen the rows with the words when a preview sits beside them, so they keep one left edge. */
  wide?: string;
  /** No longer used: the rows have no Update post of their own (the composer's main button acts). */
  onUpdate?: () => void;
}) {
  const now = Date.now();
  const rows = postRows(posts, { zone, now });
  const whole = writeSummary(posts);
  const sectionRef = useRef<HTMLElement>(null);
  // After a press on an account's row ("Post now on …", "Schedule on …", "Try again") the row is replaced by the
  // account's new post: the keyboard goes to that row, unless the person has gone elsewhere meanwhile.
  const pressed = useRef<string | null>(null);
  useEffect(() => {
    if (busy !== null) {
      pressed.current = busy;
      return;
    }
    const account = pressed.current;
    pressed.current = null;
    if (!account) return;
    requestAnimationFrame(() => {
      const active = document.activeElement;
      if (active && active !== document.body && active.isConnected) return;
      // Its own row, or the one line the rows folded into once every account waits alike.
      (sectionRef.current?.querySelector<HTMLElement>(`[data-account-id="${CSS.escape(account)}"]`) ?? sectionRef.current?.querySelector<HTMLElement>('[data-rows-line]'))?.focus();
    });
  }, [busy, posts]);
  if (rows.length === 0 && addable.length === 0) return null;
  // Every account waiting alike: one line, the state and the accounts' marks (lib/post-rows.ts `allAlike`).
  if (allAlike(rows, addable.length)) {
    return (
      <section ref={sectionRef} aria-label="Where this post goes" className="border-b">
        <p tabIndex={-1} data-rows-line className={`mx-auto flex w-full max-w-column flex-wrap items-center gap-x-3 gap-y-1.5 px-5 py-2.5 sm:px-8 ${wide}`}>
          <StateBadge state={posts[0]!.state} needsYou={needsYou(posts[0]!)} />
          <NetworkMarks posts={posts} max={4} named />
          {scheduledByLine(posts) ? <span className="max-w-full truncate text-ink-secondary">{scheduledByLine(posts)}</span> : null}
        </p>
      </section>
    );
  }
  return (
    <section ref={sectionRef} aria-label="Where this post goes" className="border-b">
      <div className={`mx-auto flex w-full max-w-column flex-col px-5 sm:px-8 ${wide}`}>
      {whole.badge ? (
        <p className="flex flex-wrap items-center gap-2 pt-2.5 text-ink-secondary">
          <Badge variant="needs-you">{whole.badge}</Badge>
          <span>{whole.words}</span>
        </p>
      ) : null}
      {/* Who scheduled it, once for the whole post. */}
      {scheduledByAlike(posts) && scheduledByLine(posts) ? <p className="max-w-full truncate pt-2.5 text-ink-secondary">{scheduledByLine(posts)}</p> : null}
      <ul className="flex flex-col">
        {rows.map((row, index) => {
          const post = posts[index]!;
          return (
            <Row key={row.id} row={row} post={post} accounts={accounts} byHere={!scheduledByAlike(posts)} zone={zone} now={now} owner={owner} busy={busy !== null && busy === post.socialAccount?.id} onTryAgain={onTryAgain} />
          );
        })}
        {addable.map((account) => {
          const add = addRow(posts, account.network, now);
          return (
            <li key={account.id} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t py-2.5 text-ink-secondary first:border-t-0">
              <AccountName network={account.network} name={shownName(account)} />
              <Badge variant="needs-you">{add.words}</Badge>
              <Button variant="secondary" size="sm" className="pointer-coarse:h-11" aria-disabled={busy === account.id || undefined} onClick={() => (busy === account.id ? undefined : onAdd(account))}>
                {busy === account.id ? add.busy : add.label}
                <span className="sr-only">{`, ${shownName(account)}`}</span>
              </Button>
            </li>
          );
        })}
      </ul>
      </div>
    </section>
  );
}

function AccountName({ network, name }: { network: Post['network']; name: string }) {
  return (
    <span className="inline-flex min-w-0 max-w-full items-start gap-1.5 font-semibold text-foreground">
      <NetworkIcon network={network} className="mt-0.5 size-3.5" />
      <span className="sr-only">{`${RULES[network].name}, `}</span>
      <span className="[overflow-wrap:anywhere]">{name}</span>
    </span>
  );
}

function Row({ row, post, accounts, byHere, zone, now, owner, busy, onTryAgain }: { row: AccountRow; post: Post; accounts: readonly SocialAccount[]; byHere: boolean; zone: string; now: number; owner: string | null; busy: boolean; onTryAgain: (post: Post) => void }) {
  const [settling, setSettling] = useState(false);
  const [copyResult, setCopyResult] = useState<'copied' | 'unavailable' | null>(null);
  const answering = useRef(false);
  const going = useLeaving() && signsInOnItsPage(post.network);
  const rowRef = useRef<HTMLLIElement>(null);
  const settle = (posted: boolean) => {
    if (answering.current) return;
    answering.current = true;
    setSettling(true);
    // The two buttons go once answered: the keyboard stays on this row, which then says what is true.
    void settleShown(post, posted, RULES[post.network].name, owner).finally(() => {
      answering.current = false;
      setSettling(false);
      requestAnimationFrame(() => {
        if (!document.activeElement || document.activeElement === document.body) rowRef.current?.focus();
      });
    });
  };
  const asPlanned = () => {
    if (answering.current) return;
    answering.current = true;
    setSettling(true);
    // Once it worked the button goes: the keyboard stays on this row, which then says Scheduled, or on the rows'
    // one line when the rows fold into it, or on the bar that says Scheduled when the rows only repeated it and are
    // gone (found by pressing it in a browser: the keyboard was left on nothing). Refused, the keyboard stays on the button; if the post was read again and
    // the button went with it (its time passed), on this row, never nowhere.
    const section = rowRef.current?.closest('section');
    const toRow = () => (rowRef.current?.isConnected ? rowRef.current : (section?.isConnected ? section.querySelector<HTMLElement>('[data-rows-line]') : null) ?? document.querySelector<HTMLElement>('[data-compose-bar][data-settled]'))?.focus();
    void postAsPlannedShown(post, owner)
      .catch(() => false)
      .then((worked) => {
        answering.current = false;
        setSettling(false);
        requestAnimationFrame(() => {
          const lost = !document.activeElement || document.activeElement === document.body || !document.activeElement.isConnected;
          if (worked || lost) toRow();
        });
      });
  };
  const line = deliveryRowLine(post, row.line, accounts);
  const { next } = row;
  const help = deliverySupportHref(post);
  const reference = deliverySupportReference(post);
  const copyReference = async () => {
    if (!reference) return;
    try {
      await navigator.clipboard.writeText(reference);
      setCopyResult('copied');
    } catch {
      setCopyResult('unavailable');
    }
  };
  // Said after each button's label, for screen readers: two accounts can offer the same button.
  const whose = <span className="sr-only">{`, ${row.name}`}</span>;
  return (
    // Focus shows as the page's own outline (docs/design-system.md), as everywhere.
    <li ref={rowRef} tabIndex={-1} data-post-id={post.id} data-account-id={post.socialAccount?.id} className="flex flex-col gap-1 border-t py-2.5 text-ink-secondary first:border-t-0">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <AccountName network={row.network} name={row.name} />
        {couldStillAppear(post) || (post.network === 'discord' && post.state === 'checking')
          ? <Badge variant="needs-you">Needs a check</Badge>
          : <StateBadge state={post.state} needsYou={needsYou(post)} />}
        {/* Who scheduled this account's post, when the post's accounts differ (the person one, an assistant another). */}
        {byHere && scheduledByLine([post]) ? <span className="max-w-full truncate">{scheduledByLine([post])}</span> : null}
        {/* The composer's fields show the first waiting post's time; a row shows its own only when it differs. */}
        {row.ownTime ? <span className="whitespace-nowrap">{whenWithCity(Date.parse(post.publishAt), zone, now)}</span> : null}
        {row.edited ? <Badge variant="needs-you">Edited · post not updated</Badge> : null}
        {/* The API uses postedAt for both a provider result and the time someone marked it posted. */}
        {post.state === 'posted' && post.postedAt ? (
          <span>Recorded <time dateTime={post.postedAt}>{whenWithCity(Date.parse(post.postedAt), zone, now)}</time></span>
        ) : null}
        {post.state === 'on_hold' ? <span className="whitespace-nowrap">{whenWithCity(Date.parse(post.publishAt), zone, now)}</span> : null}
        {line.link ? (
          <a href={line.link.href} target="_blank" rel="noopener noreferrer" data-slot="quiet-link" className="rounded-sm text-link underline-offset-2 underline pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center">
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
              {whose}
            </Button>
          ) : null}
          {next?.kind === 'try_again' ? (
            <Button variant="secondary" size="sm" className="pointer-coarse:h-11" aria-disabled={busy || undefined} onClick={() => (busy ? undefined : onTryAgain(post))}>
              {busy ? 'Posting…' : couldStillAppear(post) ? 'Review before posting' : next.label}
              {whose}
            </Button>
          ) : null}
          {next?.kind === 'as_planned' ? (
            <Button variant="secondary" size="sm" className="pointer-coarse:h-11" aria-disabled={settling || undefined} onClick={asPlanned}>
              {settling ? 'Scheduling…' : next.label}
              {whose}
            </Button>
          ) : null}
          {next?.kind === 'settle' ? (
            <>
              <Button variant="secondary" size="sm" className="pointer-coarse:h-11" aria-disabled={settling || undefined} onClick={() => settle(true)}>
                {next.yes}
                {whose}
              </Button>
              <Button variant="secondary" size="sm" className="pointer-coarse:h-11" aria-disabled={settling || undefined} onClick={() => settle(false)}>
                {next.no}
                {whose}
              </Button>
            </>
          ) : null}
        </div>
      ) : null}
      {help ? (
        <div className="flex flex-wrap items-center gap-x-4">
          <Link href={help} prefetch={false} data-slot="quiet-link" className="inline-flex min-w-0 items-center rounded-sm text-link underline underline-offset-2 pointer-coarse:min-h-11">
            Contact Builtiz support<span className="sr-only"> about this post on {RULES[post.network].name}{whose}</span>
          </Link>
          {reference ? (
            <Button variant="ghost" size="sm" className="pointer-coarse:h-11" onClick={() => void copyReference()}>
              Copy reference{whose}
            </Button>
          ) : null}
          <p role="status" className="basis-full empty:hidden">{copyResult === 'copied' ? 'Reference copied.' : copyResult === 'unavailable' ? 'The support form has the reference.' : null}</p>
        </div>
      ) : null}
      {row.note ? <p className="text-xs">{row.note}</p> : null}
    </li>
  );
}
