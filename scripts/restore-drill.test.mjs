// Run only against a disposable local Postgres cluster. The databases and
// synthetic fixtures remain in that cluster for inspection until it is stopped.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const server = process.env.RESTORE_DRILL_TEST_SERVER ?? '';
assert.ok(/^postgresql:\/\/127\.0\.0\.1:\d{4,5}\/postgres$/.test(server), 'Use an explicitly isolated local cluster');
const env = { PATH: process.env.PATH, HOME: process.env.HOME, TMPDIR: process.env.TMPDIR };
const script = fileURLToPath(new URL('restore-drill.sh', import.meta.url));

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { encoding: 'utf8', timeout: 15_000, env: { ...env, ...options } });
  assert.ifError(result.error);
  return result;
}

function query(url, sql) {
  const result = run('psql', [url, '-XAt', '-v', 'ON_ERROR_STOP=1', '-c', sql]);
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}

function database() {
  const name = 'bt_drill_' + randomUUID().replaceAll('-', '');
  query(server, `create database ${name} template template0;`);
  return new URL(name, server).href;
}

function drill(source, target, options = {}) {
  return run('bash', [script], { SOURCE_URL: source, TARGET_URL: target, ...options });
}

function refuse(result, message) {
  assert.notEqual(result.status, 0);
  assert.match(result.stdout + result.stderr, message);
  assert.doesNotMatch(result.stdout, /^PASS:/m);
}

function fixtures(url) {
  query(url, `create table aaa (id integer primary key, note text);
    insert into aaa values (1, 'synthetic one'), (2, 'synthetic two');
    create table zzz_conflict (id integer);
    create schema fixture;
    create table fixture.items (id integer) partition by range (id);
    create table fixture.items_low partition of fixture.items for values from (0) to (10);
    insert into fixture.items values (3), (4);`);
}

