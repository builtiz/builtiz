import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDb, migrationsFolder, runMigrations } from '@builtiz/db';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { testDatabaseUrl } from './helpers.js';

/**
 * Migration 0004 (Schedule and approve) on a database that already holds posts: posts saved before it
 * name their account as text and come from no draft. It must keep every one, give each a real account
 * and a draft of its own, and leave posts that already name an account where they are.
 */

const name = `builtiz_migration_${Date.now()}`;
let url: string;
let folder: string;

beforeAll(async () => {
  const admin = createDb(testDatabaseUrl(), 1, 'migration-test-admin');
  await admin.pool.query(`create database ${name}`);
  await admin.pool.end();
  const target = new URL(testDatabaseUrl());
  target.pathname = `/${name}`;
  url = target.toString();

  // The migrations as they stood before 0004.
  folder = mkdtempSync(join(tmpdir(), 'builtiz-migrations-'));
  cpSync(migrationsFolder, folder, { recursive: true });
  const journalPath = join(folder, 'meta', '_journal.json');
  const journal = JSON.parse(readFileSync(journalPath, 'utf8')) as { entries: Array<{ idx: number }> };
  journal.entries = journal.entries.filter((entry) => entry.idx < 4);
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

describe('migration 0004', () => {
  it('keeps every earlier post, each with an account and a draft holding its text', async () => {
    const { pool: client } = createDb(url, 1, 'migration-test');
    try {
      const [{ id: owned }] = (await client.query(`insert into accounts default values returning id`)).rows;
      await client.query(
        `insert into posts (account_id, text, status, publish_at) values
           ('local', 'from before sign-in', 'posted', now() - interval '1 day'),
           ('account-7', 'from a load test', 'scheduled', now() + interval '1 day'),
           ('local', 'reply lost', 'unconfirmed', now() - interval '1 hour'),
           ($1, 'already an account', 'failed', now())`,
        [owned],
      );
      await client.query(`update posts set created_at = now() - interval '2 days'`);
      await runMigrations(url);

      const { rows } = await client.query(
        `select p.text, p.account_id::text as account, d.account_id::text as draft_account, t.text as draft_text, p.approved_at is not null as approved
           from posts p join drafts d on d.id = p.draft_id join draft_texts t on t.draft_id = d.id order by p.text`,
      );
      expect(rows).toHaveLength(4);
      for (const row of rows as Array<Record<string, unknown>>) {
        expect(row.draft_text).toBe(row.text);
        expect(row.draft_account).toBe(row.account);
        expect(row.approved).toBe(true);
      }
      const byText = Object.fromEntries(rows.map((r: { text: string; account: string }) => [r.text, r.account]));
      // 'local' was the one person before sign-in: the oldest account. A made-up name goes to a new account
      // with no owner, never to a real person's account, so it cannot post from it.
      expect(byText['from before sign-in']).toBe(owned);
      expect(byText['already an account']).toBe(owned);
      expect(byText['from a load test']).not.toBe(owned);
      // Nothing moved posts without a new approval: the waiting one is canceled, the posted one kept.
      const states = await client.query(`select text, status, canceled_at is not null as canceled from posts order by text`);
      const status = Object.fromEntries(states.rows.map((r: { text: string; status: string }) => [r.text, r.status]));
      expect(status).toEqual({ 'already an account': 'failed', 'from a load test': 'canceled', 'from before sign-in': 'posted', 'reply lost': 'unconfirmed' });
      // Canceled at the time it was made, so Undo (within a minute of a person's own Move to drafts) never brings it back.
      const old = await client.query(`select canceled_at < now() - interval '1 hour' as long_ago from posts where text = 'from a load test'`);
      expect(old.rows[0].long_ago).toBe(true);
      const members = await client.query(`select count(*)::int as n from memberships where account_id = $1`, [byText['from a load test']]);
      expect(members.rows[0].n).toBe(0);
      const zone = await client.query(`select time_zone from accounts`);
      expect(zone.rows.every((r: { time_zone: string | null }) => r.time_zone === null)).toBe(true);
    } finally {
      await client.end();
    }
  });
});
