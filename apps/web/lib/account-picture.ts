/**
 * The picture a person shows on their network, beside their @name: which address may be shown at all, as plain
 * code with tests (account-picture.test.ts). The picture is decoration: the @name beside it says whose it is.
 */

/** The longest address shown as a picture. A longer one is not a picture's address on any network Builtiz posts to. */
const LONGEST = 2048;

/**
 * The address to show as a picture, or null when there is none to show: only a whole `https` address, with no
 * sign-in written into it. Anything else (plain `http`, `data:`, `javascript:`, a path of this app) is not
 * shown, and the network's mark stands there as before.
 */
export function usablePicture(address: string | null | undefined): string | null {
  return usableAddress(address);
}

/**
 * A post's address on its network, shown as "View on …": the same rule as a picture's. The connector checks it
 * before it is stored; this is the second check, so one connector's mistake never becomes a link off the network.
 */
export function usableLink(address: string | null | undefined): string | null {
  return usableAddress(address);
}

/**
 * A whole `https` address on a named host, with no sign-in written into it and no port: never an address in
 * numbers, so a network's answer can never make the person's browser call their own router or this machine.
 */
function usableAddress(address: string | null | undefined): string | null {
  if (typeof address !== 'string') return null;
  const typed = address.trim();
  if (typed === '' || typed.length > LONGEST || !/^https:\/\//i.test(typed)) return null;
  let parsed: URL;
  try {
    parsed = new URL(typed);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' || parsed.hostname === '' || parsed.username !== '' || parsed.password !== '' || parsed.port !== '') return null;
  // An IPv6 address is in brackets; an IPv4 address, however written, is four numbers once read (`0x7f.1` too).
  if (parsed.hostname.startsWith('[') || /^\d+\.\d+\.\d+\.\d+$/.test(parsed.hostname)) return null;
  return parsed.href;
}

/**
 * The addresses that did not load in this tab. A picture that failed once is not asked for again, so the mark
 * shows at once the next time and nothing moves. Who listens (the list of social accounts) hears of each address
 * once, and asks the network for the picture the account shows now: a saved address can stop working.
 */
const failed = new Set<string>();
const listeners = new Set<(address: string) => void>();
export function pictureFailed(address: string): void {
  if (failed.has(address)) return;
  failed.add(address);
  for (const listener of listeners) listener(address);
}
export function whenPictureFails(listener: (address: string) => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
export const pictureKnownToFail = (address: string): boolean => failed.has(address);
export const forgetFailedPictures = (): void => failed.clear();

/** Remember the result of an explicit image check without initiating another connector request. */
export function photoRefreshSettled(address: string, loaded: boolean): void {
  if (loaded) failed.delete(address);
  else failed.add(address);
}
