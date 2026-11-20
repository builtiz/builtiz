'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import {
  clearBackup,
  createDraft,
  deleteDraft,
  forgetBackups,
  isNotFound,
  isStale,
  readBackup,
  readDraft,
  saveDraft,
  announceDraftsChanged,
  SHORT_LIMIT,
  storable,
  storedLength,
  TEXT_MAX,
  TITLE_MAX,
  writeBackup,
  type Backup,
  type Draft,
} from '../lib/drafts';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from './confirm-dialog';
import { EmptyState } from './empty-state';
import { Notice } from './notice';
import { PostEditor } from './post-editor';
import { Section } from './section';
import { ArrowLeft } from 'lucide-react';

/** How long typing must stop before the draft is saved. */
const SAVE_AFTER_MS = 800;

type Phase = 'loading' | 'ready' | 'missing' | 'load_failed';
/**
 * waiting: typed, not sent yet. stale: saved somewhere else first. gone: the
 * draft no longer exists. too_long: over what Builtiz stores.
 */
type SaveState = 'idle' | 'waiting' | 'saving' | 'saved' | 'failed' | 'stale' | 'gone' | 'too_long';

/** What the saving code reads. It lives outside React state so a save always sees the latest text, also after the screen is left. */
interface Live {
  id: string | null;
  /** True once the API has the draft. */
  created: boolean;
  revision: number | null;
  title: string;
  text: string;
  /** The title and text the API holds. */
  saved: { title: string; text: string };
  busy: boolean;
  /** Saving waits for the person: a newer save exists, the draft is gone, or it is being deleted. */
  blocked: boolean;
  mounted: boolean;
  deleting: boolean;
  timer: ReturnType<typeof setTimeout> | undefined;
}

