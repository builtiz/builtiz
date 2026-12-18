import type { Http, HttpAnswer } from '../contract.js';

// Stored Mastodon accounts use an HTTPS origin with a DNS name and no port, path or credentials.
const SERVER = /^https:\/\/((?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?)$/;

export type MastodonEngagement =
  | { kind: 'available'; favourites: number | null; replies: number | null; boosts: number | null; acceptedQuotes: number | null }
  | { kind: 'missing' | 'unavailable' };

function isId(value: string): boolean {
  // The same ID alphabet and length as the Mastodon connector uses at sign-in and publishing.
  return value.length >= 1 && value.length <= 64 && !/[^A-Za-z0-9_-]/.test(value);
}

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function count(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function isSameServerLink(value: unknown, serverUrl: string): boolean {
  if (typeof value !== 'string' || !value.startsWith(`${serverUrl}/`)) return false;
  return URL.parse(value)?.origin === serverUrl;
}

/** Read one published status from its own Mastodon server using the guarded HTTP transport. */
export async function readMastodonEngagement(http: Http, serverUrl: string, statusId: string, networkAccountId: string, handle?: string | null): Promise<MastodonEngagement> {
  const server = SERVER.exec(serverUrl);
  const host = server?.[1];
  const [localId] = networkAccountId.split('@', 1);
  if (!host || server?.[0] !== serverUrl || host.length > 253 || host.endsWith('.localhost') ||
      !localId || !isId(localId) || networkAccountId !== `${localId}@${host}` || !isId(statusId)) {
    return { kind: 'missing' };
  }

  let answer: HttpAnswer;
  try {
    answer = await http.request({
      method: 'GET', url: `${serverUrl}/api/v1/statuses/${statusId}`,
      timeoutMs: 5_000, maxBytes: 1_000_000, headers: { accept: 'application/json' },
    });
  } catch {
    return { kind: 'unavailable' };
  }
  if (answer.status === 408 || answer.status === 429 || answer.status >= 500) return { kind: 'unavailable' };
  if (answer.status !== 200) return { kind: 'missing' };

  let status: unknown;
  try {
    status = JSON.parse(answer.body.toString('utf8'));
  } catch {
    return { kind: 'unavailable' };
  }
  // A server can verify a separate address domain at sign-in. It may appear in the returned links,
  // but never changes where the request goes.
  const domain = handle?.split('@')[1]?.toLowerCase();
  const alias = domain && host.endsWith(`.${domain}`) && SERVER.test(`https://${domain}`) ? `https://${domain}` : undefined;
  const local = (value: unknown) => isSameServerLink(value, serverUrl) || (alias && isSameServerLink(value, alias));
  if (!object(status) || status.id !== statusId || status.visibility !== 'public' || status.reblog !== null ||
      !object(status.account) || status.account.id !== localId || typeof status.account.acct !== 'string' ||
      !status.account.acct || status.account.acct.includes('@') || !local(status.uri) ||
      (status.url != null && !local(status.url))) {
    return { kind: 'missing' };
  }

  const favourites = count(status.favourites_count);
  const replies = count(status.replies_count);
  const boosts = count(status.reblogs_count);
  const acceptedQuotes = count(status.quotes_count);
  if (favourites === null && replies === null && boosts === null && acceptedQuotes === null) return { kind: 'missing' };
  return { kind: 'available', favourites, replies, boosts, acceptedQuotes };
}
