/**
 * The picture a person shows on their network, beside their @name: which address may be shown at all, as plain
 * code with tests (account-picture.test.ts). The picture is decoration: the @name beside it says whose it is.
 */

import type { SocialAccount } from '@builtiz/contracts';

/** The longest address shown as a picture. A longer one is not a picture's address on any network Builtiz posts to. */
const LONGEST = 2048;

/**
 * The address to show as a picture, or null when there is none to show: only a whole `https` address, with no
 * sign-in written into it. Anything else (plain `http`, `data:`, `javascript:`, a path of this app) is not
 * shown, and the network's mark stands there as before.
 */
export function usablePicture(address: string | null | undefined): string | null {
  if (typeof address !== 'string') return null;
  const typed = address.trim();
  if (typed === '' || typed.length > LONGEST || !/^https:\/\//i.test(typed)) return null;
  let parsed: URL;
  try {
    parsed = new URL(typed);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' || parsed.hostname === '' || parsed.username !== '' || parsed.password !== '') return null;
  return parsed.href;
}

/** The picture address of the social account a chip or a row names, from the list in memory. Null when it has none there. */
export function pictureOf(accounts: readonly Pick<SocialAccount, 'id' | 'avatarUrl'>[], id: string | null | undefined): string | null {
  if (!id) return null;
  return usablePicture(accounts.find((account) => account.id === id)?.avatarUrl);
}

/**
 * The addresses that did not load in this tab. A picture that failed once is not asked for again, so the mark
 * shows at once the next time and nothing moves.
 */
const failed = new Set<string>();
export const pictureFailed = (address: string): void => void failed.add(address);
export const pictureKnownToFail = (address: string): boolean => failed.has(address);
export const forgetFailedPictures = (): void => failed.clear();
