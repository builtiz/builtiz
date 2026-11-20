'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import {
  clearBackup,
  countCharacters,
  createDraft,
  deleteDraft,
  isNotFound,
  isStale,
  readBackup,
  readDraft,
  saveDraft,
  SHORT_LIMIT,
  storable,
  storedLength,
  TEXT_MAX,
  TITLE_MAX,
  writeBackup,
  type Backup,
  type Draft,
} from '../lib/drafts';
import { TopBar } from './top-bar';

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
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const textId = useId();
  const dialogTitleId = useId();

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
    clearBackup(s.id);
    router.push('/');
  }, [router, save]);

  if (phase === 'missing' || phase === 'load_failed') {
    return (
      <>
        <TopBar title="Draft" />
        <section className="card" aria-label="Draft">
          {phase === 'missing' ? (
            <div className="empty">
              <h2>Builtiz couldn't find this draft</h2>
              <p className="secondary">It may have been deleted.</p>
              <Link href="/" className="button">
                See your drafts
              </Link>
            </div>
          ) : (
            <div className="empty" role="alert">
              <h2>Builtiz couldn't load this draft</h2>
              <p className="secondary">Nothing was changed. Check your connection, then try again.</p>
              {keptText ? <p className="secondary">Your text that was not saved is kept in this browser.</p> : null}
              <button type="button" className="button" onClick={() => setLoadTry((n) => n + 1)}>
                Try again
              </button>
            </div>
          )}
        </section>
      </>
    );
  }

  if (phase === 'loading') {
    return (
      <>
        <TopBar title="Draft" />
        <section className="card" aria-label="Draft" aria-busy="true">
          <div className="empty" role="status">
            <p className="muted">Loading this draft…</p>
          </div>
        </section>
      </>
    );
  }

  const used = countCharacters(text);
  const over = used - SHORT_LIMIT;
  return (
    <>
      <TopBar
        title={title.trim() || (exists ? 'Untitled draft' : 'New draft')}
        state={<span className="pill pill-needs-you">Draft</span>}
      >
        <span className="save-state" role="status">
          {saveState === 'saving' ? 'Saving…' : null}
          {saveState === 'saved' ? 'Saved' : null}
          {saveState === 'waiting' ? 'Not saved yet' : null}
        </span>
        {exists ? (
          <button type="button" className="button" onClick={() => dialog.current?.showModal()}>
            Delete draft
          </button>
        ) : null}
      </TopBar>

      <section className="card composer" aria-label="Your draft">
        <div className="card-body">
          {saveState === 'failed' ? (
            <div className="notice notice-not-posted" role="alert">
              <span>Builtiz couldn't save this draft. Your text is kept in this browser.</span>
              <button type="button" className="button" onClick={tryAgain}>
                Try again
              </button>
            </div>
          ) : null}
          {saveState === 'stale' ? (
            <div className="notice" role="alert">
              <span>This draft was changed somewhere else. Your text here was not saved.</span>
              <span className="notice-actions">
                <button type="button" className="button" onClick={() => void settle('mine')}>
                  Save my text
                </button>
                <button type="button" className="button" onClick={() => void settle('theirs')}>
                  Use the other text
                </button>
              </span>
            </div>
          ) : null}
          {saveState === 'gone' ? (
            <div className="notice" role="alert">
              <span>Builtiz couldn't find this draft. It may have been deleted. Your text is still here.</span>
              <button type="button" className="button" onClick={saveAsNew}>
                Save as a new draft
              </button>
            </div>
          ) : null}
          {saveState === 'too_long' ? (
            <div className="notice" role="alert">
              <span>Builtiz saves at most 10,000 characters in a draft. Shorten the text, and Builtiz saves it again.</span>
            </div>
          ) : null}

          <div className="field">
            <label className="field-label" htmlFor={titleId}>
              Title
            </label>
            <input
              id={titleId}
              className="title-input"
              type="text"
              value={title}
              maxLength={TITLE_MAX}
              placeholder="Only you see the title."
              autoComplete="off"
              onChange={(event) => change({ title: event.target.value })}
            />
          </div>
          <div className="field field-text">
            <label className="field-label" htmlFor={textId}>
              Text
            </label>
            <textarea
              id={textId}
              className="text-input"
              value={text}
              placeholder="Write what you want to say."
              autoFocus={!draftId}
              aria-describedby={countId}
              onChange={(event) => change({ text: event.target.value })}
            />
          </div>
        </div>
        <div className="card-foot">
          <span id={countId} className={over > 0 ? 'pill pill-needs-you' : 'pill'}>
            {over > 0 ? `${used} of ${SHORT_LIMIT} characters, ${over} too many` : `${used} of ${SHORT_LIMIT} characters`}
          </span>
          <span className="muted">Builtiz saves as you type.</span>
        </div>
      </section>

      <dialog ref={dialog} className="dialog" aria-labelledby={dialogTitleId} onClose={() => setDeleteFailed(false)}>
        <h2 id={dialogTitleId}>Delete this draft?</h2>
        <p>Builtiz removes it from your drafts. You can't undo this.</p>
        {deleteFailed ? <p role="alert">Builtiz couldn't delete this draft. Nothing was deleted. Try again.</p> : null}
        <div className="dialog-actions">
          <button type="button" className="button" autoFocus onClick={() => dialog.current?.close()}>
            Keep draft
          </button>
          <button type="button" className="button button-risk" disabled={deleting} onClick={() => void confirmDelete()}>
            Delete draft
          </button>
        </div>
      </dialog>
    </>
  );
}
