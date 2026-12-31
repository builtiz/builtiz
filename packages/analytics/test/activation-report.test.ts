import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';

const query = readFileSync(new URL('../reports/activation.hogql', import.meta.url), 'utf8');
const day = 86400;
const reportAt = 100 * day;
const signup = reportAt - 14 * day;

interface Observation {
  account: string;
  event: string;
  at: number;
  properties?: Record<string, boolean | string>;
  internal?: boolean;
}

function report(observations: Observation[]) {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec(`CREATE TABLE events (
      distinct_id TEXT, event TEXT, timestamp INTEGER, properties TEXT, internal INTEGER
    )`);
    const insert = db.prepare('INSERT INTO events VALUES (?, ?, ?, ?, ?)');
    for (const row of observations) {
      insert.run(row.account, row.event, row.at, JSON.stringify(row.properties ?? {}), row.internal ? 1 : 0);
    }
    db.function('now', () => reportAt);
    db.function('toUnixTimestamp', value => value);
    db.function('toString', value => value === null ? null : String(value));
    // SQLite represents the source event properties and time in the fixture. Only adapt the
    // HogQL source expressions here. Its joins, temporal comparisons, groupings and counters
    // execute verbatim against the isolated events.
    const localQuery = query
      .replace('person.properties.internal', 'internal')
      .replace(/properties\.([a-z_]+)/g, "json_extract(properties, '$.$1')")
      .replace('now() - INTERVAL 35 DAY', `now() - ${35 * day}`);
    return db.prepare(localQuery).get();
  } finally {
    db.close();
  }
}

function entry(account: string, event: string, afterSignup = 0, properties?: Observation['properties']): Observation {
  return { account, event, at: signup + afterSignup, properties };
}

const social = (id: string, t: number) => entry(id, 'social_account_connected', t, { network: 'bluesky', reconnected: false });
const draft = (id: string, t: number) => entry(id, 'draft_created', t);
const schedule = (id: string, t: number, postId: string, postNow = false) =>
  entry(id, 'post_scheduled', t, { network: 'bluesky', post_id: postId, post_now: postNow });
const posted = (id: string, t: number, postId: string) =>
  entry(id, 'post_posted', t, { network: 'bluesky', post_id: postId });

const assistantDraft = (id: string, t: number, outcome = 'drafted') =>
  entry(id, 'assistant_tool_called', t, { tool: 'create_draft', outcome });

describe('seven-day activation report', () => {
  it('counts distinct accounts across either order, assistant drafts, duplicate events and post-now requests', () => {
    const observations = [
      // Social first, multiple destinations and repeated events count once per milestone.
      entry('a', 'account_created'), entry('a', 'account_created'), social('a', 1), draft('a', 2),
      entry('a', 'assistant_connected', 3), assistantDraft('a', 4), assistantDraft('a', 5),
      schedule('a', 6, 'a1'), schedule('a', 6, 'a1'), schedule('a', 7, 'a2', true),
      posted('a', 8, 'a1'), posted('a', 9, 'a2'),
      // An assistant can write before the user connects their social network.
      entry('b', 'account_created'), entry('b', 'assistant_connected', 1), assistantDraft('b', 2),
      social('b', 3), schedule('b', 4, 'b1', true), posted('b', 5, 'b1'),
      // A reconnect does not satisfy a new connection milestone. Refused tools do not save drafts.
      entry('c', 'account_created'), entry('c', 'assistant_connected', 1), assistantDraft('c', 2, 'refused'),
      entry('c', 'social_account_connected', 3, { reconnected: true, network: 'bluesky' }),
      assistantDraft('c', 4),
      // Same-second milestones are grouped without inferring an order. A failure, an uncertain
      // delivery or a post without a matching qualified schedule cannot complete the full path.
      entry('d', 'account_created'), social('d', 1), draft('d', 1), schedule('d', 2, 'd1'),
      entry('d', 'post_failed', 3, { post_id: 'd1' }), entry('d', 'post_unconfirmed', 4, { post_id: 'd1' }),
      posted('d', 5, 'different-post'),
      // An early schedule before the readiness milestones counts independently.
      entry('e', 'account_created'), schedule('e', 1, 'e1'), social('e', 2), draft('e', 3), posted('e', 4, 'e1'),
      // Schedule succeeded but delivery remains uncertain, so no posted count.
      entry('f', 'account_created'), social('f', 1), draft('f', 2), schedule('f', 3, 'f1'),
      entry('f', 'post_unconfirmed', 4, { post_id: 'f1' }),
    ];
    expect(report(observations)).toEqual({
      signups: 6, social_connected: 5, assistant_connected: 3, either_connected: 6,
      drafted: 6, editor_drafted: 4, assistant_drafted: 3, assistant_connected_then_drafted: 3,
      drafted_and_social_connected: 5, social_first: 3, draft_first: 1, same_second: 1,
      scheduled_or_post_now: 5, future_scheduled: 4, post_now_requested: 2,
      scheduled_after_both: 4, posted: 4, completed_observed_path: 2,
    });
  });

  it('includes only mature signups and milestones in the half-open seven-day window', () => {
    const observations = [
      entry('a', 'account_created'), draft('a', -1), social('a', 7 * day),
      assistantDraft('a', 7 * day - 1), schedule('a', 7 * day, 'late'), posted('a', 7 * day + 1, 'late'),
      entry('a', 'social_account_connected', 1, { network: 'fake', reconnected: false }),
      entry('a', 'post_scheduled', 2, { network: 'fake', post_id: 'fake', post_now: false }),
      entry('a', 'post_posted', 3, { network: 'fake', post_id: 'fake' }),
      // Exclude internal, unknown-signup, recent and old accounts.
      { ...entry('internal', 'account_created'), internal: true }, { ...draft('internal', 1), internal: true },
      draft('missing-signup', 1),
      { account: 'new', event: 'account_created', at: reportAt - 7 * day + 1 },
      { account: 'old', event: 'account_created', at: reportAt - 35 * day - 1 },
      // The signup cohort includes its two boundary times.
      { account: 'oldest', event: 'account_created', at: reportAt - 35 * day },
      { account: 'newest', event: 'account_created', at: reportAt - 7 * day },
    ];
    expect(report(observations)).toMatchObject({
      signups: 3, social_connected: 0, assistant_connected: 0, either_connected: 0,
      drafted: 1, editor_drafted: 0, assistant_drafted: 1, assistant_connected_then_drafted: 0, drafted_and_social_connected: 0,
      scheduled_or_post_now: 0, scheduled_after_both: 0, posted: 0, completed_observed_path: 0,
    });
  });

  it('returns a single row of zeros when the cohort is empty', () => {
    expect(Object.values(report([]) ?? {})).toEqual(Array(18).fill(0));
  });
});
