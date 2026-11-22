/**
 * Saves one draft as the person types, and never loses their text.
 *
 * This is plain code with no React and no browser calls of its own: the API,
 * the place where unsaved text is kept, and the ids all come in through
 * `SaverDeps`. That is what lets `draft-saver.test.ts` prove each rule below.
 *
 * The rules:
 * - One save runs at a time. Text typed during a save is sent right after it.
 * - Until the API has the text, it is also kept in the browser (`kept`).
 * - A new draft gets an id chosen here, so the first save can be sent again
 *   without making a second draft.
 * - A save refused because the draft was changed elsewhere, or a draft that is gone, stops saving until the
 *   person chooses what to do. A newer text is never replaced silently.
 * - A save that fails is tried again by itself a few times.
 */

import type { Draft, Post } from '@builtiz/contracts';

/** Unsaved text kept in the browser. `revision` is the save it was typed on top of. */
export interface KeptText {
  id: string | null;
  title: string;
  text: string;
  revision: number | null;
}

export interface SaverDeps {
  api: {
    read(id: string): Promise<Draft>;
    /** `existed` is true when the API already had a draft with this id. */
    create(draft: { id: string; title: string; text: string }): Promise<{ draft: Draft; existed: boolean }>;
    save(id: string, change: { title: string; text: string; revision: number }): Promise<Draft>;
    delete(id: string): Promise<void>;
  };
  /** Where unsaved text is kept. The key is a draft's id, or null for a draft the API does not have yet. */
  kept: {
    read(key: string | null): KeptText | null;
    write(key: string | null, text: KeptText): void;
    clear(key: string | null): void;
  };
  newId(): string;
  /** True when the API said the draft does not exist. */
  isNotFound(problem: unknown): boolean;
  /** True when the API refused a save because a newer one exists (or, on create, the id is taken). */
  isConflict(problem: unknown): boolean;
  /** Text in a form the API can hold. */
  storable(text: string): string;
  /** The length the API measures a text by. */
  storedLength(text: string): number;
  textMax: number;
  /** Called after the API took a save, so lists on screen can show it. */
  onSaved?(draft: Draft): void;
  /** Called once when a new draft gets its place in the API. `existed` is true when an earlier try had already made it. */
  onCreated?(id: string, existed: boolean): void;
  /** How long typing must stop before a save. */
  saveAfterMs?: number;
  /** Waits before a failed save is tried again by itself. After the last one, the person decides. */
  retryAfterMs?: number[];
}

export type Phase = 'loading' | 'ready' | 'missing' | 'load_failed';
/**
 * unsaved: typed, not sent yet. changed_elsewhere: saved somewhere else first. gone: the
 * draft no longer exists. too_long: over what Builtiz stores.
 */
export type SaveState = 'idle' | 'unsaved' | 'saving' | 'saved' | 'failed' | 'changed_elsewhere' | 'gone' | 'too_long';

/** What the screen shows. A new object each time something changes. */
export interface Snapshot {
  phase: Phase;
  saveState: SaveState;
  id: string | null;
  title: string;
  text: string;
  /** True once the API has the draft. */
  exists: boolean;
  /** After a failed load: unsaved text for this draft is kept in the browser. */
  keptText: boolean;
  /** When the draft was changed elsewhere: the text the API holds, so the person can compare before choosing. */
  other: { title: string; text: string } | null;
  /** When the draft was changed elsewhere: the newer text could not be read just now, so the choice did not happen. */
  settleFailed: boolean;
  /** Goes up when the text was replaced from outside the editor, so the editor starts again with it. */
  textReplacements: number;
  /** The save the API holds, which Schedule and Update post name. Null before the first save. */
  revision: number | null;
  /** The post approved from this draft, while it is not canceled (as the API last said). */
  post: Post | null;
}

export interface DraftSaver {
  snapshot(): Snapshot;
  subscribe(listener: () => void): () => void;
  /** Opens a draft by id, or with null starts a new one (bringing back text of a first save that never finished). */
  open(id: string | null): Promise<void>;
  change(next: { title?: string; text?: string }): void;
  /** Sends what is not saved yet, now. */
  flush(): Promise<void>;
  /** When the draft was changed elsewhere: keep this text, or take the other one. */
  settle(keep: 'mine' | 'theirs'): Promise<void>;
  /** The draft is gone, the text is still here: save it as a draft of its own. */
  saveAsNew(): Promise<void>;
  /** Deletes the draft. False when the API refused, and saving carries on. */
  delete(): Promise<boolean>;
  /** The draft was scheduled, its post changed, or it was moved to drafts (null). */
  setPost(post: Post | null): void;
}

