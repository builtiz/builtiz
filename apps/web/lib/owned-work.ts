/**
 * A draft on screen belongs to the account that opened it. Everything that
 * draft's saver does (saving, deleting, keeping text in the browser) is bound
 * to that account here, in plain code with tests.
 *
 * Why: a saver outlives the moment it was made. It retries a failed save for
 * 15 seconds, saves when the screen is left, and saves when a sign-in comes
 * back. If another person signed in on the same browser in between, each of
 * those would put the first person's text into the second person's account.
 * So every call asks first: is the account signed in now still the one this
 * draft was opened for? If not, nothing is sent. The text stays kept in the
 * browser under its own account, for its owner.
 */

/** A call was not sent, because the account signed in now is not the one this draft belongs to. */
export class NotThisAccount extends Error {
  constructor() {
    super('This draft belongs to another account than the one signed in now.');
  }
}

type AsyncCalls = Record<string, (...args: never[]) => Promise<unknown>>;

/** The same calls, each refusing unless `current()` is still `owner`. With no owner, every call refuses. */
export function ownedBy<Calls extends AsyncCalls>(owner: string | null, current: () => string | null, calls: Calls): Calls {
  const bound: Record<string, unknown> = {};
  for (const [name, call] of Object.entries(calls)) {
    bound[name] = async (...args: never[]) => {
      if (!owner || current() !== owner) throw new NotThisAccount();
      const answer = await call(...args);
      // Asked again when the answer is here: an answer that arrives for someone else is not theirs to see.
      if (current() !== owner) throw new NotThisAccount();
      return answer;
    };
  }
  return bound as Calls;
}
