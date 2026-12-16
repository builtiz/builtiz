import { DRAFT_IMAGES_MAX } from '@builtiz/connectors/rules';
import type { AttachedMedia } from '@builtiz/contracts';
import type { DraftSaver } from './draft-saver';
import { notAddedSaid, type ImageUploads, type PickedFile, type Upload } from './image-uploads';

/**
 * Uploads outlive the composer. A person who leaves the screen while a file uploads loses nothing: the upload goes
 * on, the file joins the draft it was added to (through that draft's own saver, which is saved at once), and a
 * message says so. A draft opened again takes its uploads back, tiles and all, and from then only the saver on
 * screen is written to. Plain code: lib/use-composer-images.ts joins it to the browser.
 */

/** The draft a file was added to: its saver, as much as the keeper uses of it. */
export interface DraftWork {
  /** The saver itself: the same one opened twice (React mounts a screen twice in development) is the same work. */
  key: object;
  /** The account the draft was opened for. Uploads never move to another account's screen. */
  owner: string | null;
  draftId(): string | null;
  /**
   * Adds a checked file to the draft. False: the draft cannot take it (deleted, or another account's now), and the
   * file is deleted without a word. `full`: the post holds all it can; the file is deleted and the person is told.
   * `later`: the draft is still loading.
   */
  take(image: AttachedMedia): boolean | 'later' | 'full';
  /** True once the person deleted the draft: its uploads end with it. */
  deleted(): boolean;
  /** Runs `run` when the draft has loaded, so a file that waited for it joins. Answers how to stop. */
  watch(run: () => void): () => void;
  /** Sends the draft's changes now. */
  flush(): Promise<void>;
  /** After a flush: whether the draft the API holds has the file, could not be saved, or is gone. */
  outcome(imageId: string): SavedOutcome;
}

export type SavedOutcome = 'saved' | 'not_saved' | 'gone';

export interface UploadKeeper<F extends PickedFile> {
  /** The uploads of a draft on screen: the ones still under way for it, or new ones made by `make`. */
  open(work: DraftWork, make: (onReady: (image: AttachedMedia, upload: Upload) => boolean | 'later') => ImageUploads<F>, onAdded: (image: AttachedMedia, upload: Upload) => void): ImageUploads<F>;
  /** The draft's screen closed. Files under way go on; with none, nothing is kept. */
  leave(work: DraftWork): void;
  /** How many files, on any draft, are not on their draft yet. Closing the tab would lose them. */
  notReady(): number;
  /** How many files are still on their way to this draft: deleting it ends them. */
  notReadyFor(draftId: string): number;
  /** The draft was deleted from a list, with no screen showing it: its uploads end now. Answers how many were under way. */
  forget(draftId: string): number;
  /** The connection is back. */
  resume(): void;
  /** The person signed out: every upload ends and what was sent is deleted. */
  stopAll(): void;
}

export const stillUploadingAway = (count: number) =>
  count === 1 ? '1 file is still uploading. Builtiz adds it to your draft when it is ready.' : `${count} files are still uploading. Builtiz adds them to your draft when they are ready.`;
export const addedAway = (name: string) => `${name} was added to your draft.`;
export const postFullAway = (name: string) => `${name} was not added. Your post already holds ${DRAFT_IMAGES_MAX} files.`;
export const notSavedAway = (name: string) => `${name} is ready, but Builtiz couldn't save your draft. Open the draft to check it.`;
export const notFinishedAway = (name: string) => `${name} did not finish uploading. Open its draft and press Try again.`;
/**
 * After Undo brings back a draft deleted while files were uploading to it: those files ended with the delete (their
 * upload cannot go on for a draft that is gone), so the person is told to add them again. Null when none were lost.
 */
export const backWithoutFiles = (count: number): string | null =>
  count === 0 ? null : count === 1 ? "Your draft is back, but the file that was still uploading isn't. Add it again." : `Your draft is back, but the ${count} files that were still uploading aren't. Add them again.`;
/** Signing out while files upload: the question, with the count, as closing the tab asks. */
export const signOutUploading = (count: number) => (count === 1 ? 'Sign out and stop uploading 1 file?' : `Sign out and stop uploading ${count} files?`);
export const signOutStops = (count: number) =>
  count === 1 ? "Signing out stops it, and it isn't added to your draft. You can't undo this." : "Signing out stops them, and they aren't added to your drafts. You can't undo this.";
/** Said in the question about unsaved text when files are uploading too: one answer settles both. */
export const alsoStopsUploads = (count: number) => (count === 1 ? 'Signing out also stops 1 file that is still uploading.' : `Signing out also stops ${count} files that are still uploading.`);

interface Kept<F extends PickedFile> {
  work: DraftWork;
  uploads: ImageUploads<F>;
  /** The open screen's word that a file joined; null while no screen shows this draft. */
  onAdded: ((image: AttachedMedia, upload: Upload) => void) | null;
  /** While away: stops listening to the uploads. */
  unwatch: (() => void) | null;
  /** Stops listening for the draft to load. */
  unwatchWork: (() => void) | null;
  /** Refused files the person has been told of. */
  told: Set<string>;
}

