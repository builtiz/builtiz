import { TELEGRAM_HIDDEN_MARKS } from '@builtiz/connectors/telegram-chat';
import { socialAccounts, type Database, type SocialAccountRow } from '@builtiz/db';
import { and, eq, sql } from 'drizzle-orm';

export function telegramChatTitle(row: Pick<SocialAccountRow, 'name' | 'networkAccountId'>): string {
  return row.name && row.name !== row.networkAccountId ? row.name : 'Telegram chat';
}

// Compare every destination the owner has connected, including historical rows still shown in results.
// Disconnect keeps the row. Only deleting the owner removes it. saveConnection appends new chats
// in order even for concurrent connections. Never expose a Telegram number as a display label.
// Reserve the suffix for these numbers even when a provider chat already uses one as literal text.
const chatName = (alias: 'social_accounts' | 'peer') => {
  const row = sql.identifier(alias);
  return sql`coalesce(${row}.telegram_label, nullif(nullif(${row}.name, ''), ${row}.network_account_id), 'Telegram chat')`;
};
// Compare compatibility forms and whitespace as in the picker. Letter case follows the database locale.
const whitespace = '[\u0009-\u000d \u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+';
const normalized = (alias: 'social_accounts' | 'peer') =>
  sql`lower(trim(regexp_replace(normalize(regexp_replace(${chatName(alias)}, ${TELEGRAM_HIDDEN_MARKS}, '', 'g'), NFKC), ${whitespace}, ' ', 'g')))`;

export const destinationDisplayName = sql<string>`
  case when social_accounts.network = 'telegram' and social_accounts.handle = '' then
    ${chatName('social_accounts')} || coalesce((
      select case when count(*) filter (where peer.handle = '' and ${normalized('peer')} = ${normalized('social_accounts')}) > 1
        or ${normalized('social_accounts')} ~ ' · chat [0-9]+$' then
        ' · Chat ' || (1 + count(*) filter (
          where (peer.created_at, peer.id) < (social_accounts.created_at, social_accounts.id)
        ))::text
      end
      from social_accounts peer
      where peer.account_id = social_accounts.account_id and peer.network = 'telegram'
    ), '')
  else social_accounts.name end`;

export async function readDestinationDisplayName(db: Database, row: SocialAccountRow): Promise<string> {
  if (row.network !== 'telegram' || row.handle) return row.name;
  const [named] = await db.select({ name: destinationDisplayName }).from(socialAccounts)
    .where(and(eq(socialAccounts.accountId, row.accountId), eq(socialAccounts.id, row.id)));
  return named?.name ?? telegramChatTitle(row);
}
