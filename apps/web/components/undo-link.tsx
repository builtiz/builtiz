'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { pressUndo, secretOf, UNDO_ASK, UNDO_NO_SECRET, undoWords, type UndoResult } from '@/lib/undo-link';
import { CardLoading, MainButton, SignInCard } from './sign-in/pieces';

/**
 * The page the Undo link in the email for an assistant's post due within 1 hour opens. One button; opening the page changes nothing. Works signed out,
 * on a phone. The secret is read from the address's end, which only the browser sees.
 */
export function UndoLinkScreen({ id }: { id: string }) {
  const [secret, setSecret] = useState<string | null | undefined>(undefined);
  const [result, setResult] = useState<UndoResult | null>(null);
  const [waiting, setWaiting] = useState(false);
  const card = useRef<HTMLDivElement>(null);

  useEffect(() => setSecret(secretOf(window.location.hash)), []);

  // When the card changes, the keyboard and a screen reader go to its heading, which names the sentence under it, and
  // the tab says the result.
  useEffect(() => {
    if (!result) return;
    const heading = card.current?.querySelector<HTMLElement>('h1');
    if (!heading) return;
    heading.tabIndex = -1;
    heading.setAttribute('aria-describedby', 'undo-words');
    heading.focus();
    document.title = `${undoWords(result).title} · Builtiz`;
  }, [result]);

  const press = async () => {
    if (!secret || waiting) return;
    setWaiting(true);
    setResult(await pressUndo(id, secret));
    setWaiting(false);
  };

  const frame = (title: string, body: React.ReactNode) => (
    <div ref={card} className="min-w-0 [&_h1]:focus:outline-hidden">
      <SignInCard title={title}>{body}</SignInCard>
    </div>
  );

  if (secret === undefined) {
    return frame(
      UNDO_ASK.title,
      <>
        <CardLoading />
        <noscript>
          <p className="text-body text-ink-secondary">This page needs JavaScript. You can also unschedule the post in Builtiz.</p>
          <Link href="/?view=scheduled" className="text-body text-link underline underline-offset-2">Open Scheduled</Link>
        </noscript>
      </>,
    );
  }
  const checkScheduled = (
    <Button asChild variant="secondary" size="lg" className="h-10 w-full">
      <Link href="/?view=scheduled">Open Scheduled</Link>
    </Button>
  );
  if (secret === null) {
    return frame(UNDO_NO_SECRET.title, <>
      <p className="text-body text-ink-secondary">{UNDO_NO_SECRET.words}</p>
      {checkScheduled}
      <Link href="/?view=posted" className="text-center text-body text-link underline underline-offset-2">Open Posted</Link>
    </>);
  }
  if (!result) {
    return frame(
      UNDO_ASK.title,
      <>
        <p className="text-body text-ink-secondary">{UNDO_ASK.words}</p>
        <MainButton waiting={waiting} waitingWords="Undoing…" onClick={() => void press()}>
          Undo
        </MainButton>
        <span role="status" className="sr-only">
          {waiting ? 'Undoing…' : ''}
        </span>
      </>,
    );
  }
  const shown = undoWords(result);
  return frame(
    shown.title,
    <>
      <p id="undo-words" className="text-body text-ink-secondary">
        {shown.words}
      </p>
      {shown.tryAgain ? (
        <>
          <MainButton waiting={waiting} waitingWords="Undoing…" onClick={() => void press()}>
            Try again
          </MainButton>
          <span role="status" className="sr-only">
            {waiting ? 'Undoing…' : ''}
          </span>
        </>
      ) : null}
      {result.kind === 'answered' && result.answer.outcome === 'undone' && result.answer.moved > 0 ? (
        <Button asChild variant="secondary" size="lg" className="h-10 w-full">
          <Link href="/drafts">Open Drafts</Link>
        </Button>
      ) : (
        <>
          {checkScheduled}
          {result.kind === 'answered' && result.answer.moved > 0 ? (
            <Link href="/drafts" className="text-center text-body text-link underline underline-offset-2">Open Drafts</Link>
          ) : null}
          <Link href="/?view=posted" className="text-center text-body text-link underline underline-offset-2">Open Posted</Link>
        </>
      )}
    </>,
  );
}
