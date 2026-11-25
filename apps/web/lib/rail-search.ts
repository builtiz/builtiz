/**
 * Search in the rail ("Find a network or an account", ⌘K / Ctrl K), as plain code with tests (rail-search.test.ts).
 *
 * - A network whose name starts with the letters comes first, then its accounts, so a few letters and Enter turn it
 *   on or off. Then saved choices whose name holds the letters, then the accounts of other networks whose name or
 *   @name holds them. An @ typed first is ignored.
 * - The field is there only when it helps: when the rail holds more than a handful of things to find.
 */

import type { SocialAccount, SocialNetwork } from '@builtiz/contracts';
import { RULES } from '@builtiz/connectors/rules';
import type { RailNetwork } from './network-rail';
import type { ShownChoice } from './saved-choices-store';

type Account = Pick<SocialAccount, 'id' | 'network' | 'handle' | 'name' | 'state'>;

export type Found<T extends Account = Account> =
  | { kind: 'network'; network: SocialNetwork }
  | { kind: 'account'; account: T }
  | { kind: 'choice'; choice: ShownChoice };

/** More than this many accounts and saved choices together, and the field is shown. */
export const SEARCH_FROM = 6;

export function searchHelps(rail: readonly Pick<RailNetwork, 'total'>[], choices: readonly unknown[]): boolean {
  return rail.reduce((sum, one) => sum + one.total, 0) + choices.length >= SEARCH_FROM;
}

const clean = (typed: string) => typed.trim().toLowerCase().replace(/^@/, '');

/** What the letters find, in the order shown. Nothing for no letters. */
export function searchRail<T extends Account>(typed: string, rail: readonly RailNetwork<T>[], choices: readonly ShownChoice[]): Found<T>[] {
  const q = clean(typed);
  if (!q) return [];
  const hit = (network: SocialNetwork) => RULES[network].name.toLowerCase().startsWith(q);
  const out: Found<T>[] = [];
  for (const one of rail) {
    if (!hit(one.network)) continue;
    out.push({ kind: 'network', network: one.network });
    for (const chip of one.accounts) out.push({ kind: 'account', account: chip.account });
  }
  for (const choice of choices) if (choice.name.toLowerCase().includes(q)) out.push({ kind: 'choice', choice });
  for (const one of rail) {
    if (hit(one.network)) continue;
    for (const chip of one.accounts) {
      const { name, handle } = chip.account;
      if (name.toLowerCase().includes(q) || handle.toLowerCase().includes(q)) out.push({ kind: 'account', account: chip.account });
    }
  }
  return out;
}

/** The row the keyboard starts on: an account whose @name is exactly what was typed, else the first. */
export function firstFound<T extends Account>(found: readonly Found<T>[], typed: string): number {
  const q = clean(typed);
  const exact = found.findIndex((item) => item.kind === 'account' && item.account.handle.toLowerCase() === q);
  return exact >= 0 ? exact : 0;
}

/** Said when nothing matches. */
export const nothingMatches = (typed: string) => `Nothing matches “${typed.trim()}”.`;
