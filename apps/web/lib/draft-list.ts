/** Plain rules of the list of drafts: how rows are grouped by age, and where the arrow keys go. */

export type AgeGroup = 'Today' | 'This week' | 'Older';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Which group a draft edited at `iso` belongs to, seen at `now`: today by the
 * reader's own calendar day, the 6 days before it, or older.
 */
export function ageGroup(iso: string, now: number): AgeGroup {
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  const edited = Date.parse(iso);
  if (edited >= today.getTime()) return 'Today';
  if (edited >= today.getTime() - 6 * DAY_MS) return 'This week';
  return 'Older';
}

/**
 * The row the keyboard moves to. Arrow keys move one row and stop at the ends;
 * Home and End jump to them. Null when the key is not one of these or there
 * is nowhere to go.
 */
export function rowAfterKey(ids: readonly string[], current: string | undefined, key: string): string | null {
  if (ids.length === 0) return null;
  const from = current === undefined ? -1 : ids.indexOf(current);
  const to =
    key === 'Home'
      ? 0
      : key === 'End'
        ? ids.length - 1
        : key === 'ArrowDown'
          ? Math.min(ids.length - 1, from + 1)
          : key === 'ArrowUp'
            ? Math.max(0, from - 1)
            : null;
  return to === null ? null : (ids[to] ?? null);
}

const relative = new Intl.RelativeTimeFormat('en', { numeric: 'always' });

/**
 * How long ago a draft was edited, in words: "2 hours ago". A length of time
 * needs no time zone, so it is right for every reader.
 */
export function timeAgo(iso: string, now = Date.now()): string {
  const minutes = Math.floor((now - Date.parse(iso)) / 60_000);
  if (minutes < 1) return 'less than 1 minute ago';
  if (minutes < 60) return relative.format(-minutes, 'minute');
  if (minutes < 60 * 24) return relative.format(-Math.floor(minutes / 60), 'hour');
  return relative.format(-Math.floor(minutes / (60 * 24)), 'day');
}

/** The names of Write's lists, as their filter and the folded list's button say them. */
export const LIST_WORDS = { drafts: 'Drafts', scheduled: 'Scheduled', posted: 'Posted', failed: 'Failed' } as const;

/**
 * The window width (not the pane's) from which Write's list stays beside an open draft: the menu 212, the list
 * 320, and a composer of at least 1040 with the words and the rail side by side. Narrower, an open draft folds
 * the list into a "Drafts 3" button at the top left of the draft; the button opens the list over the draft, which
 * stays open behind it. With no draft open, the list is the place and never folds. (`--breakpoint-wide`.)
 */
export const LIST_BESIDE_FROM = 1600;
export const listFolds = (windowWidth: number, draftOpen: boolean) => draftOpen && windowWidth < LIST_BESIDE_FROM;

/** The folded list's button: the list the open item is in, and its count. */
export function foldButton(list: keyof typeof LIST_WORDS, count: number | null): { words: string; count: string } {
  return { words: LIST_WORDS[list], count: count ? count.toLocaleString('en-US') : '' };
}
