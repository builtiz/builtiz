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
