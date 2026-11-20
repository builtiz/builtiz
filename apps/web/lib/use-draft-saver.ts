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
import { draftSaved } from './drafts-store';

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
      onCreated: (id) => {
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
    const send = () => void saver.flush();
    window.addEventListener('pagehide', send);
    window.addEventListener('online', send);
    return () => {
      window.removeEventListener('pagehide', send);
      window.removeEventListener('online', send);
      onScreen.current = false;
      // Leaving the screen sends what is not saved yet. The kept text stays until the API has it.
      send();
    };
  }, [saver]);

  return { saver, draft };
}
