/**
 * Connecting a network a person connects by their address (Mastodon): the one field, what it accepts, and every
 * sentence the form says. Plain code with tests (address-connect.test.ts); the dialog only shows what it answers.
 * The word "server" is kept for the self-host guide (docs/ui-copy.md): a person types "your Mastodon address".
 */
import { RULES, type PostNetwork } from '@builtiz/connectors/rules';
import type { FormProblem } from './social-accounts';

/** An address as a person types it: `@name@mastodon.social`, the first @ optional. */
const ADDRESS = /^@?([A-Za-z0-9_.-]{1,64})@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+)$/;

/** The address as Builtiz sends it (`@name@server`, no spaces), or null when it has not that shape. */
export function readAddress(typed: string): string | null {
  const match = ADDRESS.exec(typed.trim());
  return match ? `@${match[1]}@${match[2]!.toLowerCase()}` : null;
}

/** The dialog's words for a network: title, label, example and the button. */
export function addressWords(network: PostNetwork): { title: string; label: string; example: string; button: string; going: string } {
  const name = RULES[network].name;
  return {
    title: `Connect ${name}`,
    label: `Your ${name} address`,
    example: network === 'mastodon' ? '@name@mastodon.social' : '@name@example.social',
    button: 'Continue',
    going: `Opening your ${name} sign-in…`,
  };
}

/** The line under the field: what happens after Continue. */
export function addressHint(network: PostNetwork): string {
  const name = RULES[network].name;
  return `Builtiz opens the sign-in page where your ${name} account lives. You allow posting there and come back here.`;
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
      return `Builtiz couldn't reach ${readAddress(typed)?.split('@')[2] ?? 'that address'}. Check the part after the second @, or try again in 1 minute.`;
    case 'too_many_tries':
      return 'That was too many tries. Try again in 5 minutes.';
    case 'turned_off':
      return 'Social accounts are not turned on for this copy of Builtiz. Nothing was connected.';
    default:
      return `Builtiz couldn't open ${name}. Nothing was connected. Try again in 1 minute.`;
  }
}
