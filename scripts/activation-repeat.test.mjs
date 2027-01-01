import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';

const query = readFileSync(new URL('./activation-repeat.hogql', import.meta.url), 'utf8');
const DAY = 86400;
const now = 100 * DAY;
const joined = now - 14 * DAY;

const event = (account, name, elapsed = 0, properties = {}, internal = false) => ({
  account, name, timestamp: joined + elapsed, properties, internal,
});
const signup = (account, elapsed = 0) => event(account, 'account_created', elapsed);
const editor = (account, elapsed) => event(account, 'draft_created', elapsed);
const assistant = (account, elapsed, outcome = 'drafted') => event(account, 'assistant_tool_called', elapsed, { tool: 'create_draft', outcome });
const schedule = (account, elapsed, postNow = false, network = 'bluesky') => event(account, 'post_scheduled', elapsed, { post_now: postNow, network });
const posted = (account, elapsed) => event(account, 'post_posted', elapsed, { network: 'bluesky' });

function report(events) {
  const database = new DatabaseSync(':memory:');
  try {
    database.exec('CREATE TABLE events (distinct_id TEXT, event TEXT, timestamp INTEGER, properties TEXT, internal INTEGER)');
    const insert = database.prepare('INSERT INTO events VALUES (?, ?, ?, ?, ?)');
    for (const row of events) {
      insert.run(row.account, row.name, row.timestamp, JSON.stringify(row.properties), row.internal === null ? null : Number(row.internal));
    }
    database.function('now', () => now);
    database.function('toUnixTimestamp', value => value);
    database.function('toString', value => value === null ? null : String(value));
    // Adapt only HogQL's source and time expressions. The cohort windows, joins and counts run verbatim.
    const localQuery = query
      .replace('person.properties.internal', 'internal')
      .replace(/properties\.([a-z_]+)/g, "json_extract(properties, '$.$1')")
      .replace('now() - INTERVAL 42 DAY', `now() - ${42 * DAY}`);
    return { ...database.prepare(localQuery).get() };
  } finally {
    database.close();
  }
}

test('counts distinct accounts by first-week actions and next-week return across surfaces', () => {
  const events = [
    signup('app'), editor('app', 1), editor('app', 1), schedule('app', 2), schedule('app', 2), posted('app', 3),
    assistant('app', 7 * DAY),
    signup('assistant'), assistant('assistant', 1), assistant('assistant', 2), schedule('assistant', 3, true),
    editor('assistant', 8 * DAY), schedule('assistant', 8 * DAY + 1),
    signup('both'), editor('both', 1), assistant('both', 2), schedule('both', 3), posted('both', 4),
    editor('both', 7 * DAY), assistant('both', 7 * DAY),
    signup('late'), assistant('late', 8 * DAY),
    signup('quiet'), editor('quiet', 1),
    // Automatic delivery from a previously scheduled post provides no evidence of a return visit.
    signup('background'), schedule('background', 2), posted('background', 8 * DAY),
    signup('refused'), assistant('refused', 1, 'refused'), assistant('refused', 8 * DAY, 'failed'),
    signup('unscheduled'), schedule('unscheduled', 1),
    event('unscheduled', 'assistant_tool_called', 8 * DAY, { tool: 'unschedule_post', outcome: 'unscheduled' }),
    event('unscheduled', 'post_unconfirmed', 8 * DAY),
    signup('read-only'), event('read-only', 'assistant_tool_called', 1, { tool: 'list_drafts', outcome: 'read' }),
  ];
  assert.deepEqual(report(events), {
    signups: 9, first_week_drafted: 4, first_week_editor_drafted: 3, first_week_assistant_drafted: 2,
    first_week_future_scheduled: 4, first_week_post_now_requested: 1, first_week_posted: 2,
    first_week_active: 6, second_week_active: 4, returned: 3, first_observed_activity_in_week_two: 1,
    returned_after_editor_draft: 2, returned_after_assistant_draft: 2, second_week_active_after_delivery: 2,
    returned_with_editor_draft: 2, returned_with_assistant_draft: 2, returned_with_schedule: 1,
  });
});

test('requires a mature observed signup, excludes internal and test activity, and uses half-open intervals', () => {
  const result = report([
    signup('a'), editor('a', -1), assistant('a', 7 * DAY - 1), schedule('a', 7 * DAY),
    editor('a', 14 * DAY), schedule('a', 1, false, 'fake'),
    { ...signup('internal'), internal: true }, { ...editor('internal', 1), internal: true },
    editor('no-signup', 1), signup('new', 1), signup('old', -28 * DAY - 1),
    signup('oldest', -28 * DAY), editor('oldest', -28 * DAY),
    { ...signup('unmarked'), internal: null },
    // An unrelated or malformed action cannot establish schedule or draft completion.
    event('unmarked', 'post_scheduled', 1, { network: 'bluesky' }),
    event('unmarked', 'assistant_tool_called', 1, { tool: 'update_draft', outcome: 'changed' }),
  ]);
  assert.equal(result.signups, 3);
  assert.equal(result.first_week_active, 2);
  assert.equal(result.first_week_drafted, 2);
  assert.equal(result.first_week_future_scheduled, 0);
  assert.equal(result.second_week_active, 1);
  assert.equal(result.returned, 1);
  assert.equal(result.returned_with_editor_draft, 0);
  assert.equal(result.returned_with_schedule, 1);
});

test('returns one row of zero counts when no mature signup was observed', () => {
  assert.deepEqual(Object.values(report([])), Array(17).fill(0));
});
