'use client';

import { DRAFT_IMAGES_MAX } from '@builtiz/connectors/rules';
import type { AttachedMedia, SocialNetwork } from '@builtiz/contracts';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { addedSaid, movedImage, movedSaid, removedWords, withFirstImages, withImageAt, withoutImages, withoutVideos, withTick } from './draft-images';
import type { DraftSaver } from './draft-saver';
import { ApiProblem } from './drafts-api';
import { createImageUploads, isImageFile, notAddedSaid, uploadingSaid, type ImageUploads, type Upload } from './image-uploads';
import { deleteMedia, partsToSend, putFile, putParts, readMedia, startUpload, uploadDone } from './media-api';
import { keptUploads } from './kept-uploads';
import { wholePane } from './post-rows';
import { theSession } from './session-store';
import { say } from './toasts';
import { outcomeOf, takeInto, whenLoaded, type DraftWork } from './upload-keeper';

/**
 * The open draft's images for the composer: the upload store bound to the account the draft was opened for, and
 * each change of the strip as one call on the draft's saver. The rules are plain code (lib/image-uploads.ts,
 * lib/draft-images.ts, lib/draft-saver.ts); this only joins them to the browser.
 */
export interface ComposerImages {
  uploads: Upload[];
  /** The newest change of the strip, for its one polite live region. */
  said: string;
  /** How many more images the post holds, counting the ones still uploading. */
  room: number;
  add(files: readonly File[]): void;
  reuse(media: AttachedMedia): boolean;
  retry(key: string): void;
  dismiss(key: string): void;
  remove(id: string): void;
  move(id: string, to: number, quiet?: boolean): void;
  describe(id: string, description: string): void;
  tick(network: SocialNetwork, id: string, on: boolean): void;
  withoutImages(network: SocialNetwork): void;
  /** The network posts its images without the videos (a network that takes no video yet). */
  withoutVideos(network: SocialNetwork): void;
  firstImages(network: SocialNetwork): void;
  say(words: string): void;
}

const EMPTY: Upload[] = [];

