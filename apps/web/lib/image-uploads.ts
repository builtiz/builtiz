/**
 * Images on their way to a draft: picked, sent straight to storage, checked by Builtiz, then handed to the draft.
 * Plain code with tests (image-uploads.test.ts); the strip only shows what this answers.
 *
 * The rules:
 * - Only an image Builtiz has checked goes on a draft (`onReady`). Until then it is a tile of its own here, and the
 *   draft saves without it.
 * - Images join the draft in the order they were picked, whichever finishes first. One that is refused keeps its
 *   tile, with a sentence and "Try again" or "Remove", and never holds the others back.
 * - More files than the post has room for: the first ones are added, and one sentence says so.
 * - Offline, picked files wait ("Offline · waiting to upload") and start when the connection is back; nothing is
 *   lost while the page stays open.
 * - The uploads belong to the account that picked them: every call names it (the `api` given in is bound to it).
 * - Videos (when this copy takes them, `videos`) go the same way, in parts; Builtiz then takes minutes to get one
 *   ready, so it is asked about less often and for longer.
 */

import { DRAFT_IMAGES_MAX, IMAGE_UPLOAD_MAX_BYTES, UPLOAD_CONTENT_TYPES, type UploadContentType } from '@builtiz/connectors/rules';
import { VIDEO_MAX_DURATION_MS, VIDEO_UPLOAD_CONTENT_TYPES, VIDEO_UPLOAD_MAX_BYTES, type AttachedMedia, type Media, type MediaProblem, type MediaUpload, type UploadPart, type VideoUploadContentType } from '@builtiz/contracts';

/** A picked file, as much as this code reads of it. */
export interface PickedFile {
  name: string;
  type: string;
  size: number;
}

export type UploadState = 'waiting' | 'uploading' | 'checking' | 'refused';

/** One tile that is not on the draft yet. */
export interface Upload {
  key: string;
  name: string;
  state: UploadState;
  /** The part sent, 0 to 1. */
  progress: number;
  /** Why it was refused, as a sentence. */
  problem: string | null;
  /** True when trying again can help (the connection, a full queue); false when the file itself is refused. */
  canRetry: boolean;
  /** An address of the picked file for the tile, in this browser only. */
  preview: string | null;
  /** True for a video: its tile shows the file as a video, and it takes minutes to get ready. */
  video: boolean;
}

export interface UploadDeps<F extends PickedFile = PickedFile> {
  api: {
    start(contentType: string, bytes: number): Promise<MediaUpload>;
    put(uploadUrl: string, file: F, contentType: string, onProgress: (part: number) => void, signal?: AbortSignal): Promise<void>;
    /** Sends a video in its parts, each to its own address; `onProgress` is told the part of the whole file sent. */
    putParts(parts: readonly UploadPart[], file: F, onProgress: (part: number) => void, signal?: AbortSignal): Promise<void>;
    /**
     * The parts of a video upload that stopped which are still to send, each with a new address. Refused with
     * status 404 or 409 when Builtiz no longer has that upload open.
     */
    partsToSend(id: string, bytes: number): Promise<UploadPart[]>;
    /** The file is in storage; for a video, `parts` is how many parts were sent. */
    done(id: string, parts?: number): Promise<Media>;
    read(id: string): Promise<Media>;
    /** Deletes an upload the person stopped, so it holds no place among their open uploads. */
    remove(id: string): Promise<void>;
  };
  /** The status of a refused call, or null when there was no answer. */
  statusOf(problem: unknown): number | null;
  wait(ms: number): Promise<void>;
  online(): boolean;
  newKey(): string;
  preview(file: F): string | null;
  release(preview: string): void;
  /** How many files are sent at once. */
  atOnce?: number;
  /** How often a file being checked is asked about, and how many times before the person is told. */
  checkEveryMs?: number;
  checkTries?: number;
  /** The same for a video, which takes minutes: every 3 seconds, for an hour. */
  checkVideoEveryMs?: number;
  checkVideoTries?: number;
  /** False while nobody is looking at the tab: a file being checked is then asked about far less often. */
  visible?: () => boolean;
  /** Whether this copy of Builtiz takes videos (`videos` in the social accounts' answer). */
  videos?: () => boolean;
}

