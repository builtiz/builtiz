/**
 * Write's lists and the Calendar as people see them: the API answers one row per post per account, and a post
 * sent to several accounts shows as one item, with a network mark per account. Plain code with tests
 * (post-groups.test.ts).
 *
 * The rules:
 * - Rows join when they share a draft, a time (to the minute) and a state family. When the times or the states
 *   differ, the post shows as one item per account. A block's dot, state word, note colour and "…" menu come from
 *   its first row, so a family is one state: failed never joins on hold (only failed offers "Schedule again"), and
 *   posting never joins checking. A post only the person can settle ("Needs you") is a family of its own.
 * - An item of a draft that split says so (`split`), so its "…" can name its accounts; the item of the part that did
 *   not post, when another part did, carries the post pane's sentence (`partly`, lib/post-rows.ts `wholeLine`).
 * - Grouping reads every row held, not only rows next to each other: a group cut across two pages joins up when
 *   the next page arrives.
 * - A Calendar block dragged moves every account still waiting in it (lib/post-rows.ts `changeWholeTime`).
 */

import { canChangeTime } from './schedule-times';
import type { PostState, PostSummary } from '@builtiz/contracts';
import type { PostNetwork } from '@builtiz/connectors/rules';
import { wholeLine } from './post-rows';
import { couldStillAppear, needsYou } from './social-accounts';

/** The rows that show as one block: one state, and "Needs you" apart from the rest of that state. */
export type Family = PostState | `${PostState}:needs_you` | 'failed:uncertain';

export function familyOf(row: Pick<PostSummary, 'state' | 'problem' | 'socialAccount' | 'publishAt'>): Family {
  if (couldStillAppear(row)) return 'failed:uncertain';
  return needsYou(row) ? `${row.state}:needs_you` : row.state;
}

export interface PostGroup<T> {
  /** The same while rows join it: the draft, the minute and the family. */
  key: string;
  draftId: string;
  /** The minute the post is at, as a time. */
  minute: number;
  family: Family;
  /** Its rows, in the order the list holds them. */
  rows: T[];
  /** One mark per account, in the order of its rows. */
  networks: PostNetwork[];
  /** True when the draft shows as more than one item here (its times or states differ). */
  split: boolean;
  /** On the item of the part that did not post, when another part did: "Posted on Bluesky. Not posted on LinkedIn." */
  partly: string | null;
}

const MINUTE_MS = 60_000;

type Row = Pick<PostSummary, 'id' | 'draftId' | 'publishAt' | 'state' | 'network' | 'problem' | 'socialAccount'>;

/** The rows held, as posts people see, in the order each group's first row is held. */
export function groupRows<T extends Row>(rows: readonly T[]): PostGroup<T>[] {
  const groups = new Map<string, PostGroup<T>>();
  for (const row of rows) {
    const minute = Math.floor(Date.parse(row.publishAt) / MINUTE_MS) * MINUTE_MS;
    const family = familyOf(row);
    const key = `${row.draftId}|${minute}|${family}`;
    const group = groups.get(key);
    if (group) {
      group.rows.push(row);
      group.networks.push(row.network);
    } else {
      groups.set(key, { key, draftId: row.draftId, minute, family, rows: [row], networks: [row.network], split: false, partly: null });
    }
  }
  const all = [...groups.values()];
  const ofDraft = new Map<string, PostGroup<T>[]>();
  for (const group of all) ofDraft.set(group.draftId, [...(ofDraft.get(group.draftId) ?? []), group]);
  for (const items of ofDraft.values()) {
    if (items.length < 2) continue;
    const words = wholeLine(items.flatMap((item) => item.rows)).words;
    for (const item of items) {
      item.split = true;
      if (words && (item.rows[0]!.state === 'failed' || item.rows[0]!.state === 'on_hold')) item.partly = words;
    }
  }
  return all;
}

/** What dragging a block moves: every account still waiting in it; the rest stay, and are named after the move. */
export function groupMove<T extends Row>(group: Pick<PostGroup<T>, 'rows'>): { move: T[]; stay: T[] } {
  const move = group.rows.filter((row) => canChangeTime(row));
  return { move, stay: group.rows.filter((row) => !move.includes(row)) };
}
