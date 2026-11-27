/**
 * Connecting a network a person connects by their address (Mastodon): the one field, what it accepts, and every
 * sentence the form says. Plain code with tests (address-connect.test.ts); the dialog only shows what it answers.
 * The word "server" is kept for the self-host guide (docs/ui-copy.md): a person types "your Mastodon address".
 */
import { RULES, type PostNetwork } from '@builtiz/connectors/rules';
import type { FormProblem } from './social-accounts';

/** An address as a person types it: `@name@mastodon.social`, the first @ optional. */
const ADDRESS = /^@?([A-Za-z0-9_.-]{1,64})@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+)$/;
/** A profile link, the thing most often copied: `https://mastodon.social/@name` (a slash at the end allowed). */
const PROFILE = /^https?:\/\/([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+)\/@([A-Za-z0-9_.-]{1,64})\/?$/;

/** The address as Builtiz sends it (`@name@server`, no spaces), or null when it has not that shape. */
export function readAddress(typed: string): string | null {
  const match = ADDRESS.exec(typed.trim());
  if (match) return `@${match[1]}@${match[2]!.toLowerCase()}`;
  const link = PROFILE.exec(typed.trim());
  return link ? `@${link[2]}@${link[1]!.toLowerCase()}` : null;
}

/** The dialog's words for a network: title, label, example and the button. */
export function addressWords(network: PostNetwork): { title: string; label: string; example: string; button: string; going: string } {
  const name = RULES[network].name;
  return {
    title: `Connect ${name}`,
    label: `Your ${name} address`,
    example: network === 'mastodon' ? '@name@mastodon.social' : '@name@example.social',
    button: 'Continue',
    going: `Opening ${name}…`,
  };
}

/**
 * Where the browser goes after Continue, named before it leaves: the host of the sign-in page, which may differ
 * from the address's own domain (an address at example.com whose server is social.example.com). On this machine a
 * stand-in serves every server under `/s/<host>/`, and that host is named. `handOff` is the line shown when the
 * host differs, and `pauseMs` how long it stays before the page leaves; a sign-in page on the address's own domain,
 * or under it, leaves at once.
 */
export function leaving(network: PostNetwork, signInAddress: string, address: string): { going: string; handOff: string | null; pauseMs: number } {
  const fallback = { going: addressWords(network).going, handOff: null, pauseMs: 0 };
  let url: URL;
  try {
    url = new URL(signInAddress);
  } catch {
    return fallback;
  }
  const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
  const host = (local ? /^\/s\/([^/]+)\//.exec(url.pathname)?.[1] : url.hostname)?.toLowerCase();
  if (!host) return fallback;
  const domain = address.split('@').at(-1)?.toLowerCase() ?? '';
  const own = host === domain || host.endsWith(`.${domain}`);
  return { going: `Opening ${host}…`, handOff: own ? null : `Your address is on ${domain}, and its sign-in page is on ${host}.`, pauseMs: own ? 0 : 1500 };
}

/** The line under the field: what happens after Continue. */
export function addressHint(network: PostNetwork): string {
  const name = RULES[network].name;
  return `It looks like ${addressWords(network).example}. Builtiz opens the sign-in page for your ${name} account. You allow posting there, then return here.`;
}

/** Why the address could not be used: checked before sending, or as the API answered. */
export function addressProblemWords(network: PostNetwork, problem: FormProblem | 'no_address', typed: string): string {
  const name = RULES[network].name;
  const example = addressWords(network).example;
  switch (problem) {
    case 'no_address':
      return `Enter your ${name} address, like ${example}.`;
    case 'address_shape':
      return `That is not a ${name} address. Write it with both parts, like ${example}.`;
    case 'address_not_found':
      return `Builtiz couldn't find ${readAddress(typed) ?? typed.trim()}. Check the spelling of both parts.`;
    case 'network_unreachable':
      return `Builtiz couldn't reach ${readAddress(typed)?.split('@')[2] ?? 'that address'}. Check the part after the last @, or try again in 1 minute.`;
    case 'too_many_tries':
      return 'That was too many tries. Try again in 5 minutes.';
    case 'turned_off':
      return 'Social accounts are not turned on for this copy of Builtiz. Nothing was connected.';
    default:
      return `Builtiz couldn't reach ${name}. Nothing was connected. Try again in 1 minute.`;
  }
}
