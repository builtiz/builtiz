import { TAG_MAX, TAG_SUGGESTIONS_MAX, type TagSuggestion } from '@builtiz/contracts';
import type { Database } from '@builtiz/db';
import { sql } from 'drizzle-orm';

/**
 * The person's own hashtags, suggested after `#`: found in the words of their drafts (the shared words and each
 * network's version) and of their posts. No network is asked.
 *
 * A hashtag is `#` at the start of a word (the start of the words, or after a space or line break, as the LinkedIn
 * connector reads it), then letters, digits and underscores, not only digits, at most 64 characters. A tag counts
 * once per draft: a post carries its draft's words to each social account, and a draft's versions repeat its shared
 * words, so counting every copy would rank a draft sent to three networks above three drafts. Deleted drafts and
 * canceled posts are left out.
 *
 * Postgres cuts out each word after a `#` (to the next space or `#`); this file keeps the letters, digits and
 * underscores at its start by Unicode's own classes, so a tag in any script counts whatever the database's locale.
 */

/** A word's leading letters, marks, digits and underscores: the tag. */
const TAG_PART = /^[\p{L}\p{M}\p{N}_]+/u;
const ONLY_DIGITS = /^\p{N}+$/u;
/**
 * The most characters of a word kept after a `#`: more than any tag, so a longer word is seen as too long. (Cut after
 * the match: a bounded repeat in the pattern made Postgres's regex about 7 times slower.)
 */
const WORD_CUT = TAG_MAX * 2;

/** The tag in a word cut out after `#`, or undefined when it is none (empty, only digits, or longer than 64). */
export function tagIn(word: string): string | undefined {
  const tag = TAG_PART.exec(word)?.[0];
  if (!tag || [...tag].length > TAG_MAX || ONLY_DIGITS.test(tag)) return undefined;
  return tag;
}

/**
 * The account's tags, most used first, then most recently used, at most 200. Tags that differ only in case are one
 * tag, written the way the person wrote it most (then most recently).
 */
export async function listTags(db: Database, accountId: string): Promise<TagSuggestion[]> {
  // One row per draft and word after `#`, with when the draft (or its post) last changed. Each part reads the
  // account's own rows through its index, and only words that hold a `#`.
  const result = await db.execute<{ draft_id: string; word: string; at: string }>(sql`
    with words as (
      select d.id as draft_id, t.text, d.updated_at as at
        from drafts d join draft_texts t on t.draft_id = d.id
        where d.account_id = ${accountId} and d.deleted_at is null and strpos(t.text, '#') > 0
      union all
      select d.id, v.text, d.updated_at
        from drafts d join draft_versions v on v.draft_id = d.id
        where d.account_id = ${accountId} and d.deleted_at is null and strpos(v.text, '#') > 0
      union all
      select p.draft_id, p.text, p.created_at
        from posts p
        where p.account_id = ${accountId} and p.status <> 'canceled' and strpos(p.text, '#') > 0
    )
    select w.draft_id, left(m.found[1], ${WORD_CUT}) as word, max(w.at) as at
      from words w cross join lateral regexp_matches(w.text, '(?:^|\\s)#([^\\s#]+)', 'g') as m(found)
      group by 1, 2`);

  // Per tag in lower case: the drafts that used it, when last, and how often each spelling was used.
  const tags = new Map<string, { drafts: Set<string>; at: number; spellings: Map<string, { count: number; at: number }> }>();
  for (const row of result.rows) {
    const tag = tagIn(row.word);
    if (!tag) continue;
    const at = new Date(row.at).getTime();
    const key = tag.toLowerCase();
    let entry = tags.get(key);
    if (!entry) {
      entry = { drafts: new Set(), at, spellings: new Map() };
      tags.set(key, entry);
    }
    entry.drafts.add(row.draft_id);
    entry.at = Math.max(entry.at, at);
    const spelling = entry.spellings.get(tag) ?? { count: 0, at };
    spelling.count += 1;
    spelling.at = Math.max(spelling.at, at);
    entry.spellings.set(tag, spelling);
  }
  const ranked = [...tags.entries()].map(([key, entry]) => {
    const [tag] = [...entry.spellings.entries()].sort(([a, x], [b, y]) => y.count - x.count || y.at - x.at || (a < b ? -1 : a > b ? 1 : 0))[0]!;
    return { key, tag, count: entry.drafts.size, at: entry.at };
  });
  ranked.sort((x, y) => y.count - x.count || y.at - x.at || (x.key < y.key ? -1 : x.key > y.key ? 1 : 0));
  return ranked.slice(0, TAG_SUGGESTIONS_MAX).map(({ tag, count }) => ({ tag, count }));
}
