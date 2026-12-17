import type { ProfileCheck, SocialAccount } from '@builtiz/contracts';
import { usableLink } from './account-picture';

const DOMAIN = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const domain = (name: string) => name.length <= 253 && DOMAIN.test(name);

/** A link to this account, never the profile of whoever happens to be signed in on the other site. */
export function socialProfileHref(account: Pick<SocialAccount, 'network' | 'networkAccountId' | 'state' | 'channelUrl'>): string | null {
  if (account.state !== 'connected') return null;
  const { network, networkAccountId: id = '' } = account;
  switch (network) {
    case 'bluesky':
      // A handle can move to another account. The DID stays with the original one.
      return /^did:plc:[a-z2-7]{24}$/.test(id) || (id.startsWith('did:web:') && domain(id.slice(8)))
        ? `https://bsky.app/profile/${id}` : null;
    case 'youtube':
      return /^UC[\w-]{22}$/.test(id) ? `https://www.youtube.com/channel/${id}` : null;
    case 'discord': {
      const url = account.channelUrl;
      return url && /^https:\/\/discord\.com\/channels\/\d{15,21}\/(\d{15,21})$/.exec(url)?.[1] === id ? url : null;
    }
    case 'linkedin':
    case 'mastodon':
    case 'telegram':
    case 'x':
    case 'threads':
    case 'instagram':
    case 'tiktok':
      return null;
  }
}

type ProfileAccount = Pick<SocialAccount, 'id' | 'network' | 'handle' | 'networkAccountId' | 'state'>;

function handleHref(account: ProfileAccount): string | null {
  const { network, handle, networkAccountId: id } = account;
  if (account.state !== 'connected' || !id) return null;
  switch (network) {
    case 'mastodon': {
      // A server at social.example.org may issue handles at example.org.
      const [, user, address] = /^([a-z0-9_]+(?:[.-]+[a-z0-9_]+)*)@([^@]+)$/i.exec(handle) ?? [];
      const host = /^[A-Za-z0-9_-]{1,64}@([^@]+)$/.exec(id)?.[1];
      if (!host || !address || !domain(host) || !domain(address) || (host !== address && !host.endsWith('.' + address))) return null;
      return usableLink(`https://${host}/@${user}`);
    }
    case 'telegram':
      return /^[a-z][a-z0-9_]{3,31}$/i.test(handle) ? `https://t.me/${handle}` : null;
    case 'threads':
    case 'instagram':
    case 'tiktok':
      if (!/^[\w.]{1,40}$/.test(handle) || !/\w/.test(handle) || (network !== 'tiktok' && handle.length > 30)) return null;
      if (network === 'instagram') return `https://www.instagram.com/${handle}/`;
      return `https://www.${network}.com/@${handle}`;
    default:
      return null;
  }
}

export function canCheckProfile(account: ProfileAccount): boolean {
  return handleHref(account) !== null;
}

/** A handle may have been reassigned. Only open it after the provider confirms the selected connection. */
export function checkedProfileHref(account: ProfileAccount, profile: ProfileCheck['profile']): string | null {
  if (!profile || profile.id !== account.id || profile.network !== account.network ||
    profile.networkAccountId !== account.networkAccountId || profile.handle !== account.handle) return null;
  return handleHref(account);
}

/** A recent post for this account, separate from a profile link. Never guess an address from a name. */
export function recentPostHref(account: Pick<SocialAccount, 'network' | 'handle' | 'networkAccountId' | 'state' | 'recentPostUrl'>): string | null {
  if (account.state !== 'connected' || !account.recentPostUrl || !account.networkAccountId) return null;
  if (account.network === 'linkedin') {
    return /^[A-Za-z0-9_-]{1,100}$/.test(account.networkAccountId) && /^https:\/\/www\.linkedin\.com\/feed\/update\/urn:li:(share|ugcPost):[1-9]\d{0,19}\/$/.test(account.recentPostUrl)
      ? account.recentPostUrl : null;
  }
  if (account.network === 'x') {
    return /^[1-9]\d{0,19}$/.test(account.networkAccountId) && /^https:\/\/x\.com\/i\/web\/status\/[1-9]\d{0,19}$/.test(account.recentPostUrl)
      ? account.recentPostUrl : null;
  }
  if (account.network !== 'telegram' || account.handle) return null;
  const chat = /^https:\/\/t\.me\/c\/(\d{10,17})\/[1-9]\d{0,9}$/.exec(account.recentPostUrl)?.[1];
  return chat && account.networkAccountId === `-100${chat}` ? account.recentPostUrl : null;
}
