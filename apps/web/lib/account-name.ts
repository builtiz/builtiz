/**
 * Naming a channel the network does not name (Discord, `place` and `namedByPerson` in its rules): asked once, right
 * after connecting, and again from the row's menu. Plain code with tests (account-name.test.ts); the dialog only shows
 * what it answers. Every sentence is whole (docs/ui-copy.md).
 */

import type { SocialAccount } from '@builtiz/contracts';
import { RULES, type PostNetwork } from '@builtiz/connectors/rules';
import { useSyncExternalStore } from 'react';

/** The most characters of a name, as the API keeps it (`ACCOUNT_NAME_MAX`). */
export const NAME_MAX = 60;

/** True for a network whose accounts the person names (a Discord channel). */
export function namedByPerson(network: PostNetwork): boolean {
  return RULES[network].namedByPerson === true;
}

/** The name as Builtiz keeps it: spaces run together and trimmed. Null when it is empty or too long. */
export function readName(typed: string): string | null {
  const name = typed.normalize('NFC').replace(/\s+/g, ' ').trim();
  if (name === '' || Array.from(name).length > NAME_MAX) return null;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(name)) return null;
  return name;
}

export interface NameWords {
  title: string;
  description: string;
  label: string;
  example: string;
  button: string;
  empty: string;
  tooLong: string;
  odd: string;
  failed: string;
  gone: string;
  saved: (name: string) => string;
}

/** What the dialog says, for a first name and for a new one. */
export function nameWords(network: PostNetwork, first: boolean): NameWords {
  if (network === 'telegram') return {
    title: 'Set a private label for this chat',
    description: 'Use a detail you recognize, such as its team or location. The label helps you choose the right chat in Builtiz and connected assistants. Telegram keeps its title.',
    label: 'Private chat label',
    example: 'Sunday volunteers · East branch',
    button: 'Save label',
    empty: 'Type a label for this Telegram chat.',
    tooLong: `Use ${NAME_MAX} characters or fewer.`,
    odd: 'This label holds a hidden character. Type it again instead of pasting it.',
    failed: "Builtiz couldn't save the label. Nothing was changed. Try again.",
    gone: 'This Telegram chat is no longer connected. Nothing was changed.',
    saved: (label) => `Saved the private label ${label}.`,
  };
  const { name, place = 'channel' } = RULES[network];
  return {
    title: first ? `What should Builtiz call this ${name} ${place}?` : `Rename this ${name} ${place}`,
    description: `${name} doesn't tell Builtiz the ${place}'s name. Builtiz shows this name wherever you choose where a post goes.`,
    label: `${name} ${place} name`,
    example: '#releases on Builtiz',
    button: 'Save name',
    empty: `Type a name for this ${name} ${place}.`,
    tooLong: `Use ${NAME_MAX} characters or fewer.`,
    odd: 'This name holds a hidden character. Type it again instead of pasting it.',
    failed: "Builtiz couldn't save the name. Nothing was changed. Try again.",
    gone: `This ${name} ${place} is no longer connected. Nothing was changed.`,
    saved: (named) => `Saved. This ${name} ${place} is now called ${named}.`,
  };
}

/** Why a typed name cannot be saved, or null when it can. */
export function nameProblem(typed: string, words: Pick<NameWords, 'empty' | 'tooLong' | 'odd'>): string | null {
  if (readName(typed) !== null) return null;
  if (typed.replace(/\s+/g, '').length === 0) return words.empty;
  // eslint-disable-next-line no-control-regex
  return /[\u0000-\u0008\u000e-\u001f\u007f]/.test(typed) ? words.odd : words.tooLong;
}

/** The account the name dialog is about, and whether it is the first name (right after connecting). */
export interface NameAsked {
  account: Pick<SocialAccount, 'id' | 'network' | 'name' | 'telegramLabel'> & { handle?: string };
  first: boolean;
  turn: number;
}

let asked: NameAsked | null = null;
let turns = 0;
const listeners = new Set<() => void>();

function set(next: NameAsked | null): void {
  asked = next;
  for (const listener of listeners) listener();
}

/** Opens the name dialog for one account. One at a time: a second ask while one is open does nothing. */
export function askName(account: NameAsked['account'], first: boolean): void {
  if (asked || (!namedByPerson(account.network) && !(account.network === 'telegram' && account.handle === ''))) return;
  turns += 1;
  set({ account, first, turn: turns });
}

export function closeName(): void {
  if (asked) set(null);
}

export const readNameAskedForTest = (): NameAsked | null => asked;

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useNameAsked(): NameAsked | null {
  return useSyncExternalStore(subscribe, () => asked, () => null);
}