function wrapper(t, command, contents) {
  const directory = mkdtempSync(join(tmpdir(), 'builtiz-restore-test-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const result = run('sh', ['-c', 'command -v ' + command]);
  assert.equal(result.status, 0);
  writeFileSync(join(directory, command), '#!/bin/bash\nset -eu\n' + contents, { mode: 0o700 });
  return { PATH: directory + delimiter + env.PATH, REAL_COMMAND: result.stdout.trim() };
}

test('the restore drill protects and verifies fresh synthetic databases', async t => {
  const source = database();
  const target = database();

  await t.test('refuses a source with no tables before the target changes', () => {
    refuse(drill(source, target), /source database has no user tables/);
    assert.equal(query(target, "select to_regclass('public.aaa') is null"), 't');
  });

  fixtures(source);

  await t.test('refuses a target with just a sequence and also refuses the source as a target', () => {
    const occupied = database();
    query(occupied, 'create sequence keep_this start with 91;');
    refuse(drill(source, occupied), /target database already contains objects/);
    assert.equal(query(occupied, 'select last_value from keep_this'), '91');
    assert.equal(query(occupied, "select to_regclass('public.aaa') is null"), 't');
    refuse(drill(source, source), /target database already contains objects/);
    assert.equal(query(source, 'select count(*) from aaa'), '2');
  });

  await t.test('refuses targets holding only a large object, including an empty one', () => {
    for (const fixture of [
      { create: "select lo_from_bytea(18001, convert_to('synthetic retained value', 'UTF8'))", value: 'synthetic retained value' },
      { create: 'select lo_create(18001)', value: '' },
    ]) {
      const occupied = database();
      assert.equal(query(occupied, fixture.create), '18001');
      refuse(drill(source, occupied), /target database already contains objects/);
      assert.equal(query(occupied, 'select count(*) from pg_catalog.pg_largeobject_metadata'), '1');
      assert.equal(query(occupied, "select convert_from(lo_get(18001), 'UTF8')"), fixture.value);
      assert.equal(query(occupied, "select to_regclass('public.aaa') is null"), 't');
      assert.equal(query(occupied, "select to_regnamespace('fixture') is null"), 't');
      assert.equal(query(source, 'select count(*) from aaa'), '2');
    }
  });

  await t.test('refuses a target given a large object during the dump', t => {
    const occupied = database();
    const changingDump = wrapper(t, 'pg_dump', `
if [ "$1" = "--version" ]; then exec "$REAL_COMMAND" "$@"; fi
"$REAL_COMMAND" "$@"
psql "$TARGET_URL" -X -v ON_ERROR_STOP=1 -c "select lo_create(18001)"
`);
    refuse(drill(source, occupied, changingDump), /target database already contains objects/);
    assert.equal(query(occupied, 'select count(*) from pg_catalog.pg_largeobject_metadata'), '1');
    assert.equal(query(occupied, 'select octet_length(lo_get(18001))'), '0');
    assert.equal(query(occupied, "select to_regclass('public.aaa') is null"), 't');
    assert.equal(query(occupied, "select to_regnamespace('fixture') is null"), 't');
  });

  await t.test('detects a changed source count before touching the target', t => {
    const changingDump = wrapper(t, 'pg_dump', `
if [ "$1" = "--version" ]; then exec "$REAL_COMMAND" "$@"; fi
"$REAL_COMMAND" "$@"
psql "$SOURCE_URL" -X -v ON_ERROR_STOP=1 -c "insert into aaa values (3, 'synthetic three')"
`);
    refuse(drill(source, target, changingDump), /source table counts changed during the dump/);
    assert.equal(query(target, "select to_regclass('public.aaa') is null"), 't');
    assert.equal(query(source, 'select count(*) from aaa'), '3');
  });

  await t.test('rolls back restored objects if a conflict appears after the target preflight', t => {
    const conflicted = database();
    const racingRestore = wrapper(t, 'pg_restore', `
psql "$TARGET_URL" -X -v ON_ERROR_STOP=1 -c "create table zzz_conflict (id integer)"
exec "$REAL_COMMAND" "$@"
`);
    refuse(drill(source, conflicted, racingRestore), /already exists/);
    assert.equal(query(conflicted, "select to_regclass('public.aaa') is null"), 't');
    assert.equal(query(conflicted, "select to_regnamespace('fixture') is null"), 't');
    assert.equal(query(conflicted, "select to_regclass('public.zzz_conflict') is not null"), 't');
  });

  await t.test('detects a target-only large object added after the last preflight', t => {
    const contaminated = database();
    const racingRestore = wrapper(t, 'pg_restore', `
psql "$TARGET_URL" -X -v ON_ERROR_STOP=1 -c "select lo_create(18001)"
exec "$REAL_COMMAND" "$@"
`);
    const result = drill(source, contaminated, racingRestore);
    // This object does not conflict with the archive, so pg_restore commits.
    // The verification must still withhold PASS and require isolation.
    assert.equal(query(contaminated, 'select count(*) from aaa'), '3');
    assert.equal(query(contaminated, 'select oid from pg_catalog.pg_largeobject_metadata'), '18001');
    refuse(result, /large-object inventory differs after restore/);
    assert.match(result.stderr, /Keep the target isolated/);
  });

  await t.test('restores ordinary and partitioned tables and verifies fixture contents', () => {
    const result = drill(source, target);
    assert.equal(result.status, 0, result.stderr + result.stdout);
    assert.match(result.stdout, /PASS: every table has the same number of rows/);
    assert.match(result.stdout, /fixture\.items_low\s+2/);
    for (const sql of [
      'select id, note from aaa order by id',
      'select id from fixture.items order by id',
      'select count(*) from only fixture.items',
    ]) {
      assert.equal(query(target, sql), query(source, sql));
    }
    refuse(drill(source, target), /target database already contains objects/);
    assert.equal(query(target, 'select count(*) from aaa'), '3');
  });

  await t.test('detects a changing source large-object inventory before restoring', t => {
    const destination = database();
    const changingDump = wrapper(t, 'pg_dump', `
if [ "$1" = "--version" ]; then exec "$REAL_COMMAND" "$@"; fi
"$REAL_COMMAND" "$@"
psql "$SOURCE_URL" -X -v ON_ERROR_STOP=1 -c "select lo_create(18002)"
`);
    refuse(drill(source, destination, changingDump), /source large-object inventory changed during the dump/);
    assert.equal(query(destination, "select to_regclass('public.aaa') is null"), 't');
    assert.equal(query(destination, 'select count(*) from pg_catalog.pg_largeobject_metadata'), '0');
  });

  await t.test('accepts legitimate source large objects on a fresh target', () => {
    const destination = database();
    assert.equal(query(source, "select lo_from_bytea(18003, convert_to('synthetic archived bytes', 'UTF8'))"), '18003');
    const result = drill(source, destination);
    assert.equal(result.status, 0, result.stderr + result.stdout);
    assert.match(result.stdout, /PASS: every table has the same number of rows/);
    for (const url of [source, destination]) {
      assert.equal(query(url, 'select oid from pg_catalog.pg_largeobject_metadata order by oid'), '18002\n18003');
      assert.equal(query(url, 'select octet_length(lo_get(18002))'), '0');
      assert.equal(query(url, "select convert_from(lo_get(18003), 'UTF8')"), 'synthetic archived bytes');
    }
  });
});
