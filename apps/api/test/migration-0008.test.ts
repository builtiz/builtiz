import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDb, migrationsFolder, runMigrations } from '@builtiz/db';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { testDatabaseUrl } from './helpers.js';

/**
 * Migration 0008 (One post to several accounts) on a database that already holds posts: a draft scheduled on a
 * social account before it must answer that account as chosen, so the composer shows its chip ticked.
 */

const name = `builtiz_migration8_${Date.now()}`;
let url: string;
let folder: string;

beforeAll(async () => {
  const admin = createDb(testDatabaseUrl(), 1, 'migration-test-admin');
  await admin.pool.query(`create database ${name}`);
  await admin.pool.end();
  const target = new URL(testDatabaseUrl());
  target.pathname = `/${name}`;
  url = target.toString();

  // The migrations as they stood before 0008.
  folder = mkdtempSync(join(tmpdir(), 'builtiz-migrations-'));
  cpSync(migrationsFolder, folder, { recursive: true });
  const journalPath = join(folder, 'meta', '_journal.json');
  const journal = JSON.parse(readFileSync(journalPath, 'utf8')) as { entries: Array<{ idx: number }> };
  journal.entries = journal.entries.filter((entry) => entry.idx < 8);
  writeFileSync(journalPath, JSON.stringify(journal));
  const { db, pool } = createDb(url, 1, 'migration-test');
  await migrate(db, { migrationsFolder: folder });
  await pool.end();
});

afterAll(async () => {
  rmSync(folder, { recursive: true, force: true });
  const admin = createDb(testDatabaseUrl(), 1, 'migration-test-admin');
  await admin.pool.query(`drop database if exists ${name} with (force)`);
  await admin.pool.end();
});

describe('migration 0008', () => {
  it('marks the social account of every live post as chosen for its draft, and no canceled or test network one', async () => {
    const { pool: client } = createDb(url, 1, 'migration-test');
    try {
      const [{ id: account }] = (await client.query(`insert into accounts default values returning id`)).rows;
      const [{ id: sky }] = (
        await client.query(`insert into social_accounts (account_id, network, network_account_id, handle) values ($1, 'bluesky', 'did:plc:a', 'maya.test') returning id`, [account])
      ).rows;
      const draft = async () => (await client.query(`insert into drafts (account_id) values ($1) returning id`, [account])).rows[0].id as string;
      const [live, canceled, test] = [await draft(), await draft(), await draft()];
      await client.query(
        `insert into posts (account_id, draft_id, text, status, publish_at, social_account_id, network) values
           ($1, $2, 'live', 'scheduled', now() + interval '1 day', $5, 'bluesky'),
           ($1, $3, 'moved back', 'canceled', now() + interval '1 day', $5, 'bluesky'),
           ($1, $4, 'test network', 'scheduled', now() + interval '1 day', null, 'fake')`,
        [account, live, canceled, test, sky],
      );
      await runMigrations(url);
      const { rows } = await client.query(`select draft_id::text as draft, social_account_id::text as social from draft_social_accounts`);
      expect(rows).toEqual([{ draft: live, social: sky }]);
    } finally {
      await client.end();
    }
  });
});
