/**
 * What the API and the web app say to each other, written once. The API
 * answers in these shapes and the web app reads them, so the two cannot drift
 * apart. No code here touches a database or a browser.
 */

/** The longest title and text a draft can hold. */
export const DRAFT_TITLE_MAX = 120;
export const DRAFT_TEXT_MAX = 10_000;

/** A draft as the API answers it: its own shape, never a table row. */
export interface Draft {
  id: string;
  title: string;
  /** The words for the short network family (X, Bluesky), the only family today. People see it as "the short version". */
  text: string;
  /** Goes up by one on every save. A save names the revision it changes. */
  revision: number;
  createdAt: string;
  updatedAt: string;
}

/** A draft as a row in a list. */
export interface DraftSummary {
  id: string;
  title: string;
  /** The start of the text, on one line. */
  excerpt: string;
  updatedAt: string;
}

/** One page of the list of drafts. */
export interface DraftPage {
  drafts: DraftSummary[];
  /** How many drafts the account has, whatever the search and the page. */
  total: number;
  /** Send this as `after` to read the next page. Null on the last page. */
  next: string | null;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;
const isText = (value: unknown): value is string => typeof value === 'string';

/** True when an answer has the shape of a draft. Read at the edge, so a wrong answer is caught where it arrives. */
export function isDraft(value: unknown): value is Draft {
  return (
    isRecord(value) &&
    isText(value.id) &&
    isText(value.title) &&
    isText(value.text) &&
    typeof value.revision === 'number' &&
    isText(value.createdAt) &&
    isText(value.updatedAt)
  );
}

export function isDraftSummary(value: unknown): value is DraftSummary {
  return isRecord(value) && isText(value.id) && isText(value.title) && isText(value.excerpt) && isText(value.updatedAt);
}

export function isDraftPage(value: unknown): value is DraftPage {
  return (
    isRecord(value) &&
    Array.isArray(value.drafts) &&
    value.drafts.every(isDraftSummary) &&
    typeof value.total === 'number' &&
    (value.next === null || isText(value.next))
  );
}

/** Who is signed in, and the account they work in. */
export interface Me {
  user: { id: string; email: string; name: string };
  accountId: string;
}

/** The networks a person can sign in with. X is `twitter`, the sign-in library's name for it. */
export const SIGN_IN_NETWORKS = ['google', 'github', 'microsoft', 'twitter', 'linkedin'] as const;
export type SignInNetwork = (typeof SIGN_IN_NETWORKS)[number];

/** What the sign-in screen needs to know before anyone is signed in. */
export interface SignInOptions {
  /** `open`: anyone may create an account. `set_up`: nobody has one yet, and the first needs the code from the log. `closed`: nobody may. */
  signUps: 'open' | 'set_up' | 'closed';
  /** The networks this copy is set up for, in the order to show them. */
  networks: SignInNetwork[];
  /** True when this copy can send email: confirming an email and "Forgot password?" exist only then. */
  email: boolean;
}

export function isMe(value: unknown): value is Me {
  return isRecord(value) && isRecord(value.user) && isText(value.user.id) && isText(value.user.email) && isText(value.user.name) && isText(value.accountId);
}

export function isSignInOptions(value: unknown): value is SignInOptions {
  return (
    isRecord(value) &&
    (value.signUps === 'open' || value.signUps === 'set_up' || value.signUps === 'closed') &&
    Array.isArray(value.networks) &&
    value.networks.every((network) => (SIGN_IN_NETWORKS as readonly unknown[]).includes(network)) &&
    typeof value.email === 'boolean'
  );
}

/** One browser a person is signed in on, as the Settings screen lists it. */
export interface Device {
  id: string;
  /** "Chrome", "Safari", or "A browser" when it does not say. */
  browser: string;
  /** "Mac", "iPhone", or "a device" when it does not say. */
  system: string;
  /** When this browser signed in. */
  signedInAt: string;
  /** When it was last used, to within a day: a sign-in is marked as used once a day, not at every call. */
  lastUsedAt: string;
  /** True for the browser that asked. */
  current: boolean;
}

export function isDevices(value: unknown): value is Device[] {
  return (
    Array.isArray(value) &&
    value.every((d) => isRecord(d) && isText(d.id) && isText(d.browser) && isText(d.system) && isText(d.signedInAt) && isText(d.lastUsedAt) && typeof d.current === 'boolean')
  );
}

/** The API's answer (403, `{ message }`) to a call that did not come through the web app at its own address. */
export const NOT_THROUGH_THE_APP = 'Builtiz answers this address only through its own app, so nothing was changed.';
