/** Reads a link preview through the web app's proxy, with the answer checked against the shared shape. */

import { isLinkPreview, LINK_PREVIEW_URL_MAX, type LinkPreview } from '@builtiz/contracts';
import { currentAccount } from './current-account';
import { ACCOUNT_HEADER } from './drafts-api';
import { refusedForNotSignedIn } from './refused';

/**
 * The card a network will show under a link: site, title, description and a small picture. Null when there is
 * no card to show: the page could not be read or gave nothing, the address is not a web address, or the call
 * failed. A preview is a help, never a stop, so this never throws, and nothing is shown in those cases.
 */
export async function readLinkPreview(url: string, options: { signal?: AbortSignal; account?: string | null } = {}): Promise<LinkPreview | null> {
  if (url.length > LINK_PREVIEW_URL_MAX || !/^https?:\/\//i.test(url)) return null;
  const account = options.account === undefined ? currentAccount() : options.account;
  let response: Response;
  try {
    response = await fetch(`/api/link-previews?${new URLSearchParams({ url })}`, {
      headers: account ? { [ACCOUNT_HEADER]: account } : {},
      ...(options.signal ? { signal: options.signal } : {}),
    });
  } catch {
    return null;
  }
  if (response.status === 401) refusedForNotSignedIn();
  if (!response.ok) return null;
  const value: unknown = await response.json().catch(() => null);
  return isLinkPreview(value) ? value : null;
}