export interface ImageUploads<F extends PickedFile = PickedFile> {
  snapshot(): Upload[];
  subscribe(listener: () => void): () => void;
  /** Adds picked files; `room` is how many more images the post holds. Answers a sentence when some were not added. */
  add(files: readonly F[], room: number): string | null;
  retry(key: string): void;
  remove(key: string): void;
  /** The connection is back, or the draft can take files now: files that waited start, and ready ones are handed over. */
  resume(): void;
  /** How many files it still holds: under way, ready and waiting for the draft, or refused. */
  held(): number;
  /** How many of them are not refused: under way, or ready and waiting for a draft that is still loading. */
  pending(): number;
  /** Every upload ends and its file is deleted: nothing more is handed to the draft. */
  stop(): void;
}

const BY_ENDING: Record<string, UploadContentType> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', heic: 'image/heic', heif: 'image/heif' };
const VIDEO_BY_ENDING: Record<string, VideoUploadContentType> = { mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm' };
const isVideoType = (type: string | null): type is VideoUploadContentType => type !== null && (VIDEO_UPLOAD_CONTENT_TYPES as readonly string[]).includes(type);

/** The type to upload a file as: the browser's word for it, else its name's ending (a browser may not know HEIC). Null: not an image Builtiz takes. */
export function uploadTypeOf(file: PickedFile, videos = false): UploadContentType | VideoUploadContentType | null {
  const said = file.type.toLowerCase();
  if ((UPLOAD_CONTENT_TYPES as readonly string[]).includes(said)) return said as UploadContentType;
  if (videos && isVideoType(said)) return said;
  const ending = file.name.toLowerCase().split('.').pop() ?? '';
  // A browser may not know HEIC, and names a .mov or an .m4v in its own way: the name's ending decides then.
  if (videos && (said === '' || said.startsWith('video/')) && VIDEO_BY_ENDING[ending]) return VIDEO_BY_ENDING[ending];
  if (said !== '') return null;
  return BY_ENDING[ending] ?? null;
}

/** True for a file the strip can take at all: an image (or, when videos are on, a video) by its type or its name. */
export function isImageFile(file: PickedFile, videos = false): boolean {
  return file.type.toLowerCase().startsWith('image/') || (videos && file.type.toLowerCase().startsWith('video/')) || uploadTypeOf(file, videos) !== null;
}

const MB = IMAGE_UPLOAD_MAX_BYTES / 1_000_000;
export const wrongType = (name: string, videos = false) =>
  videos ? `${name} isn't an image or video Builtiz takes. Add a JPEG, PNG, GIF, WebP, AVIF or HEIC, or an MP4, MOV or WebM.` : `${name} isn't an image Builtiz takes. Add a JPEG, PNG, GIF, WebP, AVIF or HEIC.`;
export const tooLarge = (name: string) => `${name} is over ${MB} MB. Make it smaller and add it again.`;
export const videoTooLarge = (name: string) => `${name} is over ${VIDEO_UPLOAD_MAX_BYTES / 1_000_000_000} GB. Make it smaller or shorter and add it again.`;
const MINUTES = VIDEO_MAX_DURATION_MS / 60_000;
export const notUploaded = (name: string) => `${name} wasn't uploaded. Check your connection, then try again.`;
/** A video whose sending stopped part way: what arrived is kept, and Try again sends only the rest. */
export const stoppedPartWay = (name: string, part: number) => `${name} stopped uploading at ${Math.floor(part * 100)}%. Check your connection, then press Try again to send the rest.`;
export const tooManyAtOnce = (name: string, video = false) =>
  video ? `${name} wasn't uploaded. Builtiz takes 3 videos at a time. Try again in a few minutes.` : `${name} wasn't uploaded. Too many images are uploading. Try again when they finish.`;
export const stillChecking = (name: string) => `Builtiz is still checking ${name}. Try again in 1 minute.`;
export const NO_STORAGE = "This copy of Builtiz isn't set up to store images.";
export const storageFull = (name: string) => `${name} wasn't added. Your account has 2,000 files or 5 GB, the most Builtiz keeps. Builtiz deletes a file 30 days after nothing uses it.`;

/** Why Builtiz refused a file after checking it, as a sentence with what to do. */
export function refusedWords(name: string, problem: MediaProblem | null): string {
  switch (problem) {
    case 'too_large':
      return tooLarge(name);
    case 'heic_too_many_pixels':
      return `${name} is too large to convert. Export it as a JPEG and add it again.`;
    case 'too_many_pixels':
      return `${name} has too many pixels. Make it smaller and add it again.`;
    case 'upload_missing':
      return `${name} didn't arrive. Add it again.`;
    case 'not_a_video':
      return `Builtiz can't open ${name} as a video. Export it as an MP4 and add it again.`;
    case 'video_too_long':
      return `${name} is longer than ${MINUTES} minutes. Make it shorter and add it again.`;
    case 'video_too_short':
      return `${name} is shorter than 1 second. Add a longer video.`;
    case 'video_too_slow':
      return `Builtiz took too long to get ${name} ready. Make it shorter or smaller and add it again.`;
    case 'account_full':
      return storageFull(name);
    default:
      return `Builtiz can't open ${name} as an image. Export it as a JPEG and add it again.`;
  }
}

/** What is said when more files were picked than the post has room for. */
export function capWords(added: number): string {
  if (added === 0) return `A post holds ${DRAFT_IMAGES_MAX} images. Remove one to add another.`;
  return `Added ${added}. A post holds ${DRAFT_IMAGES_MAX} images.`;
}

/** How many files are not on the post yet: waiting, uploading or being checked. A refused one is not counted. */
export const filesNotReady = (uploads: readonly Pick<Upload, 'state'>[]): number => uploads.filter((upload) => upload.state !== 'refused').length;

/** For screen readers, one line per change of a tile. */
/** What a tile that is not on the draft yet says to a screen reader. A file whose turn has not come is waiting, not uploading. */
export const tileSaid = (upload: Pick<Upload, 'name' | 'state'>) => `${upload.name}, ${upload.state === 'checking' ? 'getting it ready' : upload.state === 'waiting' ? 'waiting to upload' : 'uploading'}`;
export const uploadingSaid = (name: string) => `${name}, uploading`;
export const notAddedSaid = (name: string, problem: string) => `${name} was not added. ${problem}`;

const SLOW_VIDEO_CHECK_MS = 10_000;
const HIDDEN_CHECK_MS = 5_000;
const HIDDEN_VIDEO_CHECK_MS = 30_000;

interface Item<F> extends Upload {
  file: F;
  contentType: UploadContentType | VideoUploadContentType | null;
  /** How many parts a video was sent in, for "done". */
  parts: number | undefined;
  /** The file's id at Builtiz once the upload started, so a retry of the check asks about the same file. */
  mediaId: string | null;
  sent: boolean;
  /** Checked and waiting for the files picked before it. */
  ready: AttachedMedia | null;
  /** Goes up with every start, so an answer for an earlier try is ignored. */
  run: number;
  /** Stops this run's upload to storage. */
  stop: AbortController | null;
  busy: boolean;
}

export function createImageUploads<F extends PickedFile>(deps: UploadDeps<F>, onReady: (image: AttachedMedia, upload: Upload) => boolean | 'later'): ImageUploads<F> {
  const atOnce = deps.atOnce ?? 3;
  const checkEveryMs = deps.checkEveryMs ?? 700;
  const checkTries = deps.checkTries ?? 90;
  const checkVideoEveryMs = deps.checkVideoEveryMs ?? 3000;
  const checkVideoTries = deps.checkVideoTries ?? 1200;
  const videos = () => deps.videos?.() === true;
  let items: Item<F>[] = [];
  let shown: Upload[] = [];
  let stopped = false;
  const listeners = new Set<() => void>();

  /** An upload nobody will use is deleted; one that cannot be is cleared by the sweep after a day. */
  const forget = (id: string) => void deps.api.remove(id).catch(() => undefined);

  function show(): void {
    shown = items.filter((item) => !item.ready).map(({ key, name, state, progress, problem, canRetry, preview, contentType }) => ({ key, name, state, progress, problem, canRetry, preview, video: isVideoType(contentType) }));
    for (const listener of listeners) listener();
  }

  const refuse = (item: Item<F>, problem: string, canRetry: boolean) => {
    item.state = 'refused';
    item.problem = problem;
    item.canRetry = canRetry;
    item.busy = false;
  };

  /** What a file whose sending stopped says: a video part way says how far it got, and that the rest is sent. */
  const stoppedWords = (item: Item<F>): string => (!item.sent && item.parts !== undefined && item.mediaId && item.progress > 0 && item.progress < 1 ? stoppedPartWay(item.name, item.progress) : notUploaded(item.name));

  /** Hands over every checked image that no earlier one is still waited for, in the order picked. */
  function handOver(): void {
    while (items.length > 0) {
      const next = items.find((item) => item.state !== 'refused');
      if (!next?.ready) break;
      const taken = !stopped && onReady(next.ready, { key: next.key, name: next.name, state: 'checking', progress: 1, problem: null, canRetry: false, preview: null, video: isVideoType(next.contentType) });
      // The draft is still loading: the file is kept, and handed over when `resume` says so.
      if (taken === 'later') break;
      items = items.filter((item) => item !== next);
      if (next.preview) deps.release(next.preview);
      // An image the draft did not take (it filled up meanwhile) is deleted, never left for the sweep.
      if (!taken) forget(next.ready.id);
    }
  }

  function pump(): void {
    if (stopped) return;
    if (!deps.online()) {
      show();
      return;
    }
    let running = items.filter((item) => item.busy).length;
    for (const item of items) {
      if (running >= atOnce) break;
      if (item.state !== 'waiting' || item.busy || item.ready) continue;
      running += 1;
      void run(item);
    }
    show();
  }

  async function run(item: Item<F>): Promise<void> {
    const mine = ++item.run;
    const current = () => items.includes(item) && item.run === mine;
    item.busy = true;
    item.stop = new AbortController();
    try {
      if (!item.sent) {
        item.state = 'uploading';
        show();
        const onProgress = (part: number) => {
          if (!current()) return;
          const before = item.progress;
          item.progress = Math.max(item.progress, Math.min(1, part));
          // A browser reports progress many times a second: the strip is drawn again only for a new whole percent.
          if (Math.floor(item.progress * 100) !== Math.floor(before * 100)) show();
        };
        // A video whose upload stopped (a lost connection, a part that failed) goes on where it stopped: storage
        // keeps the parts that arrived, and only the others are sent, each to a new address. It starts again from
        // the first byte only when Builtiz no longer has the upload open.
        let rest: UploadPart[] | null = null;
        if (item.mediaId && item.parts !== undefined) {
          try {
            rest = await deps.api.partsToSend(item.mediaId, item.file.size);
          } catch (problem) {
            const status = deps.statusOf(problem);
            if (status !== 400 && status !== 404 && status !== 409) throw problem;
          }
          if (!current()) return;
        }
        if (rest) {
          if (rest.length > 0) await deps.api.putParts(rest, item.file, onProgress, item.stop.signal);
        } else {
          // An upload that will not be finished is deleted before a new one starts: otherwise it holds a place
          // among the uploads open at once (3 for videos) until the sweep, a day later.
          if (item.mediaId) {
            forget(item.mediaId);
            item.mediaId = null;
          }
          item.parts = undefined;
          item.progress = 0;
          show();
          const started = await deps.api.start(item.contentType!, item.file.size);
          // Stopped while Builtiz was making the upload's place: that place is deleted, and nothing is sent.
          if (!items.includes(item)) return forget(started.media.id);
          if (!current()) return;
          item.mediaId = started.media.id;
          if (started.parts) {
            item.parts = started.parts.length;
            await deps.api.putParts(started.parts, item.file, onProgress, item.stop.signal);
          } else if (started.uploadUrl) {
            await deps.api.put(started.uploadUrl, item.file, started.contentType, onProgress, item.stop.signal);
          } else throw new Error('no address to upload to');
        }
        if (!current()) return;
        item.sent = true;
      }
      item.state = 'checking';
      item.progress = 1;
      show();
      let media = await deps.api.done(item.mediaId!, item.parts);
      const video = isVideoType(item.contentType);
      // Asked about for as long as before (about a minute for an image, an hour for a video), but less often: a
      // video still getting ready after its first 20 asks is asked every 10 seconds, and a tab nobody is looking
      // at asks every 5 seconds for an image and every 30 for a video.
      const every = video ? checkVideoEveryMs : checkEveryMs;
      const longest = every * (video ? checkVideoTries : checkTries);
      let waited = 0;
      for (let tries = 0; media.state === 'checking' || media.state === 'uploading'; tries += 1) {
        if (!current()) return;
        if (waited >= longest) {
          refuse(item, stillChecking(item.name), true);
          pump();
          return;
        }
        const pace = deps.visible?.() === false ? (video ? HIDDEN_VIDEO_CHECK_MS : HIDDEN_CHECK_MS) : video && tries >= 20 ? SLOW_VIDEO_CHECK_MS : every;
        waited += pace;
        await deps.wait(pace);
        if (!current()) return;
        media = await deps.api.read(item.mediaId!);
      }
      if (!current()) return;
      if (media.state === 'refused' || !media.url) {
        refuse(item, refusedWords(item.name, media.problem), false);
      } else {
        item.busy = false;
        item.ready = { id: media.id, kind: media.kind, url: media.url, ...(media.smallUrl ? { smallUrl: media.smallUrl } : {}), description: '', contentType: media.contentType ?? '', width: media.width ?? 0, height: media.height ?? 0, bytes: media.bytes ?? 0, ...(typeof media.durationMs === 'number' ? { durationMs: media.durationMs } : {}) };
      }
    } catch (problem) {
      if (!current()) return;
      const status = deps.statusOf(problem);
      if (status === 503) refuse(item, NO_STORAGE, false);
      else if (status === 507) refuse(item, storageFull(item.name), false);
      else if (status === 429) refuse(item, tooManyAtOnce(item.name, isVideoType(item.contentType)), true);
      else if (status === 400 || status === 404 || status === 409) {
        // The file did not all arrive, or Builtiz no longer knows the upload. A video keeps its upload: the next
        // try asks which parts are missing, and learns there if the upload is gone. An image is sent again whole.
        item.sent = false;
        if (item.parts === undefined) {
          if (item.mediaId) forget(item.mediaId);
          item.mediaId = null;
        }
        refuse(item, stoppedWords(item), true);
      } else if (!deps.online()) {
        // The connection went: the file waits, and goes on by itself when it is back.
        item.state = 'waiting';
        item.busy = false;
      } else refuse(item, stoppedWords(item), true);
    }
    handOver();
    pump();
  }

  return {
    snapshot: () => shown,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    add(files, room) {
      const taking = files.slice(0, Math.max(0, room));
      for (const file of taking) {
        const contentType = uploadTypeOf(file, videos());
        const item: Item<F> = { key: deps.newKey(), name: file.name, state: 'waiting', progress: 0, problem: null, canRetry: false, preview: null, video: isVideoType(contentType), file, contentType, parts: undefined, mediaId: null, sent: false, ready: null, run: 0, busy: false, stop: null };
        if (!contentType) refuse(item, wrongType(file.name, videos()), false);
        else if (isVideoType(contentType) && file.size > VIDEO_UPLOAD_MAX_BYTES) refuse(item, videoTooLarge(file.name), false);
        else if (!isVideoType(contentType) && file.size > IMAGE_UPLOAD_MAX_BYTES) refuse(item, tooLarge(file.name), false);
        else item.preview = deps.preview(file);
        items.push(item);
      }
      pump();
      return taking.length < files.length ? capWords(taking.length) : null;
    },
    retry(key) {
      const item = items.find((one) => one.key === key);
      if (!item || item.state !== 'refused' || !item.canRetry) return;
      item.state = 'waiting';
      item.problem = null;
      pump();
    },
    remove(key) {
      const item = items.find((one) => one.key === key);
      if (!item) return;
      items = items.filter((one) => one !== item);
      // Stopped: the upload ends now and the file is deleted, whether it was uploading, checking or ready and waiting
      // for an earlier one. Never handed to the draft.
      item.stop?.abort();
      if (item.mediaId) forget(item.mediaId);
      if (item.preview) deps.release(item.preview);
      handOver();
      pump();
    },
    resume() {
      handOver();
      pump();
    },
    held: () => items.length,
    pending: () => items.filter((item) => item.state !== 'refused').length,
    stop() {
      stopped = true;
      // Every upload still under way ends, and its file is deleted.
      for (const item of items) {
        item.stop?.abort();
        if (item.mediaId) forget(item.mediaId);
        if (item.preview) deps.release(item.preview);
      }
      items = [];
      show();
    },
  };
}
