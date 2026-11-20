'use client';

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createDraftSaver, type DraftSaver, type Snapshot } from './draft-saver';
import {
  clearBackup,
  createDraft,
  deleteDraft,
  isNotFound,
  isStale,
  newId,
  readBackup,
  readDraft,
  saveDraft,
  storable,
  storedLength,
  TEXT_MAX,
  writeBackup,
} from './drafts';
import { draftCreated, draftSaved } from './drafts-store';

/** The saver of the draft that is open on screen, so a delete from the list can go through it. */
let onScreenSaver: DraftSaver | null = null;

/**
 * Deletes a draft through its open composer: what was typed is saved first and
 * saving stops. Null when that draft is not the open one.
 */
export function removeOpenDraft(id: string): Promise<boolean> | null {
  return onScreenSaver?.snapshot().id === id ? onScreenSaver.remove() : null;
}

/** Sends what is typed in the open draft, if it is this one, so an action on it works on the newest text. */
export async function flushOpenDraft(id: string): Promise<void> {
  if (onScreenSaver?.snapshot().id === id) await onScreenSaver.flush();
}

/**
 * Connects the draft saver (plain code, tested by itself) to the browser: the
 * API, the kept text, the list on screen, and the moments a save must be sent
 * at once (leaving the screen, closing the tab, the connection coming back).
 */
export function useDraftSaver(draftId: string | undefined): { saver: DraftSaver; draft: Snapshot } {
  const onScreen = useRef(true);
  const [saver] = useState(() =>
    createDraftSaver({
      api: { read: readDraft, create: createDraft, save: saveDraft, remove: deleteDraft },
      kept: { read: readBackup, write: writeBackup, clear: clearBackup },
      newId,
      isNotFound,
      isStale,
      storable,
      storedLength,
      textMax: TEXT_MAX,
      onSaved: draftSaved,
      onCreated: (id, existed) => {
        if (!existed) draftCreated();
        // The address now names the draft, so a reload opens it. The screen stays as it is.
        if (onScreen.current) window.history.replaceState(null, '', `/drafts/${id}`);
      },
    }),
  );
  const draft = useSyncExternalStore(saver.subscribe, saver.snapshot, saver.snapshot);

  useEffect(() => {
    // Going back in the browser can show this screen again under a draft's address, with no id handed in.
    const fromAddress = window.location.pathname.match(/^\/drafts\/([0-9a-f-]{36})$/i)?.[1];
    void saver.open(draftId ?? fromAddress ?? null);
  }, [draftId, saver]);

  useEffect(() => {
    onScreen.current = true;
    onScreenSaver = saver;
    const send = () => void saver.flush();
    window.addEventListener('pagehide', send);
    window.addEventListener('online', send);
    return () => {
      window.removeEventListener('pagehide', send);
      window.removeEventListener('online', send);
      onScreen.current = false;
      if (onScreenSaver === saver) onScreenSaver = null;
      // Leaving the screen sends what is not saved yet. The kept text stays until the API has it.
      send();
    };
  }, [saver]);

  return { saver, draft };
}
