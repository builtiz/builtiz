import type { DbHandle } from '@builtiz/db';
import { createQueue, installQueue } from '@builtiz/queue';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { freshDb, testDatabaseUrl } from './helpers.js';

let handle: DbHandle;
beforeAll(async () => { handle = await freshDb(); });
afterAll(async () => { await handle?.pool.end(); });

it('keeps the installer open until a queued background index build is complete', async () => {
  // pg-boss 12.43 migration 49 schedules this build outside its migration transaction.
  // Recreate that pending state on our isolated test database using the current package.
  const command = "CREATE INDEX CONCURRENTLY IF NOT EXISTS job_common_i18 ON pgboss.job_common (name, group_id, priority DESC, created_on, start_after) WHERE state < 'active' AND NOT blocked AND group_id IS NOT NULL";
  const index = await handle.pool.query("select to_regclass('pgboss.job_common_i18') is not null as present");
  expect(index.rows[0].present).toBe(true);
  await handle.pool.query('drop index pgboss.job_common_i18');
  const inserted = await handle.pool.query(
    "insert into pgboss.bam (name, version, status, table_name, command) values ($1, 49, 'pending', 'job_common', $2) returning id",
    ['group_fetch_index_build', command]
  );
  const id = inserted.rows[0].id;
  // A previous migrator has just polled. An immediate retry must wait for the next poll.
  await handle.pool.query('update pgboss.version set bam_on = now()');
  try {
    await installQueue(testDatabaseUrl());
    const done = await handle.pool.query('select status from pgboss.bam where id = $1', [id]);
    expect(done.rows[0].status).toBe('completed');
    const valid = await handle.pool.query(
      "select indisvalid, indisready from pg_index where indexrelid = 'pgboss.job_common_i18'::regclass"
    );
    expect(valid.rows).toEqual([{ indisvalid: true, indisready: true }]);
  } finally {
    await handle.pool.query('delete from pgboss.bam where id = $1', [id]);
    await handle.pool.query(command);
  }
}, 120_000);

it('repairs an invalid index after a stale interrupted migration claim', async () => {
  const command = "CREATE INDEX CONCURRENTLY IF NOT EXISTS job_common_i18 ON pgboss.job_common (name, group_id, priority DESC, created_on, start_after) WHERE state < 'active' AND NOT blocked AND group_id IS NOT NULL";
  const queue = await createQueue(testDatabaseUrl(), { role: 'api' });
  try {
    for (const id of ['bam-test-1', 'bam-test-2']) await queue.schedulePublish(id, id, new Date());
  } finally {
    await queue.stop();
  }
  await handle.pool.query('drop index pgboss.job_common_i18');
  // A real concurrent build that fails leaves an invalid index, without catalog edits.
  await expect(handle.pool.query('create unique index concurrently job_common_i18 on pgboss.job_common (name)')).rejects.toThrow();
  const before = await handle.pool.query("select indisvalid from pg_index where indexrelid = 'pgboss.job_common_i18'::regclass");
  expect(before.rows).toEqual([{ indisvalid: false }]);
  const row = await handle.pool.query(
    "insert into pgboss.bam (name, version, status, table_name, command, started_on) values ($1, 49, 'in_progress', 'job_common', $2, now() - interval '6 minutes') returning id",
    ['group_fetch_index_build', command]
  );
  try {
    await installQueue(testDatabaseUrl());
    expect((await handle.pool.query('select status from pgboss.bam where id = $1', [row.rows[0].id])).rows).toEqual([{ status: 'completed' }]);
    expect((await handle.pool.query("select indisvalid, indisready from pg_index where indexrelid = 'pgboss.job_common_i18'::regclass")).rows).toEqual([{ indisvalid: true, indisready: true }]);
  } finally {
    await handle.pool.query('delete from pgboss.bam where id = $1', [row.rows[0].id]);
    await handle.pool.query('delete from pgboss.job where data->>\'postId\' in (\'bam-test-1\', \'bam-test-2\')');
  }
});

it('refuses success when a migration record is complete but its index is missing', async () => {
  const command = "CREATE INDEX CONCURRENTLY IF NOT EXISTS job_common_i18 ON pgboss.job_common (name, group_id, priority DESC, created_on, start_after) WHERE state < 'active' AND NOT blocked AND group_id IS NOT NULL";
  await handle.pool.query('drop index pgboss.job_common_i18');
  const row = await handle.pool.query(
    "insert into pgboss.bam (name, version, status, table_name, command) values ($1, 49, 'completed', 'job_common', $2) returning id",
    ['group_fetch_index_build', command]
  );
  try {
    await expect(installQueue(testDatabaseUrl())).rejects.toThrow('Queue migration index is missing or invalid');
  } finally {
    await handle.pool.query('delete from pgboss.bam where id = $1', [row.rows[0].id]);
    await handle.pool.query(command);
  }
});