export function createUploadKeeper<F extends PickedFile>(deps: { say(words: string, tone: 'news' | 'worked' | 'failed'): void }): UploadKeeper<F> {
  let kept: Kept<F>[] = [];

  const drop = (one: Kept<F>) => {
    kept = kept.filter((other) => other !== one);
    one.unwatch?.();
    one.unwatch = null;
    one.unwatchWork?.();
    one.unwatchWork = null;
    one.uploads.stop();
  };
  /** The draft's saver is followed for as long as its uploads are kept, on screen or not. */
  const follow = (one: Kept<F>) => {
    one.unwatchWork?.();
    one.unwatchWork = one.work.watch(() => one.uploads.resume());
  };

  /** While away: a refused file is said once; one that trying again cannot help is let go; with nothing left, nothing is kept. */
  function tidy(one: Kept<F>): void {
    if (one.onAdded || !kept.includes(one)) return;
    for (const upload of one.uploads.snapshot()) {
      if (upload.state !== 'refused' || one.told.has(upload.key)) continue;
      one.told.add(upload.key);
      // Try again needs the draft's screen: a new draft that was never saved has none to open again.
      if (upload.canRetry && one.work.draftId() !== null) deps.say(notFinishedAway(upload.name), 'failed');
      else {
        deps.say(notAddedSaid(upload.name, upload.problem ?? ''), 'failed');
        one.uploads.remove(upload.key);
      }
    }
    if (one.uploads.held() === 0) drop(one);
  }

  return {
    open(work, make, onAdded) {
      const id = work.draftId();
      const found = kept.find((one) => one.work.owner === work.owner && (one.work.key === work.key || (id !== null && one.work.draftId() === id)));
      if (found) {
        found.unwatch?.();
        found.unwatch = null;
        found.work = work;
        found.onAdded = onAdded;
        follow(found);
        // A file that was ready while no screen could take it joins now.
        found.uploads.resume();
        return found.uploads;
      }
      const one: Kept<F> = { work, onAdded, unwatch: null, unwatchWork: null, told: new Set(), uploads: null as never };
      one.uploads = make((image, upload) => {
        const taken = one.work.take(image);
        if (taken === 'full') {
          // On screen the strip already shows the post is full; away, the person was told the file would be added.
          if (!one.onAdded) deps.say(postFullAway(upload.name), 'failed');
          return false;
        }
        if (taken !== true) return taken;
        if (one.onAdded) one.onAdded(image, upload);
        else {
          // Nobody is looking at this draft: it is saved now, and the person is told where the file went only once
          // the API holds it. A draft that could not be saved says so; one the person deleted says nothing.
          const work = one.work;
          const told = () => {
            const outcome = work.outcome(image.id);
            if (outcome === 'saved') deps.say(addedAway(upload.name), 'worked');
            else if (outcome === 'not_saved') deps.say(notSavedAway(upload.name), 'failed');
          };
          void work.flush().then(told, told);
        }
        return true;
      });
      kept.push(one);
      follow(one);
      return one.uploads;
    },
    leave(work) {
      const one = kept.find((other) => other.work.key === work.key);
      if (!one) return;
      one.onAdded = null;
      // The person deleted the draft: its uploads end with it, and nothing is promised.
      if (one.work.deleted()) {
        drop(one);
        return;
      }
      // What the person saw refused is told; a refusal trying again cannot help is let go with the screen.
      for (const upload of one.uploads.snapshot()) {
        if (upload.state !== 'refused') continue;
        one.told.add(upload.key);
        if (!upload.canRetry || one.work.draftId() === null) one.uploads.remove(upload.key);
      }
      if (one.uploads.held() === 0) {
        drop(one);
        return;
      }
      const under = one.uploads.pending();
      if (under > 0) deps.say(stillUploadingAway(under), 'news');
      one.unwatch = one.uploads.subscribe(() => tidy(one));
    },
    notReady: () => kept.reduce((sum, one) => sum + one.uploads.pending(), 0),
    notReadyFor: (draftId) => kept.filter((one) => one.work.draftId() === draftId).reduce((sum, one) => sum + one.uploads.pending(), 0),
    forget(draftId) {
      let ended = 0;
      for (const one of kept.filter((other) => other.work.draftId() === draftId)) {
        ended += one.uploads.pending();
        drop(one);
      }
      return ended;
    },
    resume() {
      for (const one of kept) one.uploads.resume();
    },
    stopAll() {
      for (const one of [...kept]) drop(one);
    },
  };
}

/**
 * How a draft's saver takes a checked file. `theirs`: the browser is still signed in as the account the draft was
 * opened for. A draft still loading answers `later`; one that is full, missing or gone refuses, and the file is deleted.
 */
export function takeInto(saver: Pick<DraftSaver, 'snapshot' | 'change' | 'deleted'>, theirs: () => boolean, max: number): (image: AttachedMedia) => boolean | 'later' | 'full' {
  return (image) => {
    if (!theirs() || saver.deleted()) return false;
    const now = saver.snapshot();
    if (now.phase === 'loading' || now.phase === 'load_failed') return 'later';
    if (now.phase !== 'ready' || now.saveState === 'gone') return false;
    if (now.media.some((one) => one.id === image.id)) return true;
    if (now.media.length >= max) return 'full';
    saver.change({ media: [...now.media, image] });
    return true;
  };
}

/** What became of a file handed to a draft, read after the draft was sent. */
export function outcomeOf(saver: Pick<DraftSaver, 'snapshot' | 'deleted'>, imageId: string): SavedOutcome {
  const now = saver.snapshot();
  if (saver.deleted() || now.saveState === 'gone' || now.phase === 'missing') return 'gone';
  return now.saveState === 'saved' && now.media.some((one) => one.id === imageId) ? 'saved' : 'not_saved';
}

/** Tells `run` each time the draft finishes loading (`DraftWork.watch`). */
export function whenLoaded(saver: Pick<DraftSaver, 'snapshot' | 'subscribe'>, run: () => void): () => void {
  let phase = saver.snapshot().phase;
  return saver.subscribe(() => {
    const now = saver.snapshot().phase;
    if (now === phase) return;
    phase = now;
    if (now === 'ready') run();
  });
}