export function Composer({ draftId }: { draftId?: string }) {
  const router = useRouter();
  const [phase, setPhase] = useState<Phase>(draftId ? 'loading' : 'ready');
  const [title, setTitle] = useState('');
  const [text, setText] = useState('');
  const [saveState, setSaveState] = useState<SaveState>('idle');
  const [exists, setExists] = useState(Boolean(draftId));
  const [loadTry, setLoadTry] = useState(0);
  const [deleteFailed, setDeleteFailed] = useState(false);
  const [keptText, setKeptText] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const countId = useId();
  const [confirming, setConfirming] = useState(false);
  /** Goes up when the text is replaced from outside the editor, so the editor starts again with it. */
  const [editorVersion, setEditorVersion] = useState(0);
  const titleId = useId();
  const textId = useId();

  const live = useRef<Live>({
    id: draftId ?? null,
    created: Boolean(draftId),
    revision: null,
    title: '',
    text: '',
    saved: { title: '', text: '' },
    busy: false,
    blocked: false,
    mounted: true,
    deleting: false,
    timer: undefined,
  });

  const show = useCallback((state: SaveState) => {
    if (live.current.mounted) setSaveState(state);
  }, []);

  /** Keeps the unsaved text in this browser until the API has it. */
  const backup = useCallback(() => {
    const s = live.current;
    writeBackup(s.created ? s.id : null, { id: s.id, title: s.title, text: s.text, revision: s.revision });
  }, []);

  const adopt = useCallback((draft: Draft) => {
    const s = live.current;
    s.revision = draft.revision;
    s.saved = { title: draft.title, text: draft.text };
  }, []);

  /** Sends the latest text. One save runs at a time; text typed during a save is sent right after it. */
  const save = useCallback(async (): Promise<void> => {
    const s = live.current;
    if (s.busy || s.blocked) return;
    if (s.created ? s.title === s.saved.title && s.text === s.saved.text : s.title === '' && s.text === '') {
      show(s.created ? 'saved' : 'idle');
      return;
    }
    if (storedLength(s.text) > TEXT_MAX) {
      show('too_long');
      return;
    }
    s.busy = true;
    show('saving');
    // What was on screen when this save started, and the same text in a form the API can hold.
    const typed = { title: s.title, text: s.text };
    const sent = { title: storable(typed.title), text: storable(typed.text) };
    try {
      if (!s.created) {
        // The id is ours, and kept with the backup: sending the same request again never makes a second draft.
        s.id ??= crypto.randomUUID();
        backup();
        const { draft, existed } = await createDraft({ id: s.id, ...sent });
        s.created = true;
        s.revision = draft.revision;
        clearBackup(null);
        backup();
        // The address now names the draft, so a reload opens it. The screen stays as it is.
        if (s.mounted) {
          window.history.replaceState(null, '', `/drafts/${s.id}`);
          setExists(true);
        }
        if (existed && (draft.title !== sent.title || draft.text !== sent.text)) {
          // An earlier try already made this draft, and it has changed since. The person chooses which text stays.
          s.saved = { title: draft.title, text: draft.text };
          s.busy = false;
          s.blocked = true;
          show('stale');
          return;
        }
      } else {
        s.revision = (await saveDraft(s.id as string, { ...sent, revision: s.revision as number })).revision;
      }
      // Compared with what was typed, not with the API's answer, so a repaired character never starts a second save.
      s.saved = typed;
      announceDraftsChanged();
    } catch (problem) {
      s.busy = false;
      if (isStale(problem) && !s.created) {
        // Something else already uses the id we chose. Choose another and send again.
        s.id = null;
        return save();
      }
      if (isStale(problem) || isNotFound(problem)) {
        s.blocked = true;
        show(isStale(problem) ? 'stale' : 'gone');
      } else {
        show('failed');
      }
      return;
    }
    s.busy = false;
    if (s.title === s.saved.title && s.text === s.saved.text) {
      clearBackup(s.id);
      show('saved');
      return;
    }
    backup();
    return save();
  }, [adopt, backup, show]);

  const change = useCallback(
    (next: { title?: string; text?: string }) => {
      const s = live.current;
      // The editor also reports when nothing was typed (its first render, a click). That is not a change.
      if ((next.title ?? s.title) === s.title && (next.text ?? s.text) === s.text) return;
      if (next.title !== undefined) {
        s.title = next.title;
        setTitle(next.title);
      }
      if (next.text !== undefined) {
        s.text = next.text;
        setText(next.text);
      }
      backup();
      if (s.blocked) return;
      show(storedLength(s.text) > TEXT_MAX ? 'too_long' : 'waiting');
      clearTimeout(s.timer);
      s.timer = setTimeout(() => void save(), SAVE_AFTER_MS);
    },
    [backup, save, show],
  );

  // Open the draft. Text kept in this browser by a failed save comes first, and is sent again.
  useEffect(() => {
    const s = live.current;
    let stopped = false;
    const restore = (kept: { title: string; text: string }) => {
      s.title = kept.title;
      s.text = kept.text;
      setTitle(kept.title);
      setText(kept.text);
      setEditorVersion((n) => n + 1);
    };
    // Going back in the browser can show this screen again under a draft's address, with no id handed in.
    const openId = draftId ?? window.location.pathname.match(/^\/drafts\/([0-9a-f-]{36})$/i)?.[1];
    if (!openId) {
      const kept = s.created ? null : readBackup(null);
      if (kept && s.title === '' && s.text === '') {
        s.id = kept.id;
        restore(kept);
        void save();
      }
      return;
    }
    if (s.created && s.id === openId && s.revision !== null) return;
    s.id = openId;
    s.created = true;
    setExists(true);
    setPhase('loading');
    /** Text kept for this draft: under its own id, or from a first save whose answer never arrived. */
    const keptFor = (): Backup | null => {
      const own = readBackup(openId);
      if (own) return own;
      const fresh = readBackup(null);
      if (fresh?.id !== openId) return null;
      // It was typed on top of the first save, which is revision 1. From now on it is kept under the draft's id.
      const moved = { ...fresh, revision: 1 };
      writeBackup(openId, moved);
      clearBackup(null);
      return moved;
    };
    readDraft(openId).then(
      (draft) => {
        if (stopped) return;
        adopt(draft);
        const kept = keptFor();
        if (kept && (kept.title !== draft.title || kept.text !== draft.text)) {
          // The kept text was typed on top of an earlier save. The API decides whether it is still the newest.
          if (kept.revision !== null) s.revision = kept.revision;
          restore(kept);
          backup();
          void save();
        } else {
          clearBackup(openId);
          restore(draft);
          setSaveState('saved');
        }
        setPhase('ready');
      },
      (problem: unknown) => {
        if (stopped) return;
        const kept = keptFor();
        if (isNotFound(problem) && kept) {
          // The draft is gone, but text typed here was never saved. Show it, and offer to save it as a new draft.
          restore(kept);
          backup();
          s.blocked = true;
          setSaveState('gone');
          setPhase('ready');
          return;
        }
        setKeptText(kept !== null);
        setPhase(isNotFound(problem) ? 'missing' : 'load_failed');
      },
    );
    return () => {
      stopped = true;
    };
  }, [adopt, draftId, loadTry, save]);

  // Leaving the screen sends what is not saved yet. The backup stays until the API has it.
  useEffect(() => {
    const s = live.current;
    s.mounted = true;
    const flush = () => {
      clearTimeout(s.timer);
      void save();
    };
    window.addEventListener('pagehide', flush);
    return () => {
      window.removeEventListener('pagehide', flush);
      s.mounted = false;
      flush();
    };
  }, [save]);

  /** After a save was refused as stale: read the newer draft, then keep this text or take the other one. */
  const settle = useCallback(
    async (keep: 'mine' | 'theirs') => {
      const s = live.current;
      if (!s.id) return;
      let newest: Draft;
      try {
        newest = await readDraft(s.id);
      } catch (problem) {
        show(isNotFound(problem) ? 'gone' : 'stale');
        return;
      }
      adopt(newest);
      s.blocked = false;
      if (keep === 'theirs') {
        s.title = newest.title;
        s.text = newest.text;
        setTitle(newest.title);
        setText(newest.text);
        setEditorVersion((n) => n + 1);
        clearBackup(s.id);
        show('saved');
        return;
      }
      await save();
    },
    [adopt, save, show],
  );

  /** The draft is gone, the text is still here: save it as a draft of its own. */
  const saveAsNew = useCallback(() => {
    const s = live.current;
    clearBackup(s.id);
    s.id = null;
    s.created = false;
    s.revision = null;
    s.saved = { title: '', text: '' };
    s.blocked = false;
    setExists(false);
    void save();
  }, [save]);

  const tryAgain = useCallback(() => void save(), [save]);

  const confirmDelete = useCallback(async () => {
    const s = live.current;
    if (!s.id || s.deleting) return;
    const wasBlocked = s.blocked;
    clearTimeout(s.timer);
    s.blocked = true;
    s.deleting = true;
    setDeleting(true);
    setDeleteFailed(false);
    try {
      await deleteDraft(s.id);
    } catch (problem) {
      if (!isNotFound(problem)) {
        // The draft is still there. Saving carries on as before, with any text typed before the click.
        s.blocked = wasBlocked;
        s.deleting = false;
        setDeleting(false);
        setDeleteFailed(true);
        void save();
        return;
      }
    }
    forgetBackups(s.id);
    announceDraftsChanged();
    router.push('/');
  }, [router, save]);

  const changeText = useCallback((next: string) => change({ text: next }), [change]);

  if (phase === 'missing' || phase === 'load_failed') {
    return (
      <>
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
                <Button variant="secondary" onClick={() => setLoadTry((n) => n + 1)}>
                  Try again
                </Button>
              }
            >
              <p>Nothing was changed. Check your connection, then try again.</p>
              {keptText ? <p>Your text that was not saved is kept in this browser.</p> : null}
            </EmptyState>
          )}
        </Section>
      </>
    );
  }

  if (phase === 'loading') {
    return (
      <>
        <Section aria-label="Draft" aria-busy="true" className="flex-1 justify-center">
          <EmptyState role="status">
            <p className="text-muted-foreground">Loading this draft…</p>
          </EmptyState>
        </Section>
      </>
    );
  }

  // Counted as the editor marks it, and close to how X counts: most emoji are 2.
  const used = text.length;
  const over = used - SHORT_LIMIT;
  return (
    <>
      <Section aria-label="Your draft" className="flex-1">
        {/* What belongs to this draft: the way back on a narrow window, whether it is saved, and delete. */}
        <div className="flex min-h-[52px] items-center justify-between gap-3 border-b px-3 py-2">
          <Button variant="ghost" size="sm" asChild className="lg:invisible">
            <Link href="/">
              <ArrowLeft aria-hidden="true" />
              All drafts
            </Link>
          </Button>
          <div className="flex items-center gap-3">
            <span role="status" className="flex items-center gap-1.5 whitespace-nowrap text-muted-foreground">
              {saveState === 'saved' ? <span aria-hidden="true" className="size-1.5 rounded-full bg-posted-foreground" /> : null}
              {saveState === 'saving' || saveState === 'waiting' ? (
                <span aria-hidden="true" className="size-1.5 rounded-full bg-needs-you-mark" />
              ) : null}
              {saveState === 'saving' ? 'Saving…' : null}
              {saveState === 'saved' ? 'Saved' : null}
              {saveState === 'waiting' ? 'Not saved yet' : null}
            </span>
            {exists ? (
              <Button variant="secondary" size="sm" onClick={() => setConfirming(true)}>
                Delete draft
              </Button>
            ) : null}
          </div>
        </div>
        {/* One calm column, as wide as a comfortable line of text. */}
        <div className="mx-auto flex w-full max-w-[680px] flex-1 flex-col gap-4 px-5 py-8 sm:px-8 sm:py-10">
          {saveState === 'failed' ? (
            <Notice
              tone="not-posted"
              actions={
                <Button variant="outline" size="sm" onClick={tryAgain}>
                  Try again
                </Button>
              }
            >
              Builtiz couldn't save this draft. Your text is kept in this browser.
            </Notice>
          ) : null}
          {saveState === 'stale' ? (
            <Notice
              actions={
                <>
                  <Button variant="outline" size="sm" onClick={() => void settle('mine')}>
                    Save my text
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => void settle('theirs')}>
                    Use the other text
                  </Button>
                </>
              }
            >
              This draft was changed somewhere else. Your text here was not saved.
            </Notice>
          ) : null}
          {saveState === 'gone' ? (
            <Notice
              actions={
                <Button variant="outline" size="sm" onClick={saveAsNew}>
                  Save as a new draft
                </Button>
              }
            >
              Builtiz couldn't find this draft. It may have been deleted. Your text is still here.
            </Notice>
          ) : null}
          {saveState === 'too_long' ? (
            <Notice>Builtiz saves at most 10,000 characters in a draft. Shorten the text, and Builtiz saves it again.</Notice>
          ) : null}

          <input
            type="text"
            value={title}
            maxLength={TITLE_MAX}
            aria-label="Title"
            aria-describedby={titleId}
            placeholder="Untitled draft"
            autoComplete="off"
            className="w-full bg-transparent text-2xl font-bold tracking-[-0.01em] outline-none placeholder:text-muted-foreground/60"
            onChange={(event) => change({ title: event.target.value })}
          />
          <span id={titleId} className="sr-only">
            Only you see the title.
          </span>
          <span id={textId} className="sr-only">
            Text
          </span>
          <PostEditor
            key={editorVersion}
            initialText={text}
            onChange={changeText}
            limit={SHORT_LIMIT}
            placeholder="Write what you want to say."
            labelledBy={textId}
            describedBy={countId}
            autoFocus={!draftId && editorVersion === 0}
          />
          {/* The count stays right under the text, where the eyes already are. */}
          <div className="flex items-center justify-end border-t pt-3">
            {over > 0 ? (
              <Badge id={countId} variant="needs-you">{`${used} of ${SHORT_LIMIT} characters, ${over} too many`}</Badge>
            ) : (
              <span id={countId} className="text-xs text-muted-foreground tabular-nums">{`${used} of ${SHORT_LIMIT} characters`}</span>
            )}
            {/* Read aloud once, at the moment the text passes the limit or comes back under it. */}
            <span role="status" className="sr-only">
              {over > 0 ? 'The text is now longer than 280 characters.' : null}
            </span>
          </div>
        </div>
      </Section>

      <ConfirmDialog
        open={confirming}
        onOpenChange={(open) => {
          setConfirming(open);
          if (!open) setDeleteFailed(false);
        }}
        title="Delete this draft?"
        description="Builtiz removes it from your drafts. You can't undo this."
        confirmLabel="Delete draft"
        keepLabel="Keep draft"
        busy={deleting}
        onConfirm={() => void confirmDelete()}
        problem={deleteFailed ? "Builtiz couldn't delete this draft. Nothing was deleted. Try again." : undefined}
      />
    </>
  );
}
