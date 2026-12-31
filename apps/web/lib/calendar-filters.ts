import type { PostNetwork, PostSummary, SocialAccount } from '@builtiz/contracts';
import { RULES } from '@builtiz/connectors/rules';
import type { PostGroup } from './post-groups';
import { shownName } from './shown-name';

export interface CalendarFilter {
  network: PostNetwork | '';
  account: string;
}

export const ALL_DESTINATIONS: CalendarFilter = { network: '', account: '' };

/** Filter complete cards. Every recipient stays attached to its existing time and delivery state. */
export function visibleCalendarGroups(groups: PostGroup<PostSummary>[], filter: CalendarFilter): PostGroup<PostSummary>[] {
  if (!filter.network && !filter.account) return groups;
  return groups.filter(group => group.rows.some(row =>
    row.state === 'failed' || row.state === 'on_hold' || row.state === 'checking' ||
    ((!filter.network || row.network === filter.network) && (!filter.account || row.socialAccount?.id === filter.account)),
  ));
}

/** Include previous destinations from the posts shown, even when no longer listed as connected. */
export function calendarDestinations(accounts: readonly SocialAccount[], posts: readonly PostSummary[]) {
  const byId = new Map<string, { id: string; network: PostNetwork; name: string }>();
  const networks = new Set<PostNetwork>();
  for (const post of posts) {
    networks.add(post.network);
    const account = post.socialAccount;
    if (account) byId.set(account.id, { id: account.id, network: account.network, name: shownName(account) });
  }
  for (const account of accounts) {
    networks.add(account.network);
    byId.set(account.id, { id: account.id, network: account.network, name: shownName(account) });
  }
  return {
    networks: [...networks].sort((a, b) => RULES[a].name.localeCompare(RULES[b].name)),
    accounts: [...byId.values()].sort((a, b) => RULES[a.network].name.localeCompare(RULES[b.network].name) || a.name.localeCompare(b.name)),
  };
}
