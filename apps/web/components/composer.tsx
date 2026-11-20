'use client';

import { ArrowLeft } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { lazy, Suspense, useCallback, useEffect, useId, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { offerUndo } from '../lib/delete-draft';
import { SHORT_LIMIT, TEXT_MAX, TITLE_MAX } from '../lib/drafts-api';
import { draftDeleted } from '../lib/drafts-store';
import { useDraftSaver } from '../lib/use-draft-saver';
import { EmptyState } from './empty-state';
import { Notice } from './notice';
import { Section } from './section';

/**
 * The editor is the heaviest piece of the screen (about 84 KB), so it is not
 * part of the page's first code. It starts loading as soon as this file runs,
 * beside the request for the draft, and until it is here the draft's text is
 * shown as plain text in the same place and size: nothing jumps.
 */
const loadEditor = () => import('./post-editor').then((module) => ({ default: module.PostEditor }));
const PostEditor = lazy(loadEditor);
if (typeof window !== 'undefined') void loadEditor();

/** A quiet line at the left of the field being typed in: the focus sign of a page with no boxes. */
const FIELD = '-ml-3.5 border-l-2 border-transparent pl-3 transition-colors duration-150 focus-within:border-primary';

/**
 * The open draft: a title and a text on a page with no boxes. The saving
 * rules live in lib/draft-saver.ts; this file only shows what the saver says.
 */
export function Composer({ draftId }: { draftId?: string }) {
  const router = useRouter();
  const { saver, draft } = useDraftSaver(draftId);
  const [deleting, setDeleting] = useState(false);
  const [deleteFailed, setDeleteFailed] = useState(false);
  // The editor is shown only once the page runs in the browser. Before that the text is a stand-in that
  // cannot be typed in, so nothing typed early can be lost.
  const [inBrowser, setInBrowser] = useState(false);
  useEffect(() => setInBrowser(true), []);
  const titleId = useId();
  const textId = useId();
  const countId = useId();
  const { phase, saveState, title, text, exists, other } = draft;

  const changeText = useCallback((next: string) => saver.change({ text: next }), [saver]);

  const onDelete = useCallback(async () => {
    const id = saver.snapshot().id;
    if (!id) return;
    setDeleting(true);
    setDeleteFailed(false);
    if (await saver.delete()) {
      draftDeleted(id);
      offerUndo(id);
      router.push('/');
      return;
    }
    setDeleting(false);
    setDeleteFailed(true);
  }, [router, saver]);

  if (phase === 'missing' || phase === 'load_failed') {
    return (
      <Section aria-label="Draft" className="flex-1 justify-center">
        {phase === 'missing' ? (
          <EmptyState
            title="Builtiz couldn't find this draft"
            action={
              <Button variant="secondary" asChild>
                <Link href="/">See your drafts</Link>
              </Button>
            }
          >
            <p>It may have been deleted.</p>
          </EmptyState>
        ) : (
          <EmptyState
            role="alert"
            title="Builtiz couldn't load this draft"
            action={
              <Button
                variant="secondary"
                onClick={() => void saver.open(draft.id)}
              >
                Try again
              </Button>
            }
          >
            <p>Nothing was changed. Check your connection, then try again.</p>
            {draft.keptText ? <p>Your text that was not saved is kept in this browser.</p> : null}
          </EmptyState>
        )}
      </Section>
    );
  }

  if (phase === 'loading') {
    // The same shape as a draft, so nothing jumps when the text arrives.
    return (
      <Section aria-label="Draft" aria-busy="true" className="flex-1">
        <div className="min-h-pane-header border-b" />
        <div className="mx-auto flex w-full max-w-column flex-col gap-4 px-5 py-8 sm:px-8 sm:py-10">
          <span role="status" className="sr-only">
            Loading this draft…
          </span>
          <Skeleton className="h-8 w-1/2" />
          <Skeleton className="h-5 w-full" />
          <Skeleton className="h-5 w-11/12" />
          <Skeleton className="h-5 w-2/3" />
        </div>
      </Section>
    );
  }

  /** The draft's text as plain text, in the editor's place and size, until the editor is there. */
  const standIn = (
    <p aria-hidden="true" className={`min-h-48 text-lg leading-[1.55] whitespace-pre-wrap [overflow-wrap:anywhere] ${text ? '' : 'text-muted-foreground'}`}>
      {text || 'Write what you want to say.'}
    </p>
  );

  // Counted as the editor marks it, and close to how X counts: most emoji are 2.
  const used = text.length;
  const over = used - SHORT_LIMIT;
  return (
    <Section aria-label="Open draft" className="flex-1">
      {/* What belongs to this draft: the way back on a narrow window, whether it is saved, and delete. */}
      <div className="flex min-h-pane-header items-center justify-between gap-3 border-b px-3 py-2">
        <Button variant="ghost" size="sm" asChild className="lg:invisible">
          <Link href="/">
            <ArrowLeft aria-hidden="true" />
            All drafts
          </Link>
        </Button>
        <div className="flex items-center gap-3">
          {/* Seen, not read aloud: it changes on every pause in typing. A save that fails is announced by its notice. */}
          <span className="flex items-center gap-1.5 whitespace-nowrap text-muted-foreground">
            {saveState === 'saved' ? <span aria-hidden="true" className="size-1.5 rounded-full bg-posted-foreground" /> : null}
            {saveState === 'saving' || saveState === 'unsaved' ? (
              <span aria-hidden="true" className="size-1.5 rounded-full bg-needs-you-mark" />
            ) : null}
            {saveState === 'saving' ? 'Saving…' : null}
            {saveState === 'saved' ? 'Saved' : null}
            {saveState === 'unsaved' ? 'Not saved yet' : null}
          </span>
          {exists ? (
            <Button variant="secondary" size="sm" disabled={deleting} onClick={() => void onDelete()}>
              Delete draft
            </Button>
          ) : null}
        </div>
      </div>

      {/* One calm column, as wide as a comfortable line of text. */}
      <div className="mx-auto flex w-full max-w-column flex-1 flex-col gap-4 px-5 py-8 sm:px-8 sm:py-10">
        {deleteFailed ? <Notice tone="not-posted">Builtiz couldn't delete this draft. Nothing was deleted. Try again.</Notice> : null}
        {saveState === 'failed' ? (
          <Notice
            tone="not-posted"
            actions={
              <Button variant="outline" size="sm" onClick={() => void saver.flush()}>
                Try again
              </Button>
            }
          >
            Builtiz couldn't save this draft. Your text is kept in this browser.
          </Notice>
        ) : null}
        {saveState === 'changed_elsewhere' ? (
          <Notice
            actions={
              <>
                <Button variant="outline" size="sm" onClick={() => void saver.settle('mine')}>
                  Save my text
                </Button>
                <Button variant="outline" size="sm" onClick={() => void saver.settle('theirs')}>
                  Use the other text
                </Button>
              </>
            }
          >
            This draft was changed somewhere else. Your text here was not saved.
            {draft.settleFailed ? <span className="mt-1 block font-semibold">Builtiz couldn't read the other text. Try again.</span> : null}
            {other ? (
              <span className="mt-2 block rounded-md bg-card/70 px-3 py-2 text-foreground">
                <span className="block text-xs font-semibold text-ink-secondary">The other text</span>
                {other.title ? <span className="block font-semibold">{other.title}</span> : null}
                <span className="block max-h-40 overflow-y-auto whitespace-pre-wrap">{other.text || 'No text'}</span>
              </span>
            ) : null}
          </Notice>
        ) : null}
        {saveState === 'gone' ? (
          <Notice
            actions={
              <Button variant="outline" size="sm" onClick={() => void saver.saveAsNew()}>
                Save as a new draft
              </Button>
            }
          >
            Builtiz couldn't find this draft. It may have been deleted. Your text is still here.
          </Notice>
        ) : null}
        {saveState === 'too_long' ? (
          <Notice>{`Builtiz saves at most ${TEXT_MAX.toLocaleString('en-US')} characters in a draft. Shorten the text, and Builtiz saves it again.`}</Notice>
        ) : null}

        <div className={FIELD}>
          <input
            type="text"
            value={title}
            maxLength={TITLE_MAX}
            aria-label="Title"
            aria-describedby={titleId}
            placeholder="Untitled draft"
            autoComplete="off"
            className="w-full bg-transparent text-2xl font-bold tracking-[-0.01em] outline-none placeholder:text-muted-foreground"
            onChange={(event) => saver.change({ title: event.target.value })}
          />
          <span id={titleId} className="sr-only">
            Only you see the title.
          </span>
        </div>
        <div className={FIELD}>
          <span id={textId} className="sr-only">
            Text
          </span>
          {inBrowser ? (
            <Suspense fallback={standIn}>
          <PostEditor
            key={draft.textReplacements}
            initialText={text}
            onChange={changeText}
            limit={SHORT_LIMIT}
            placeholder="Write what you want to say."
            labelledBy={textId}
            describedBy={countId}
            autoFocus={!draftId && draft.textReplacements === 0}
          />
            </Suspense>
          ) : (
            standIn
          )}
        </div>
        {/* The count stays right under the text, where the eyes already are, and says whose limit it is. */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3 text-xs text-muted-foreground">
          <span>Short version, for X and Bluesky</span>
          {over > 0 ? (
            <Badge id={countId} variant="needs-you" className="animate-in fade-in duration-200">
              {`${used} of ${SHORT_LIMIT} characters, ${over} too many`}
            </Badge>
          ) : (
            <span id={countId} className="tabular-nums">{`${used} of ${SHORT_LIMIT} characters`}</span>
          )}
          {/* Read aloud once, at the moment the text passes the limit or comes back under it. */}
          <span role="status" className="sr-only">
            {over > 0 ? `The text is now longer than ${SHORT_LIMIT} characters.` : null}
          </span>
        </div>
      </div>
    </Section>
  );
}
