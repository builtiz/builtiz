import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * Drizzle applies a migration only when its `when` is later than the last one applied, so a migration whose `when` is
 * older than one merged before it is skipped on every database that already ran that one (packages/db/CLAUDE.md).
 */
const folder = new URL('../../../packages/db/migrations/', import.meta.url);
const journal = JSON.parse(readFileSync(new URL('meta/_journal.json', folder), 'utf8')) as { entries: Array<{ idx: number; when: number; tag: string }> };

describe('the migrations journal', () => {
  it("numbers migrations 0, 1, 2… with each one's time later than the one before", () => {
    const { entries } = journal;
    expect(entries.map((entry) => entry.idx)).toEqual(entries.map((_, i) => i));
    for (let i = 1; i < entries.length; i += 1) expect(entries[i]!.when, `${entries[i]!.tag} after ${entries[i - 1]!.tag}`).toBeGreaterThan(entries[i - 1]!.when);
  });

  it('has one SQL file for each entry, with its number', () => {
    const files = readdirSync(folder).filter((name) => name.endsWith('.sql')).sort();
    expect(files).toEqual(journal.entries.map((entry) => `${entry.tag}.sql`));
    for (const entry of journal.entries) expect(entry.tag.startsWith(String(entry.idx).padStart(4, '0'))).toBe(true);
  });
});
