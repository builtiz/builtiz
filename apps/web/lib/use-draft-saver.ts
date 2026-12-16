'use client';

import { theSession } from './session-store';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createDraftSaver, type DetailsChange, type DraftSaver, type MediaChoiceChange, type MediaSave, type Snapshot, type VersionChange } from './draft-saver';
import { createDraft, deleteDraft, isNotFound, isConflict, newId, readDraft, saveDraft, storable, storedLength, TEXT_MAX } from './drafts-api';
import { browserStorage, keptStore } from './kept-text';
import { ownedBy } from './owned-work';
import { draftCreated, draftSaved, loadDrafts } from './drafts-store';
import { postDraftSaved } from './posts-store';
import type { Post, SocialNetwork } from '@builtiz/contracts';

/** The saver of the draft that is open on screen, so a delete from the list can go through it. */
let onScreenSaver: DraftSaver | null = null;

/**
 * Deletes a draft through its open composer: what was typed is saved first and
 * saving stops. Null when that draft is not the open one.
 */
export function deleteOpenDraft(id: string): Promise<boolean> | null {
  return onScreenSaver?.snapshot().id === id ? onScreenSaver.delete() : null;
}

/** The open draft, if it is this one, learns that one of its posts was made or changed (kept by id, lib/draft-saver.ts `withPost`). */
export function setOpenDraftPost(draftId: string, post: Post): void {
  if (onScreenSaver?.snapshot().id === draftId) onScreenSaver.upsertPost(post);
}

/** The open draft, if it is this one, learns that these posts were moved to drafts. */
export function removeOpenDraftPosts(draftId: string, ids: readonly string[]): void {
  if (onScreenSaver?.snapshot().id === draftId) onScreenSaver.removePosts(ids);
}

/** The open draft, if it is this one, learns every live post it has (after Schedule, for one). */
export function setOpenDraftPosts(draftId: string, posts: readonly Post[]): void {
  if (onScreenSaver?.snapshot().id === draftId) onScreenSaver.setPosts(posts);
}

/** The id of the draft that is open on screen, or null. */
export function openDraftId(): string | null {
  return onScreenSaver?.snapshot().id ?? null;
}

/** The posts of the draft that is open on screen. */
export function openDraftPosts(): Post[] {
  return onScreenSaver?.snapshot().posts ?? [];
}

/** Sends what is typed in the open draft, if it is this one, so an action on it works on the newest text. */
export async function flushOpenDraft(id: string): Promise<void> {
  if (onScreenSaver?.snapshot().id === id) await onScreenSaver.flush();
}

/** The id of the draft open on screen once the API has it, or null: an address may name it. */
export function savedOpenDraftId(): string | null {
  const shown = onScreenSaver?.snapshot();
  return shown?.exists ? shown.id : null;
}

/** Sends what is typed in whichever draft is open on screen, before the page leaves for a network's sign-in. */
export async function flushOnScreenDraft(): Promise<void> {
  await onScreenSaver?.flush();
}

/**
 * Connects the draft saver (plain code, tested by itself) to the browser: the
 * API, the kept text, the list on screen, and the moments a save must be sent
 * at once (leaving the screen, closing the tab, the connection coming back).
 */
export function useDraftSaver(
  draftId: string | undefined,
  /** Where the draft is open when not at its own address (a panel over the Calendar): told its id once it is saved, so that place's address can name it. */
  onCreatedElsewhere?: (id: string) => void,
): { saver: DraftSaver; draft: Snapshot } {
  const onScreen = useRef(true);
  const elsewhere = useRef(onCreatedElsewhere);
  elsewhere.current = onCreatedElsewhere;
  /** The account this draft was opened for. */
  const owned = useRef<string | null>(null);
  const [saver] = useState(() => {
    // This draft belongs to the account signed in when it was opened. Its saver sends nothing, and keeps text
    // nowhere else, once another account is signed in on this browser (lib/owned-work.ts).
    const owner = theSession().account();
    owned.current = owner;
    const stillTheirs = () => theSession().stillSignedInAs(owner);
    // Kept text is written only while the browser is still the owner's, so text they chose to delete stays deleted.
    const kept = keptStore(owner, browserStorage(), stillTheirs);
    return createDraftSaver(
      {
      // Checked twice: here in the browser, and by the API, which is told the account each call is meant for.
      api: ownedBy(owner, () => (stillTheirs() ? owner : null), {
        read: (id: string) => readDraft(id, owner),
        create: (draft: { id: string; title: string; text: string }) => createDraft(draft, owner),
        save: (id: string, change: { title: string; text: string; versions?: VersionChange; media?: MediaSave; mediaChoices?: MediaChoiceChange; networkDetails?: DetailsChange; formatted?: true; formattedVersions?: SocialNetwork[]; revision: number }) => saveDraft(id, change, owner),
        delete: (id: string) => deleteDraft(id, owner),
      }),
      kept: { read: kept.read, write: kept.write, clear: kept.clear },
      newId,
      isNotFound,
      isConflict,
      storable,
      storedLength,
      textMax: TEXT_MAX,
      // A scheduled draft is not in Drafts: its save only tells the Scheduled list whether it has changes.
      onSaved: (saved) => (saved.posts.length > 0 ? saved.posts.forEach(postDraftSaved) : draftSaved(saved)),
      onCreated: (id, existed) => {
        // An earlier try may or may not have been counted: when the draft was already there, the count is read again.
        if (existed) loadDrafts(true);
        else draftCreated();
        // The address now names the draft, so a reload opens it. The screen stays as it is.
        if (!onScreen.current) return;
        if (elsewhere.current) elsewhere.current(id);
        else window.history.replaceState(null, '', `/drafts/${id}`);
      },
      },
      draftId ?? null,
    );
  });
  const draft = useSyncExternalStore(saver.subscribe, saver.snapshot, saver.snapshot);

  useEffect(() => {
    // Going back in the browser can show this screen again under a draft's address, with no id handed in.
    // In a panel there is no draft address to read: the panel says which draft it holds.
    const fromAddress = elsewhere.current ? undefined : window.location.pathname.match(/^\/drafts\/([0-9a-f-]{36})$/i)?.[1];
    void saver.open(draftId ?? fromAddress ?? null);
  }, [draftId, saver]);

  useEffect(() => {
    onScreen.current = true;
    onScreenSaver = saver;
    // Signing out saves this draft first, and asks before deleting text that could not be saved. After a sign-in
    // that ended, signing in again sends what was held.
    const unsaved = () => ['unsaved', 'saving', 'failed', 'changed_elsewhere', 'gone', 'too_long'].includes(saver.snapshot().saveState);
    theSession().watchUnsaved({ flush: () => saver.flush(), hasUnsaved: unsaved });
    const stopResuming = theSession().onSignedInAgain(() => void saver.flush());
    const send = () => void saver.flush();
    window.addEventListener('pagehide', send);
    window.addEventListener('online', send);
    return () => {
      window.removeEventListener('pagehide', send);
      window.removeEventListener('online', send);
      onScreen.current = false;
      stopResuming();
      if (onScreenSaver === saver) {
        onScreenSaver = null;
        theSession().watchUnsaved(null);
      }
      // Leaving the screen sends what is not saved yet. The kept text stays until the API has it. Not after a
      // sign-out, or once someone else is signed in: then there is nothing of this person's left to send.
      if (theSession().stillSignedInAs(owned.current)) send();
    };
  }, [saver]);

  return { saver, draft };
}
