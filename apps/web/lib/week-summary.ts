import type { PostState, PostSummary } from '@builtiz/contracts';
import { postsByDay } from './calendar-dates';
import { groupRows } from './post-groups';
import { couldStillAppear, needsYou } from './social-accounts';

type Status = PostState | 'review';
const labels: Record<Status, string> = {
  posted: 'posted', scheduled: 'scheduled', posting: 'posting now', checking: 'checking',
  on_hold: 'on hold', failed: 'failed', review: 'to review',
};

function summary(states: Status[]) {
  const counts = new Map<Status, number>();
  for (const state of states) counts.set(state, (counts.get(state) ?? 0) + 1);
  return [...counts].map(([key, n]) => `${n} ${labels[key]}`).join(' · ');
}

/** Match Calendar's scheduled dates and status groups. An incomplete read must never suggest an empty day. */
export function weekSummary(days: string[], rows: PostSummary[], zone: string, complete: boolean) {
  const byDate = postsByDay(rows, zone);
  const entries = days.map(date => {
    const day = byDate.get(date) ?? [];
    const states = groupRows(day).map(({ rows }): Status => {
      const first = rows[0]!;
      return needsYou(first) || couldStillAppear(first) ? 'review' : first.state;
    });
    return {
      date, states, networks: [...new Set(day.map(post => post.network))],
      label: summary(states) || (complete ? 'No posts' : 'Open day'),
    };
  });
  return { entries, summary: complete ? summary(entries.flatMap(day => day.states)) || 'No posts this week' : 'Some posts may be missing. Open a day to see more.' };
}
