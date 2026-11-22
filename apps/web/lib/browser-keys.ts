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
 * The social accounts an account chose for its posts: this, then the account's id. It holds only ids: the social
 * account chosen last, and the one chosen for each of the 200 drafts chosen for most recently (lib/social-account-choice.ts).
 */
export const SOCIAL_ACCOUNT_PREFIX = 'builtiz:social-account:';
