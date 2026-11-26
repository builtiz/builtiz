/**
 * The check before Schedule, for a network that counts an account's posts (X: link posts a month, posts a day):
 * which chosen accounts the API is asked about, and what the rail says of each answer. Plain code with tests
 * (schedule-checks.test.ts); the composer asks once typing has stopped (lib/use-schedule-checks.ts).
 */
import type { PlaceCheck, SocialNetwork } from '@builtiz/contracts';
import { RULES } from '@builtiz/connectors/rules';

/** The chosen accounts on a network that counts, each with the words it would post. */
export function placesToCheck(
  chosen: ReadonlyArray<{ id: string; network: SocialNetwork; state: string }>,
  counted: readonly SocialNetwork[],
  wordsOf: (network: SocialNetwork) => string,
): Array<{ socialAccountId: string; text: string }> {
  return chosen.filter((account) => account.state === 'connected' && counted.includes(account.network)).map((account) => ({ socialAccountId: account.id, text: wordsOf(account.network) }));
}

/** Why an account is left out, as its row and the main button say it: the fact and the fix. */
export function leftOutSentence(network: SocialNetwork, leftOut: NonNullable<PlaceCheck['leftOut']>): string {
  const name = RULES[network].name;
  if (leftOut.problem === 'allowance_used') return `This month's ${name} link posts are used, so this will not post there. Take the link out, or schedule it for next month.`;
  return `This ${name} account has no posts left for that day, so this will not post there. Choose another day.`;
}

/** What a post uses of an allowance, shown where it is spent: "Uses 1 of your 25 link posts this month." */
export function usesWords(uses: NonNullable<PlaceCheck['uses']>): string {
  return `Uses ${uses.used} of your ${uses.of} link posts this month.`;
}

/**
 * What one ask is about: the draft, the places with their words, and the minute the bar shows. A change to any asks
 * again (once typing stops); the same ask is never sent twice in a row. Null when there is nothing to ask.
 */
export function checkKey(draftId: string | null, places: ReadonlyArray<{ socialAccountId: string; text: string }>, publishAt: number): string | null {
  if (!draftId || places.length === 0) return null;
  return JSON.stringify([draftId, places, Math.floor(publishAt / 60_000)]);
}
