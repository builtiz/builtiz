/** Calls to the images API through the web app's proxy, each answer checked against the shared shapes. */

import { isMedia, isMediaUpload, isPartsToSend, type Media, type MediaUpload, type UploadPart } from '@builtiz/contracts';
import { ACCOUNT_HEADER, ApiProblem } from './drafts-api';
import { currentAccount } from './current-account';
import { CLIENT_HEADER, CLIENT_HEADER_VALUE } from './proxy-rules';
import { refusedForNotSignedIn } from './refused';

async function send(path: string, init?: RequestInit, account: string | null = currentAccount()): Promise<Response> {
  const response = await fetch(`/api/media${path}`, {
    ...init,
    headers: { ...(init?.body ? { 'content-type': 'application/json' } : {}), ...(init?.method ? { [CLIENT_HEADER]: CLIENT_HEADER_VALUE } : {}), ...(account ? { [ACCOUNT_HEADER]: account } : {}) },
    cache: 'no-store',
  });
  if (response.status === 401) refusedForNotSignedIn();
  if (!response.ok) throw new ApiProblem(response.status);
  return response;
}

async function readAs<T>(response: Response, hasShape: (value: unknown) => value is T): Promise<T> {
  const value: unknown = await response.json();
  if (!hasShape(value)) throw new ApiProblem(502);
  return value;
}

/** Asks where to send a file of this type and size. */
export const startUpload = async (contentType: string, bytes: number, account?: string | null): Promise<MediaUpload> =>
  readAs(await send('', { method: 'POST', body: JSON.stringify({ contentType, bytes }) }, account), isMediaUpload);
/** Says the file is in storage: Builtiz checks it next. Safe to say twice. A video names how many parts it was sent in. */
export const uploadDone = async (id: string, account?: string | null, parts?: number): Promise<Media> =>
  readAs(await send(`/${id}/done`, { method: 'POST', body: JSON.stringify(parts === undefined ? {} : { parts }) }, account), isMedia);
/**
 * Asks which parts of a video upload that stopped are still to send, each with a new address. Refused (404 or 409)
 * when Builtiz no longer has the upload open: it is then sent from the start.
 */
export const partsToSend = async (id: string, bytes: number, account?: string | null): Promise<UploadPart[]> =>
  (await readAs(await send(`/${id}/parts`, { method: 'POST', body: JSON.stringify({ bytes }) }, account), isPartsToSend)).parts;
export const readMedia = async (id: string, account?: string | null): Promise<Media> => readAs(await send(`/${id}`, undefined, account), isMedia);
/** Deletes a file no draft or post uses. One still in use is refused (409), and stays. */
export const deleteMedia = async (id: string, account?: string | null): Promise<void> => void (await send(`/${id}`, { method: 'DELETE' }, account));

/**
 * Sends the file straight to storage, at the address the API answered, with exactly the type it named. Storage is
 * another site: no cookie and no Builtiz header goes with it. `onProgress` is told the part sent, 0 to 1.
 */
export function putFile(uploadUrl: string, file: Blob, contentType: string | null, onProgress: (part: number) => void, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open('PUT', uploadUrl);
    if (contentType !== null) request.setRequestHeader('content-type', contentType);
    request.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) onProgress(event.loaded / event.total);
    };
    const stop = () => request.abort();
    // A video is many requests on one signal: each takes its listener off when it ends.
    const ended = () => signal?.removeEventListener('abort', stop);
    request.onload = () => {
      ended();
      if (request.status >= 200 && request.status < 300) resolve();
      else reject(new ApiProblem(request.status));
    };
    request.onerror = () => {
      ended();
      reject(new ApiProblem(0));
    };
    request.onabort = () => {
      ended();
      reject(new ApiProblem(0));
    };
    signal?.addEventListener('abort', stop);
    request.send(file);
  });
}

/**
 * Sends a video in its parts, one after another, each the exact bytes the API named to its own address (a part is
 * signed for its length and carries no type). A part that fails on the way (no answer, or storage's own fault) is
 * sent again up to 3 times, so one blip near the end does not throw the whole file away. `parts` may be only the
 * ones still to send (an upload that stopped and goes on): `onProgress` is told the part of the whole file sent, 0
 * to 1, counting the parts that arrived before.
 */
export async function putParts(
  parts: readonly UploadPart[],
  file: Blob,
  onProgress: (part: number) => void,
  signal?: AbortSignal,
  send: typeof putFile = putFile,
  wait: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
): Promise<void> {
  const total = file.size || 1;
  // What arrived in an earlier try: the whole file but the parts still to send.
  let sentBytes = Math.max(0, file.size - parts.reduce((sum, part) => sum + part.bytes, 0));
  for (const part of parts) {
    for (let tries = 1; ; tries += 1) {
      if (signal?.aborted) throw new ApiProblem(0);
      try {
        const before = sentBytes;
        await send(part.url, file.slice(part.start, part.start + part.bytes), null, (sent) => onProgress((before + sent * part.bytes) / total), signal);
        sentBytes += part.bytes;
        break;
      } catch (problem) {
        const status = problem instanceof ApiProblem ? problem.status : 0;
        if (signal?.aborted || tries >= PART_TRIES || (status !== 0 && status < 500)) throw problem;
        await wait(1000 * tries);
      }
    }
  }
  onProgress(1);
}
const PART_TRIES = 4;
