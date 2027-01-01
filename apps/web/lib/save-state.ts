import type { SaveState } from './draft-saver';

/**
 * What the open draft's header says about it, as plain code with a test (save-state.test.ts). The composer only shows
 * it. A state that needs the person is a pill in its own pair: rose for text Builtiz does not have, amber for offline
 * or edits a waiting post lacks, lilac while a post waits, green once posted.
 */
export type HeaderState =
  | { kind: 'saved'; words: 'Saved' }
  | { kind: 'saving'; words: 'Saving…' }
  | { kind: 'not-saved'; words: 'Not saved yet' }
  | { kind: 'offline'; words: 'Offline' }
  | { kind: 'offline-not-saved'; words: 'Offline · not saved yet' }
  | { kind: 'edited'; words: 'Edited · post not updated' }
  | { kind: 'scheduled' | 'posted'; words: string }
  | { kind: 'none' };

export function headerState({
  save,
  online,
  settled,
  changed,
}: {
  save: SaveState;
  online: boolean;
  /** The pill of a post that waits or was posted ("Scheduled · Wed, Nov 25, 9:05 AM", "Posted"), or null. */
  settled: { kind: 'scheduled' | 'posted'; pill: string } | null;
  /** A waiting post's draft has words the post lacks. */
  changed: boolean;
}): HeaderState {
  // Typed while offline: the browser keeps it, Builtiz does not have it yet.
  if (!online && (save === 'unsaved' || save === 'saving' || save === 'failed')) return { kind: 'offline-not-saved', words: 'Offline · not saved yet' };
  if (save === 'failed' || save === 'changed_elsewhere' || save === 'gone' || save === 'too_long') return { kind: 'not-saved', words: 'Not saved yet' };
  // Typed a moment ago: the save starts when typing stops.
  if (save === 'unsaved' || save === 'saving') return { kind: 'saving', words: 'Saving…' };
  if (save !== 'saved' && save !== 'idle') return { kind: 'none' };
  if (changed) return { kind: 'edited', words: 'Edited · post not updated' };
  if (settled) return { kind: settled.kind, words: settled.pill };
  if (!online) return { kind: 'offline', words: 'Offline' };
  return save === 'saved' ? { kind: 'saved', words: 'Saved' } : { kind: 'none' };
}

/**
 * The draft is saved again after a save failed since the last good one (also through Saving… after a retry or
 * coming back online): the green notice "Saved. Builtiz has your newest text." shows for a moment.
 */
export function savedAgain(failedSince: boolean, now: SaveState): boolean {
  return failedSince && now === 'saved';
}

/** Whether the browser is online, read from a window (or a stand-in in tests), and told when it changes. */
export function onlineSource(target: Pick<Window, 'addEventListener' | 'removeEventListener'> & { navigator: { onLine: boolean } }) {
  return {
    read: () => target.navigator.onLine,
    watch(changed: () => void): () => void {
      target.addEventListener('online', changed);
      target.addEventListener('offline', changed);
      return () => {
        target.removeEventListener('online', changed);
        target.removeEventListener('offline', changed);
      };
    },
  };
}