export function useComposerImages(saver: DraftSaver, owner: string | null, online: boolean, videos = false): ComposerImages {
  const [said, setSaid] = useState('');
  const saverRef = useRef(saver);
  saverRef.current = saver;
  const videosRef = useRef(videos);
  videosRef.current = videos;
  // Taken from the tab's keeper when the composer is on the page, and left with it when the composer closes: files
  // still uploading go on and join this draft, and the draft opened again takes them back (lib/upload-keeper.ts).
  // In an effect, so a store that was stopped is never the one in use (React mounts a screen twice in development).
  const [store, setStore] = useState<ImageUploads<File> | null>(null);
  useEffect(() => {
    const work: DraftWork = {
      key: saver,
      owner,
      draftId: () => saver.snapshot().id,
      take: takeInto(saver, () => theSession().stillSignedInAs(owner), DRAFT_IMAGES_MAX),
      flush: () => saver.flush(),
      outcome: (id) => outcomeOf(saver, id),
      deleted: () => saver.deleted(),
      watch: (run) => whenLoaded(saver, run),
    };
    const make = (onReady: Parameters<typeof createImageUploads<File>>[1]) => createImageUploads<File>(
        {
          api: {
            start: (contentType, bytes) => startUpload(contentType, bytes, owner),
            put: (uploadUrl, file, contentType, onProgress, signal) => putFile(uploadUrl, file, contentType, onProgress, signal),
            putParts: (parts, file, onProgress, signal) => putParts(parts, file, onProgress, signal),
            partsToSend: (id, bytes) => partsToSend(id, bytes, owner),
            done: (id, parts) => uploadDone(id, owner, parts),
            read: (id) => readMedia(id, owner),
            remove: (id) => deleteMedia(id, owner),
          },
          statusOf: (problem) => (problem instanceof ApiProblem ? problem.status : null),
          wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
          online: () => navigator.onLine,
          visible: () => !document.hidden,
          newKey: () => crypto.randomUUID(),
          preview: (file) => URL.createObjectURL(file),
          release: (preview) => URL.revokeObjectURL(preview),
          videos: () => videosRef.current,
        },
        onReady,
      );
    const made = keptUploads().open(work, make, (image, upload) => {
      const count = saver.snapshot().media.length;
      setSaid(addedSaid(upload.name, count, count, image.kind));
    });
    setStore(made);
    return () => keptUploads().leave(work);
  }, [owner, saver]);
  useEffect(() => {
    if (online) store?.resume();
  }, [online, store]);
  const subscribe = useCallback((changed: () => void) => store?.subscribe(changed) ?? (() => {}), [store]);
  const uploads = useSyncExternalStore(subscribe, () => store?.snapshot() ?? EMPTY, () => EMPTY);

  // A file refused is said once, as its tile first shows it.
  const refusedSaid = useRef(new Set<string>());
  useEffect(() => {
    for (const upload of uploads) {
      if (upload.state !== 'refused' || refusedSaid.current.has(upload.key)) continue;
      refusedSaid.current.add(upload.key);
      setSaid(notAddedSaid(upload.name, upload.problem ?? ''));
    }
  }, [uploads]);

  const media = (): AttachedMedia[] => saverRef.current.snapshot().media;
  const pending = uploads.filter((upload) => upload.state !== 'refused').length;
  const room = Math.max(0, DRAFT_IMAGES_MAX - saver.snapshot().media.length - pending);

  const add = useCallback(
    (files: readonly File[]) => {
      const images = files.filter((file) => isImageFile(file, videosRef.current));
      const others = files.length - images.length;
      if (!store) return;
      const waiting = store.snapshot().filter((upload) => upload.state !== 'refused').length;
      const capped = images.length > 0 ? store.add(images, Math.max(0, DRAFT_IMAGES_MAX - media().length - waiting)) : null;
      if (capped) say(capped, { tone: 'news' });
      else if (others > 0) {
        const takes = videosRef.current ? 'Builtiz takes images and videos here.' : 'Builtiz takes images here.';
        say(`${takes} ${others === 1 ? 'That file was not added.' : 'Those files were not added.'}`, { tone: 'news' });
      }
      if (images.length > 0 && !capped) setSaid(images.length === 1 ? uploadingSaid(images[0]!.name) : `${images.length} ${videosRef.current ? 'files' : 'images'}, uploading`);
    },
    [store],
  );

  const reuse = useCallback((image: AttachedMedia) => {
    const snap = saver.snapshot();
    if (saverRef.current !== saver || !theSession().stillSignedInAs(owner) || saver.deleted() ||
      snap.phase !== 'ready' || !wholePane(snap).editable || (snap.saveState === 'changed_elsewhere' || snap.saveState === 'gone') ||
      snap.media.some(item => item.id === image.id) || (image.kind === 'video' && !videosRef.current)) return false;
    const waiting = store?.snapshot().filter(upload => upload.state !== 'refused').length ?? 0;
    if (snap.media.length + waiting >= DRAFT_IMAGES_MAX) return false;
    saver.change({ media: [...snap.media, image] });
    setSaid(addedSaid(image.kind === 'video' ? 'Video' : 'Image', snap.media.length + 1, snap.media.length + 1, image.kind));
    return true;
  }, [store, saver, owner]);

  const remove = useCallback((id: string) => {
    const snap = saverRef.current.snapshot();
    const at = snap.media.findIndex((image) => image.id === id);
    if (at < 0) return;
    const image = snap.media[at]!;
    const choices = snap.mediaChoices;
    saverRef.current.change({ media: snap.media.filter((one) => one.id !== id) });
    setSaid(removedWords(at + 1, image.kind));
    say(removedWords(at + 1, image.kind), {
      tone: 'done',
      undo: () => {
        const now = saverRef.current.snapshot();
        if (now.media.length >= DRAFT_IMAGES_MAX) return;
        // The image goes back where it was, with the ticks each network had.
        saverRef.current.change({ media: withImageAt(now.media, image, at), mediaChoices: choices });
      },
    });
  }, []);

  const move = useCallback((id: string, to: number, quiet = false) => {
    const now = media();
    const from = now.findIndex((image) => image.id === id);
    const next = movedImage(now, id, to);
    if (from < 0 || next.every((image, index) => image.id === now[index]!.id)) return;
    saverRef.current.change({ media: next });
    if (!quiet) setSaid(movedSaid(from + 1, to + 1, next.length, now[from]!.kind));
  }, []);

  const describe = useCallback((id: string, description: string) => {
    saverRef.current.change({ media: media().map((image) => (image.id === id ? { ...image, description } : image)) });
  }, []);

  const tick = useCallback((network: SocialNetwork, id: string, on: boolean) => {
    const snap = saverRef.current.snapshot();
    saverRef.current.change({ mediaChoices: withTick(snap, network, id, on) });
  }, []);
  const without = useCallback((network: SocialNetwork) => saverRef.current.change({ mediaChoices: withoutImages(saverRef.current.snapshot().mediaChoices, network) }), []);
  const first = useCallback((network: SocialNetwork) => saverRef.current.change({ mediaChoices: withFirstImages(saverRef.current.snapshot().mediaChoices, network) }), []);

  const retry = useCallback((key: string) => store?.retry(key), [store]);
  const dismiss = useCallback((key: string) => store?.remove(key), [store]);
  const withoutVideo = useCallback((network: SocialNetwork) => saverRef.current.change({ mediaChoices: withoutVideos(saverRef.current.snapshot(), network) }), []);
  return { uploads, said, room, add, reuse, retry, dismiss, remove, move, describe, tick, withoutImages: without, withoutVideos: withoutVideo, firstImages: first, say: setSaid };
}
