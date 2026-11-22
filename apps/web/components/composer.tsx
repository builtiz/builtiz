'use client';

import { ArrowLeft, Ellipsis } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { lazy, Suspense, useCallback, useEffect, useId, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { toast } from 'sonner';
import { Skeleton } from '@/components/ui/skeleton';
import { offerUndo } from '../lib/delete-draft';
import { SHORT_LIMIT, TEXT_MAX, TITLE_MAX } from '../lib/drafts-api';
import { draftDeleted } from '../lib/drafts-store';
import { useDraftSaver } from '../lib/use-draft-saver';
import { actionsFor, changed as postChangedHere, moveToDraftsWithUndo, scheduled } from '../lib/post-actions';
import { moveToTime, paneActions, refuseText, scheduleDraft, updateFromDraft } from '../lib/schedule-actions';
import { whenWords } from '../lib/schedule-times';
import { theSession } from '../lib/session-store';
import { ensureZone, useTimeZone } from '../lib/time-zone';
import { ScheduleSheet } from './schedule-sheet-lazy';
import type { Post } from '@builtiz/contracts';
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
  const { phase, saveState, title, text, exists, other, post } = draft;
  // Everything this pane schedules belongs to the account that opened it, as its saver does.
  const [owner] = useState(() => theSession().account());
  const zone = useTimeZone();
  const [sheet, setSheet] = useState<'schedule' | 'change_time' | null>(null);
  const [actionProblem, setActionProblem] = useState<string | null>(null);
  const [updating, setUpdating] = useState(false);
  const offered = paneActions(draft);
  // A refusal about the words is about the words as they were: new typing clears it.
  useEffect(() => setActionProblem(null), [text]);

  const onSchedule = useCallback(() => {
    setActionProblem(null);
    // Text that cannot be posted is refused before the sheet opens, in the API's own words.
    const words = refuseText(saver.snapshot().text);
    if (words) return setActionProblem(`${words} Nothing was scheduled.`);
    setSheet('schedule');
  }, [saver]);

  const confirmSchedule = useCallback(
    async (at: number): Promise<string | null> => {
      let accountZone: string;
      try {
        // The first post of an account saves its zone, so every time after this has one zone to be in.
        accountZone = await ensureZone(owner, zone.saved);
      } catch {
        return "Builtiz couldn't save your time zone, so nothing was scheduled. Try again.";
      }
      const result = await scheduleDraft(actionsFor(owner), saver, at);
      if (!result.ok) return result.message;
      scheduled(result.value, accountZone, owner);
      return null;
    },
    [owner, saver, zone.saved],
  );

  const confirmChangeTime = useCallback(
    async (at: number): Promise<string | null> => {
      if (!post) return null;
      const result = await moveToTime(actionsFor(owner), post.id, at);
      if (!result.ok) return result.message;
      postChangedHere(result.value);
      toast(`Scheduled for ${whenWords(Date.parse(result.value.publishAt), zone.shown, Date.now())}.`);
      return null;
    },
    [owner, post, zone.shown],
  );

  const onUpdate = useCallback(async () => {
    if (!post || updating) return;
    setActionProblem(null);
    setUpdating(true);
    const result = await updateFromDraft(actionsFor(owner), saver, post.id);
    setUpdating(false);
    if (!result.ok) return setActionProblem(result.message);
    postChangedHere(result.value);
    toast('Post updated.');
  }, [owner, post, saver, updating]);

  const onMoveToDrafts = useCallback(() => {
    if (!post) return;
    setActionProblem(null);
    void moveToDraftsWithUndo(post.id, owner);
  }, [owner, post]);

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
              <Button variant="secondary" onClick={() => void saver.open(draft.id)}>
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
          <Link href={post ? `/?view=${post.state === 'posted' ? 'posted' : 'scheduled'}` : '/'}>
            <ArrowLeft aria-hidden="true" />
            {post ? (post.state === 'posted' ? 'Posted' : 'Scheduled') : 'All drafts'}
          </Link>
        </Button>
        <div className="flex flex-wrap items-center justify-end gap-2">
          {/* Seen, not read aloud: it changes on every pause in typing. A save that fails is announced by its notice. */}
          <span className="flex items-center gap-1.5 whitespace-nowrap text-muted-foreground">
            {saveState === 'saved' ? <span aria-hidden="true" className="size-1.5 rounded-full bg-posted-foreground" /> : null}
            {saveState === 'saving' || saveState === 'unsaved' ? <span aria-hidden="true" className="size-1.5 rounded-full bg-needs-you-mark" /> : null}
            {saveState === 'saving' ? 'Saving…' : null}
            {saveState === 'saved' ? 'Saved' : null}
            {saveState === 'unsaved' ? 'Not saved yet' : null}
          </span>
          {exists && !post ? (
            <Button variant="secondary" size="sm" disabled={deleting} onClick={() => void onDelete()}>
              Delete draft
            </Button>
          ) : null}
          {post && post.state === 'scheduled' ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon" aria-label="More for this post" className="pointer-coarse:size-11">
                  <Ellipsis aria-hidden="true" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {offered.menu.includes('change_time') ? <DropdownMenuItem onSelect={() => setSheet('change_time')}>Change time</DropdownMenuItem> : null}
                <DropdownMenuItem onSelect={onMoveToDrafts}>Move to drafts</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
          {offered.main === 'schedule' ? (
            <Button size="sm" onClick={onSchedule}>
              Schedule
            </Button>
          ) : null}
          {offered.main === 'update' ? (
            <Button size="sm" aria-disabled={updating} onClick={() => void onUpdate()}>
              {updating ? 'Updating…' : 'Update post'}
            </Button>
          ) : null}
          {offered.main === 'change_time' ? (
            <Button size="sm" onClick={() => setSheet('change_time')}>
              Change time
            </Button>
          ) : null}
        </div>
      </div>
      {post ? <PostLine post={post} changed={offered.changed} zone={zone.shown} onMoveToDrafts={onMoveToDrafts} /> : null}
      {sheet ? (
        <ScheduleSheet
          open
          onOpenChange={(open) => (open ? undefined : setSheet(null))}
          mode={sheet}
          zone={zone.shown}
          current={sheet === 'change_time' && post ? Date.parse(post.publishAt) : undefined}
          onConfirm={sheet === 'change_time' ? confirmChangeTime : confirmSchedule}
        />
      ) : null}

      {/* One calm column, as wide as a comfortable line of text. */}
      <div className="mx-auto flex w-full max-w-column flex-1 flex-col gap-4 px-5 py-8 sm:px-8 sm:py-10">
        {actionProblem ? <Notice>{actionProblem}</Notice> : null}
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

/** Where the draft's post is: its state and time, and whether it lacks the newest words. */
function PostLine({ post, changed, zone, onMoveToDrafts }: { post: Post; changed: boolean; zone: string; onMoveToDrafts: () => void }) {
  const now = Date.now();
  const when = whenWords(Date.parse(post.publishAt), zone, now);
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b px-4 py-2.5 text-ink-secondary">
      {post.state === 'scheduled' ? <Badge variant="scheduled">{`Scheduled for ${when}`}</Badge> : null}
      {post.state === 'posting' ? <Badge variant="scheduled">Posting now</Badge> : null}
      {post.state === 'checking' ? (
        <>
          <Badge variant="needs-you">Checking</Badge>
          <span>We don't know yet. We are checking with the test network.</span>
        </>
      ) : null}
      {post.state === 'failed' ? (
        <>
          <Badge variant="not-posted">Failed</Badge>
          <span>Nothing was posted.</span>
          <Button variant="secondary" size="sm" onClick={onMoveToDrafts}>
            Move to drafts
          </Button>
        </>
      ) : null}
      {post.state === 'posted' ? (
        <>
          <Badge variant="posted">Posted</Badge>
          <span>{whenWords(Date.parse(post.postedAt ?? post.publishAt), zone, now)}</span>
          <span>Posted on the test network.</span>
        </>
      ) : null}
      {changed ? <Badge variant="needs-you">Changes not in the post yet</Badge> : null}
    </div>
  );
}
