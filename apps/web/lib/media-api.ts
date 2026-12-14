/** Calls to the images API through the web app's proxy, each answer checked against the shared shapes. */

import { isMedia, isMediaUpload, type Media, type MediaUpload } from '@builtiz/contracts';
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
/** Says the file is in storage: Builtiz checks it next. Safe to say twice. */
export const uploadDone = async (id: string, account?: string | null): Promise<Media> => readAs(await send(`/${id}/done`, { method: 'POST', body: '{}' }, account), isMedia);
export const readMedia = async (id: string, account?: string | null): Promise<Media> => readAs(await send(`/${id}`, undefined, account), isMedia);
/** Deletes a file no draft or post uses. One still in use is refused (409), and stays. */
export const deleteMedia = async (id: string, account?: string | null): Promise<void> => void (await send(`/${id}`, { method: 'DELETE' }, account));

/**
 * Sends the file straight to storage, at the address the API answered, with exactly the type it named. Storage is
 * another site: no cookie and no Builtiz header goes with it. `onProgress` is told the part sent, 0 to 1.
 */
export function putFile(uploadUrl: string, file: Blob, contentType: string, onProgress: (part: number) => void, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open('PUT', uploadUrl);
    request.setRequestHeader('content-type', contentType);
    request.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) onProgress(event.loaded / event.total);
    };
    request.onload = () => (request.status >= 200 && request.status < 300 ? resolve() : reject(new ApiProblem(request.status)));
    request.onerror = () => reject(new ApiProblem(0));
    request.onabort = () => reject(new ApiProblem(0));
    signal?.addEventListener('abort', () => request.abort(), { once: true });
    request.send(file);
  });
}
