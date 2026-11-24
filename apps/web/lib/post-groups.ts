/**
 * Write's lists and the Calendar as people see them: the API answers one row per post per account, and a post
 * sent to several accounts shows as one item, with a network mark per account. Plain code with tests
 * (post-groups.test.ts).
 *
 * The rules:
 * - Rows join when they share a draft, a time (to the minute) and a state family. When the times or the states
 *   differ, the post shows as one item per account.
 * - Grouping reads every row held, not only rows next to each other: a group cut across two pages joins up when
 *   the next page arrives.
 * - A Calendar block dragged moves every account still waiting in it (lib/post-rows.ts `changeWholeTime`).
 */

import type { PostState, PostSummary } from '@builtiz/contracts';
import type { PostNetwork } from '@builtiz/connectors/rules';

/** States that show as one: waiting for its time, being posted, posted, or stopped (failed or on hold). */
export type Family = 'waiting' | 'working' | 'posted' | 'stopped';

export function familyOf(state: PostState): Family {
  if (state === 'scheduled') return 'waiting';
  if (state === 'posting' || state === 'checking') return 'working';
  if (state === 'posted') return 'posted';
  return 'stopped';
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
}

const MINUTE_MS = 60_000;

type Row = Pick<PostSummary, 'id' | 'draftId' | 'publishAt' | 'state' | 'network'>;

/** The rows held, as posts people see, in the order each group's first row is held. */
export function groupRows<T extends Row>(rows: readonly T[]): PostGroup<T>[] {
  const groups = new Map<string, PostGroup<T>>();
  for (const row of rows) {
    const minute = Math.floor(Date.parse(row.publishAt) / MINUTE_MS) * MINUTE_MS;
    const family = familyOf(row.state);
    const key = `${row.draftId}|${minute}|${family}`;
    const group = groups.get(key);
    if (group) {
      group.rows.push(row);
      group.networks.push(row.network);
    } else {
      groups.set(key, { key, draftId: row.draftId, minute, family, rows: [row], networks: [row.network] });
    }
  }
  return [...groups.values()];
}

/** What dragging a block moves: every account still waiting in it; the rest stay, and are named after the move. */
export function groupMove<T extends Row>(group: Pick<PostGroup<T>, 'rows'>): { move: T[]; stay: T[] } {
  return { move: group.rows.filter((row) => row.state === 'scheduled'), stay: group.rows.filter((row) => row.state !== 'scheduled') };
}
