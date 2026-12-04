'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { pressUndo, secretOf, UNDO_ASK, UNDO_NO_SECRET, undoWords, type UndoResult } from '@/lib/undo-link';
import { CardLoading, MainButton, SignInCard } from './sign-in/pieces';

/**
 * The page the Undo link in a Post now email opens. One button; opening the page changes nothing. Works signed out,
 * on a phone. The secret is read from the address's end, which only the browser sees.
 */
export function UndoLinkScreen({ id }: { id: string }) {
  const [secret, setSecret] = useState<string | null | undefined>(undefined);
  const [result, setResult] = useState<UndoResult | null>(null);
  const [waiting, setWaiting] = useState(false);
  const card = useRef<HTMLDivElement>(null);

  useEffect(() => setSecret(secretOf(window.location.hash)), []);

  // When the card changes, the keyboard and a screen reader go to its heading.
  useEffect(() => {
    if (!result) return;
    const heading = card.current?.querySelector<HTMLElement>('h1');
    if (!heading) return;
    heading.tabIndex = -1;
    heading.focus();
  }, [result]);

  const press = async () => {
    if (!secret || waiting) return;
    setWaiting(true);
    setResult(await pressUndo(id, secret));
    setWaiting(false);
  };

  const frame = (title: string, body: React.ReactNode) => (
    <div ref={card} className="min-w-0 [&_h1]:outline-none">
      <SignInCard title={title}>{body}</SignInCard>
    </div>
  );

  if (secret === undefined) return frame(UNDO_ASK.title, <CardLoading />);
  if (secret === null) {
    return frame(UNDO_NO_SECRET.title, <p className="text-body text-ink-secondary">{UNDO_NO_SECRET.words}</p>);
  }
  if (!result) {
    return frame(
      UNDO_ASK.title,
      <>
        <p className="text-body text-ink-secondary">{UNDO_ASK.words}</p>
        <MainButton waiting={waiting} waitingWords="Undoing…" onClick={() => void press()}>
          Undo
        </MainButton>
      </>,
    );
  }
  const shown = undoWords(result);
  return frame(
    shown.title,
    <>
      <p className="text-body text-ink-secondary" role="status">
        {shown.words}
      </p>
      {shown.tryAgain ? (
        <MainButton waiting={waiting} waitingWords="Undoing…" onClick={() => void press()}>
          Try again
        </MainButton>
      ) : null}
      {shown.openScheduled ? (
        <Button asChild variant="secondary" size="lg" className="h-10 w-full">
          <Link href="/?view=scheduled">Open Scheduled</Link>
        </Button>
      ) : (
        <Button asChild variant="secondary" size="lg" className="h-10 w-full">
          <Link href="/">Open Builtiz</Link>
        </Button>
      )}
    </>,
  );
}
