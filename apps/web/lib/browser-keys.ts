/** The names under which this browser keeps things for an account. One place, so every reader and writer agrees. */

/** The id of the account signed in on this browser, so kept text is found before the API has answered. */
export const ACCOUNT_KEY = 'builtiz:account';
/**
 * What is written there at a sign-out. A key that says "nobody" means someone signed out on this browser. A key
 * that is simply missing means the browser's storage was cleared, which is not a sign-out and must not be read as one.
 */
export const NOBODY = 'nobody';
/** Every kept text of an account starts with this, then the account's id, then a colon. */
export const KEPT_PREFIX = 'builtiz:draft:';
/**
 * The social accounts an account chose for its posts: this, then the account's id. It holds only ids: the set chosen
 * last, where a new post starts, and the single id kept before 24 Nov (lib/social-account-choice.ts).
 */
export const SOCIAL_ACCOUNT_PREFIX = 'builtiz:social-account:';
/**
 * Kept before any account is signed in: the email that just made an account here and, when there was one, the place
 * it was going (an AI assistant's Allow screen). Read only on the screen the email's link opens; removed by a
 * password sign-in, a sign-out, or the first sign-in screen opened after its day (lib/sign-up-place.ts).
 */
export const SIGN_UP_PLACE_KEY = 'builtiz:sign-up-place';