const DEFAULT_SAVE_AFTER_MS = 800;
const DEFAULT_RETRY_AFTER_MS = [2_000, 5_000, 15_000];

/** Drafts opened before, so opening one again shows its text at once while a fresh copy is read. */
const opened = new Map<string, Draft>();
const OPENED_MAX = 30;

function remember(draft: Draft): void {
  opened.delete(draft.id);
  opened.set(draft.id, draft);
  if (opened.size > OPENED_MAX) opened.delete(opened.keys().next().value as string);
}

/** For tests: forget every opened draft. */
export function forgetOpenedDrafts(): void {
  opened.clear();
}

/**
 * `startWith` is the id of the draft this saver is for, or null for a new
 * draft. With an id, the very first thing shown is that draft loading (or its
 * text, if it was opened before), never a blank draft that could be typed in.
 */
export function createDraftSaver(deps: SaverDeps, startWith: string | null = null): DraftSaver {
  const saveAfterMs = deps.saveAfterMs ?? DEFAULT_SAVE_AFTER_MS;
  const retryAfterMs = deps.retryAfterMs ?? DEFAULT_RETRY_AFTER_MS;

  // The working state. `saved` is the title and text the API holds.
  let id: string | null = null;
  let created = false;
  let revision: number | null = null;
  let title = '';
  let text = '';
  let saved = { title: '', text: '' };
  let busy = false;
  /** Saving waits for the person: a newer save exists, the draft is gone, or it is being deleted. */
  let blocked = false;
  let deleting = false;
  let saveTimer: ReturnType<typeof setTimeout> | undefined;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let retries = 0;
  /** Each `open` gets a number. An answer for an older open is ignored. */
  let opening = 0;
  /** Goes up with every change typed and every save taken, so a read that was slow can tell it is out of date. */
  let edits = 0;
  /** What each try at the first save sent. A try whose answer was lost may still have reached the API. */
  let firstSaves: Array<{ title: string; text: string }> = [];
  /** How many times a new id was chosen because the first one was taken. */
  let idTries = 0;
  /** The save that is running, so a delete can wait for it. */
  let running: Promise<void> | null = null;
  /**
   * True when this new draft began from kept text that already had an id: its first save was sent
   * before (in a session that ended) and may have reached the API.
   */
  let resumedFirstSave = false;
  let post: Post | null = null;

  let shown: Snapshot = {
    phase: 'ready',
    saveState: 'idle',
    id: null,
    title: '',
    text: '',
    exists: false,
    keptText: false,
    other: null,
    settleFailed: false,
    textReplacements: 0,
    revision: null,
    post: null,
  };
  const listeners = new Set<() => void>();
  if (startWith !== null) {
    const cached = opened.get(startWith);
    const hasKept = deps.kept.read(startWith) !== null || deps.kept.read(null)?.id === startWith;
    shown =
      cached && !hasKept
        ? { ...shown, id: startWith, exists: true, title: cached.title, text: cached.text, saveState: 'saved', revision: cached.revision, post: cached.post }
        : { ...shown, id: startWith, exists: true, phase: 'loading' };
  }

  function show(change: Partial<Snapshot> = {}): void {
    shown = { ...shown, id, title, text, exists: created, revision, post, ...change };
    for (const listener of listeners) listener();
  }

  function keep(): void {
    deps.kept.write(created ? id : null, { id, title, text, revision });
  }

  function adopt(draft: Draft): void {
    revision = draft.revision;
    post = draft.post;
    saved = { title: draft.title, text: draft.text };
    remember(draft);
  }

  /** Puts a title and text on screen from outside the editor. */
  function replaceText(next: { title: string; text: string }, change: Partial<Snapshot> = {}): void {
    title = next.title;
    text = next.text;
    show({ textReplacements: shown.textReplacements + 1, ...change });
  }

  const isSaved = () => (created ? title === saved.title && text === saved.text : title === '' && text === '');

  /** Starts a save unless one is running. The one way in: it remembers the running save. */
  function save(): Promise<void> {
    if (busy || blocked) return running ?? Promise.resolve();
    running = send().finally(() => {
      running = null;
    });
    return running;
  }

  async function send(): Promise<void> {
    if (busy || blocked) return;
    clearTimeout(saveTimer);
    clearTimeout(retryTimer);
    if (isSaved()) {
      show({ saveState: created ? 'saved' : 'idle' });
      return;
    }
    if (deps.storedLength(text) > deps.textMax) {
      show({ saveState: 'too_long' });
      return;
    }
    busy = true;
    show({ saveState: 'saving' });
    // What was on screen when this save started, and the same text in a form the API can hold.
    const typed = { title, text };
    const sent = { title: deps.storable(typed.title), text: deps.storable(typed.text) };
    try {
      let answer: Draft;
      if (!created) {
        id ??= deps.newId();
        keep();
        firstSaves.push(sent);
        const { draft, existed } = await deps.api.create({ id, ...sent });
        created = true;
        revision = draft.revision;
        deps.kept.clear(null);
        keep();
        deps.onCreated?.(id, existed);
        if (existed && (draft.title !== sent.title || draft.text !== sent.text)) {
          saved = { title: draft.title, text: draft.text };
          busy = false;
          const ours =
            firstSaves.some((earlier) => earlier.title === draft.title && earlier.text === draft.text) ||
            // After a reload nothing remembers what the first try sent. A draft still at its first save
            // was changed by nobody since, so it is that try's text.
            (resumedFirstSave && draft.revision === 1);
          if (ours) {
            // An earlier try from this browser did reach the API. Its text is ours: carry on from it.
            firstSaves = [];
            return send();
          }
          // The draft has changed since it was made here. The person chooses which text stays.
          blocked = true;
          show({ saveState: 'changed_elsewhere', other: { title: draft.title, text: draft.text } });
          return;
        }
        firstSaves = [];
        answer = draft;
      } else {
        answer = await deps.api.save(id as string, { ...sent, revision: revision as number });
        revision = answer.revision;
      }
      post = answer.post;
      // Compared with what was typed, not with the API's answer, so a repaired character never starts a second save.
      saved = typed;
      edits += 1;
      remember({ ...answer, title: typed.title, text: typed.text });
      deps.onSaved?.(answer);
    } catch (problem) {
      busy = false;
      if (deps.isConflict(problem) && !created && idTries < 2) {
        // Something else already uses the id chosen here. Choose another and send again, a few times at most.
        idTries += 1;
        id = null;
        firstSaves = [];
        return send();
      }
      if (deps.isConflict(problem) && created) {
        blocked = true;
        let newest: Draft | null = null;
        try {
          newest = await deps.api.read(id as string);
        } catch {
          // The choice below still works without the other text.
        }
        if (newest && newest.title === sent.title && newest.text === sent.text) {
          // The API already holds exactly this text: an earlier save of it got there first (from a screen
          // just left, or a save whose answer was lost). Nothing differs, so there is nothing to ask.
          revision = newest.revision;
          post = newest.post;
          saved = typed;
          edits += 1;
          remember({ ...newest, title: typed.title, text: typed.text });
          blocked = false;
          if (isSaved()) {
            deps.kept.clear(id);
            show({ saveState: 'saved', other: null });
            return;
          }
          keep();
          return send();
        }
        // Shown with the other text when it could be read, so the choice is not made blind.
        show({ saveState: 'changed_elsewhere', other: newest ? { title: newest.title, text: newest.text } : null });
      } else if (deps.isNotFound(problem)) {
        blocked = true;
        if (id) opened.delete(id);
        show({ saveState: 'gone' });
      } else {
        show({ saveState: 'failed' });
        const wait = retryAfterMs[retries];
        if (wait !== undefined) {
          retries += 1;
          retryTimer = setTimeout(() => void save(), wait);
        }
      }
      return;
    }
    busy = false;
    retries = 0;
    if (isSaved()) {
      deps.kept.clear(id);
      show({ saveState: 'saved' });
      return;
    }
    keep();
    return send();
  }

  /** Text kept for a draft: under its own id, or from a first save whose answer never arrived. */
  function keptFor(draftId: string): KeptText | null {
    const own = deps.kept.read(draftId);
    if (own) return own;
    const fresh = deps.kept.read(null);
    if (fresh?.id !== draftId) return null;
    // It was typed on top of the first save, which is revision 1. From now on it is kept under the draft's id.
    const moved = { ...fresh, revision: 1 };
    deps.kept.write(draftId, moved);
    deps.kept.clear(null);
    return moved;
  }

  return {
    snapshot: () => shown,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    async open(draftId) {
      if (draftId === null) {
        if (created || title !== '' || text !== '') return;
        const kept = deps.kept.read(null);
        if (kept) {
          id = kept.id;
          resumedFirstSave = kept.id !== null;
          replaceText(kept);
          await save();
        }
        return;
      }
      if (created && id === draftId && (revision !== null || shown.phase === 'loading')) return;
      const mine = ++opening;
      const editsAtStart = edits;
      id = draftId;
      created = true;
      const cached = opened.get(draftId);
      const hasKept = deps.kept.read(draftId) !== null || deps.kept.read(null)?.id === draftId;
      if (cached && !hasKept) {
        // Opened before: its text shows at once, and a fresh copy is read behind it.
        adopt(cached);
        replaceText(cached, { phase: 'ready', saveState: 'saved' });
      } else {
        show({ phase: 'loading' });
      }
      let draft: Draft;
      try {
        draft = await deps.api.read(draftId);
      } catch (problem) {
        if (mine !== opening) return;
        const kept = keptFor(draftId);
        if (deps.isNotFound(problem)) opened.delete(draftId);
        if (deps.isNotFound(problem) && kept) {
          // The draft is gone, but text typed here was never saved. Show it, and offer to save it as a new draft.
          // The kept copy stays as it is, with the save it was typed on top of.
          blocked = true;
          revision = kept.revision;
          replaceText(kept, { phase: 'ready', saveState: 'gone' });
          return;
        }
        if (cached && !deps.isNotFound(problem) && shown.phase === 'ready') return;
        show({ phase: deps.isNotFound(problem) ? 'missing' : 'load_failed', keptText: kept !== null });
        return;
      }
      if (mine !== opening) return;
      // The person typed, or a save went through, while this copy was being read: it is out of date.
      // Their text stays, and the API judges the next save.
      if (edits !== editsAtStart) return;
      const kept = keptFor(draftId);
      adopt(draft);
      if (kept && (kept.title !== draft.title || kept.text !== draft.text)) {
        if (kept.revision === null) {
          // Nothing says which save this text was typed on top of, so it cannot be judged. The person chooses.
          blocked = true;
          replaceText(kept, { phase: 'ready', saveState: 'changed_elsewhere', other: { title: draft.title, text: draft.text } });
          return;
        }
        // The kept text was typed on top of an earlier save. The API decides whether it is still the newest.
        revision = kept.revision;
        replaceText(kept, { phase: 'ready' });
        keep();
        await save();
        return;
      }
      deps.kept.clear(draftId);
      if (shown.phase === 'ready' && title === draft.title && text === draft.text) {
        show({ saveState: 'saved' });
      } else {
        replaceText(draft, { phase: 'ready', saveState: 'saved' });
      }
    },

    change(next) {
      if ((next.title ?? title) === title && (next.text ?? text) === text) return;
      if (next.title !== undefined) title = next.title;
      if (next.text !== undefined) text = next.text;
      edits += 1;
      // A new draft emptied again has nothing worth keeping.
      if (!created && title === '' && text === '') deps.kept.clear(null);
      else keep();
      if (blocked) {
        show();
        return;
      }
      retries = 0;
      show({ saveState: deps.storedLength(text) > deps.textMax ? 'too_long' : 'unsaved' });
      clearTimeout(saveTimer);
      clearTimeout(retryTimer);
      saveTimer = setTimeout(() => void save(), saveAfterMs);
    },

    flush: () => save(),

    async settle(keepWhich) {
      if (!id) return;
      let newest: Draft;
      try {
        newest = await deps.api.read(id);
      } catch (problem) {
        show(deps.isNotFound(problem) ? { saveState: 'gone', settleFailed: false } : { saveState: 'changed_elsewhere', settleFailed: true });
        return;
      }
      adopt(newest);
      edits += 1;
      blocked = false;
      if (keepWhich === 'theirs') {
        deps.kept.clear(id);
        replaceText(newest, { saveState: 'saved', other: null, settleFailed: false });
        return;
      }
      show({ other: null, settleFailed: false });
      await save();
    },

    async saveAsNew() {
      deps.kept.clear(id);
      if (id) opened.delete(id);
      id = null;
      created = false;
      revision = null;
      saved = { title: '', text: '' };
      firstSaves = [];
      idTries = 0;
      blocked = false;
      show();
      await save();
    },

    async delete() {
      if (!id || deleting) return false;
      const wasBlocked = blocked;
      deleting = true;
      // What was typed is sent first, so Undo brings back the draft as the person last saw it.
      await save();
      // False when that save did not land (the text is too long, a newer save exists, or the API did not answer).
      const landed = isSaved();
      clearTimeout(saveTimer);
      clearTimeout(retryTimer);
      blocked = true;
      try {
        await deps.api.delete(id);
      } catch (problem) {
        if (!deps.isNotFound(problem)) {
          // The draft is still there. Saving carries on as before, with any text typed before the delete.
          blocked = wasBlocked;
          deleting = false;
          void save();
          return false;
        }
      }
      if (landed) {
        deps.kept.clear(id);
        if (deps.kept.read(null)?.id === id) deps.kept.clear(null);
      }
      // Text the API never took stays kept in the browser: after Undo, opening the draft brings it back.
      opened.delete(id);
      return true;
    },

    setPost(next) {
      post = next;
      const cached = id ? opened.get(id) : undefined;
      if (cached) remember({ ...cached, post: next });
      show();
    },
  };
}
