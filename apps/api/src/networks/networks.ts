import type { addressNetworkConnector } from '@builtiz/connectors/testing';
import { connectors, NETWORKS, RULES, type Http, type Network } from '@builtiz/connectors';
import { guardedHttp, resolveTxt } from './guarded-http.js';
import { readBilling } from '../billing/plans.js';
import { readTokenKeys } from './secrets.js';
import type { Networks } from './social-accounts.js';

/** Bluesky's public people search, for the editor's list after @: no sign-in, the same answer for everyone. */
export const BLUESKY_SEARCH_URL = 'https://public.api.bsky.app/xrpc/app.bsky.actor.searchActorsTypeahead';

/**
 * Builds what the API and the worker need to reach the networks, from the environment.
 *
 * TOKEN_KEYS: the keys that encrypt stored sign-ins. Not set: social accounts are turned off.
 * LINKEDIN_POSTING_CLIENT_ID, LINKEDIN_POSTING_CLIENT_SECRET: Builtiz's LinkedIn app for posting (its own app,
 * apart from the one for signing in to Builtiz: LinkedIn ends a person's earlier sign-ins when one app asks for
 * a different set of permissions). Both set: LinkedIn is offered.
 * X_POSTING_CLIENT_ID, X_POSTING_CLIENT_SECRET: Builtiz's X app for posting, apart from "Sign in with X" (X keeps
 * one live grant per person per app). Both set: X is offered.
 * X_POST_CAPS: "on" on the hosted copy, where Builtiz pays X: the link allowance and the daily cap apply. Unset on a
 * self-hosted copy, whose owner pays their own X app: no caps (decided 28 Nov 2026).
 * BILLING, BILLING_ACCOUNTS: plans and their limits (`billing/plans.ts`). Off by default: no plan counts anything.
 * THREADS_APP_ID, THREADS_APP_SECRET: Builtiz's Meta app for Threads. Both set, and Threads built: offered.
 * DISCORD_POSTING_CLIENT_ID, DISCORD_POSTING_CLIENT_SECRET: Builtiz's Discord application, whose page makes a webhook
 * in the channel a person picks. Both set, and DISCORD_OFFERED "on": Discord is offered. With the two values but
 * DISCORD_OFFERED off (the default in code; the hosted copy has it on since its live check passed, 8 Dec 2026), Connect is not offered, while a
 * Discord channel already connected keeps posting and can still be reconnected (`reconnectable`).
 * Mastodon needs no values of ours: Builtiz registers itself on each server. Offered once it is built.
 * TELEGRAM_OFFERED: "on" offers Telegram (each person brings their own bot, so it needs no app values of ours). Off
 * by default in code (decided 8 Dec 2026; the hosted copy has it on since its live check passed): off, Connect is not offered, while a Telegram account
 * already connected keeps posting and can still be reconnected.
 * TIKTOK_CLIENT_KEY, TIKTOK_CLIENT_SECRET: Builtiz's TikTok app (Login Kit and the Content Posting API). With both set,
 * TIKTOK_OFFERED and TIKTOK_ACCOUNTS gate it as below (unset is off: TikTok's app review is pending); a TikTok account
 * already connected keeps posting and can be reconnected (`reconnectable`). TIKTOK_AUDITED "on" once TikTok's audit
 * passes: the account's own choices of who can see a post are offered; until then only "Only you", and only from a
 * private account.
 * INSTAGRAM_APP_ID, INSTAGRAM_APP_SECRET, INSTAGRAM_CONFIG_ID: Builtiz's Meta app for Instagram and its Facebook Login for
 * Business configuration (Unified Login). With all three set, INSTAGRAM_OFFERED and INSTAGRAM_ACCOUNTS gate it as below
 * (unset is off: Meta's App Review is pending, and until it passes only people with a role on the app can connect).
 * THREADS_OFFERED, THREADS_ACCOUNTS (and YOUTUBE_*, TIKTOK_*, INSTAGRAM_*): a gate per account for a network whose own review is still running (decided 14 Dec
 * 2026). `on`: offered to every account.
 * `accounts`: offered only to the accounts listed in THREADS_ACCOUNTS (comma-separated account ids). `off`: not
 * offered. Any other value stops the start with a sentence. Unset is `on` for Threads only, as it was before the gate; for YouTube and every network added later unset is off.
 * Only connecting is gated: an account already connected keeps posting and can be reconnected, listed or not.
 * VIDEO_OFFERED: "on" lets people add videos, on every network that takes them (the video base, 14 Dec 2026). Off by
 * default in code: uploads take images only, and a video already kept stays where it is.
 * BLUESKY_DEV_URL, LINKEDIN_DEV_URL, X_DEV_URL, MASTODON_DEV_URL, THREADS_DEV_URL, DISCORD_DEV_URL, YOUTUBE_DEV_URL, TIKTOK_DEV_URL, INSTAGRAM_DEV_URL: tests and local demos only. A
 * stand-in server to call in place of the network; any also lets calls reach this machine. Refused in production.
 * ADDRESS_NETWORK_DEMO_URL: local demos only. A made-up network that signs in by address takes Mastodon's place,
 * so the connect by address can be tried by hand before Mastodon is built (`pnpm --filter @builtiz/api run
 * address-network-stand-in`). Refused in production.
 */
/** A stand-in's address must be on this machine: a real sign-in is never sent anywhere else by mistake. */
export function onThisMachine(url: string): boolean {
  try {
    const { protocol, hostname } = new URL(url);
    return (protocol === 'http:' || protocol === 'https:') && (hostname === '127.0.0.1' || hostname === 'localhost' || hostname === '[::1]');
  } catch {
    return false;
  }
}

/** Networks that can be offered to listed accounts only while their own review runs (`<NETWORK>_OFFERED=accounts`). */
export const GATED_NETWORKS = ['threads', 'youtube', 'tiktok', 'instagram'] as const satisfies readonly Network[];
type GatedNetwork = (typeof GATED_NETWORKS)[number];
/** What `<NETWORK>_OFFERED` means when unset: Threads was offered to all before the gate, so it stays so; a network added later is off. */
const UNSET_MEANS: Record<GatedNetwork, 'on' | 'off'> = { threads: 'on', youtube: 'off', tiktok: 'off', instagram: 'off' };

const ACCOUNT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * A gated network's switch: offered to all, to the listed accounts, or to none. Throws a sentence for a list that
 * names no account or holds something that is not an account id, so a mistyped value stops the start.
 */
export function readGate(env: Record<string, string | undefined>, network: GatedNetwork): 'on' | 'off' | string[] {
  const name = network.toUpperCase();
  const switched = env[`${name}_OFFERED`]?.trim().toLowerCase() || UNSET_MEANS[network];
  if (switched === 'on' || switched === 'off') return switched;
  // A mistyped switch would quietly take the network away from everyone: it stops the start instead.
  if (switched !== 'accounts') throw new Error(`${name}_OFFERED is on, off or accounts. "${switched}" is none of them.`);
  const ids = (env[`${name}_ACCOUNTS`] ?? '').split(',').map((part) => part.trim().toLowerCase()).filter(Boolean);
  if (ids.length === 0) throw new Error(`${name}_ACCOUNTS is empty. List the account ids it is offered to, separated by commas, or set ${name}_OFFERED to on or off.`);
  for (const id of ids) if (!ACCOUNT_ID.test(id)) throw new Error(`${name}_ACCOUNTS holds account ids, separated by commas. "${id}" is not one.`);
  return ids;
}

const DEV_NAMES = ['BLUESKY_DEV_URL', 'LINKEDIN_DEV_URL', 'X_DEV_URL', 'MASTODON_DEV_URL', 'THREADS_DEV_URL', 'DISCORD_DEV_URL', 'YOUTUBE_DEV_URL', 'TELEGRAM_DEV_URL', 'TIKTOK_DEV_URL', 'INSTAGRAM_DEV_URL', 'ADDRESS_NETWORK_DEMO_URL'] as const;

/**
 * `createNetworks` for the API and the worker. The made-up address network lives with the test stand-ins, so it is
 * loaded only when ADDRESS_NETWORK_DEMO_URL is set: a copy run for real never loads the testing code.
 */
export async function loadNetworks(env: Record<string, string | undefined> = process.env): Promise<Networks> {
  const demo = env.ADDRESS_NETWORK_DEMO_URL?.trim() ? (await import('@builtiz/connectors/testing')).addressNetworkConnector : undefined;
  return createNetworks(env, undefined, demo);
}

/** `addressNetwork`: the made-up address network's connector, needed when ADDRESS_NETWORK_DEMO_URL is set. */
export function createNetworks(env: Record<string, string | undefined> = process.env, http?: Http, addressNetwork?: typeof addressNetworkConnector): Networks {
  const dev = Object.fromEntries(DEV_NAMES.map((name) => [name, env[name]?.trim() || undefined])) as Record<(typeof DEV_NAMES)[number], string | undefined>;
  const anyDev = DEV_NAMES.some((name) => dev[name]);
  if (anyDev && env.NODE_ENV === 'production') throw new Error(`${DEV_NAMES.join(', ')} are for tests and local demos. Remove them in production.`);
  // Bluesky's stand-in takes any address: Bluesky looks a handle up on the open internet, and its test points that
  // lookup at the stand-in. Every other stand-in signs people in, so it must be on this machine.
  for (const name of DEV_NAMES) {
    const value = dev[name];
    if (name !== 'BLUESKY_DEV_URL' && value && !onThisMachine(value)) throw new Error(`${name} must be an address on this machine, such as http://127.0.0.1:4011.`);
  }
  const value = (name: string) => env[name]?.trim() ?? '';
  const linkedin = { clientId: value('LINKEDIN_POSTING_CLIENT_ID'), clientSecret: value('LINKEDIN_POSTING_CLIENT_SECRET') };
  const x = { clientId: value('X_POSTING_CLIENT_ID'), clientSecret: value('X_POSTING_CLIENT_SECRET') };
  const threads = { appId: value('THREADS_APP_ID'), appSecret: value('THREADS_APP_SECRET') };
  const discord = { clientId: value('DISCORD_POSTING_CLIENT_ID'), clientSecret: value('DISCORD_POSTING_CLIENT_SECRET') };
  const youtube = { clientId: value('YOUTUBE_CLIENT_ID'), clientSecret: value('YOUTUBE_CLIENT_SECRET') };
  const tiktok = { clientKey: value('TIKTOK_CLIENT_KEY'), clientSecret: value('TIKTOK_CLIENT_SECRET'), audited: value('TIKTOK_AUDITED') === 'on' };
  const instagram = { appId: value('INSTAGRAM_APP_ID'), appSecret: value('INSTAGRAM_APP_SECRET'), configId: value('INSTAGRAM_CONFIG_ID') };
  const all = connectors({
    ...(dev.BLUESKY_DEV_URL ? { bluesky: { handleLookupUrl: dev.BLUESKY_DEV_URL, plcUrl: `${dev.BLUESKY_DEV_URL}/plc` } } : {}),
    linkedin: { ...linkedin, ...(dev.LINKEDIN_DEV_URL ? { authUrl: dev.LINKEDIN_DEV_URL, apiUrl: dev.LINKEDIN_DEV_URL } : {}) },
    x: { ...x, caps: value('X_POST_CAPS') === 'on', ...(dev.X_DEV_URL ? { authUrl: dev.X_DEV_URL, apiUrl: dev.X_DEV_URL } : {}) },
    mastodon: dev.MASTODON_DEV_URL ? { standInUrl: dev.MASTODON_DEV_URL } : {},
    // The stand-in takes a publish at once unless told otherwise (THREADS_DEV_PUBLISH_AFTER_MS); real Threads gets its 30 s.
    threads: {
      ...threads,
      ...(dev.THREADS_DEV_URL ? { authUrl: dev.THREADS_DEV_URL, apiUrl: dev.THREADS_DEV_URL, publishAfterMs: Number(value('THREADS_DEV_PUBLISH_AFTER_MS') || 0) } : {}),
    },
    // Each person brings their own bot, so Telegram needs no app values of Builtiz's.
    telegram: dev.TELEGRAM_DEV_URL ? { apiUrl: dev.TELEGRAM_DEV_URL } : {},
    discord: { ...discord, ...(dev.DISCORD_DEV_URL ? { authUrl: dev.DISCORD_DEV_URL, apiUrl: dev.DISCORD_DEV_URL } : {}) },
    youtube: { ...youtube, ...(dev.YOUTUBE_DEV_URL ? { authUrl: dev.YOUTUBE_DEV_URL, tokenUrl: dev.YOUTUBE_DEV_URL, apiUrl: dev.YOUTUBE_DEV_URL } : {}) },
    tiktok: { ...tiktok, ...(dev.TIKTOK_DEV_URL ? { authUrl: dev.TIKTOK_DEV_URL, apiUrl: dev.TIKTOK_DEV_URL } : {}) },
    instagram: { ...instagram, ...(dev.INSTAGRAM_DEV_URL ? { authUrl: dev.INSTAGRAM_DEV_URL, apiUrl: dev.INSTAGRAM_DEV_URL, uploadUrl: dev.INSTAGRAM_DEV_URL } : {}) },
  });
  if (dev.ADDRESS_NETWORK_DEMO_URL) {
    if (!addressNetwork) throw new Error('ADDRESS_NETWORK_DEMO_URL is set, but the address network was not loaded. Start with loadNetworks().');
    all.mastodon = addressNetwork({ url: dev.ADDRESS_NETWORK_DEMO_URL, network: 'mastodon', rules: RULES.mastodon, perDay: 3 });
  }
  // The app values each network needs before it can be offered. A network not listed needs none.
  const configured: Record<Network, boolean> = {
    bluesky: true,
    linkedin: Boolean(linkedin.clientId && linkedin.clientSecret),
    x: Boolean(x.clientId && x.clientSecret),
    mastodon: true,
    threads: Boolean(threads.appId && threads.appSecret),
    telegram: value('TELEGRAM_OFFERED') === 'on',
    discord: Boolean(discord.clientId && discord.clientSecret) && value('DISCORD_OFFERED') === 'on',
    // Gated (YOUTUBE_OFFERED, off when unset): off until the founder's Google steps and live check, then his own accounts.
    youtube: Boolean(youtube.clientId && youtube.clientSecret),
    // Its gate (TIKTOK_OFFERED, TIKTOK_ACCOUNTS) decides who may connect it.
    tiktok: Boolean(tiktok.clientKey && tiktok.clientSecret),
    // Its gate (INSTAGRAM_OFFERED, INSTAGRAM_ACCOUNTS) decides who may connect it.
    instagram: Boolean(instagram.appId && instagram.appSecret && instagram.configId),
  };
  // A gated network with its app values: offered to all, to the listed accounts only, or to none.
  const gates = Object.fromEntries(GATED_NETWORKS.map((network) => [network, readGate(env, network)])) as Record<GatedNetwork, 'on' | 'off' | string[]>;
  const gateOf = (network: Network) => ((GATED_NETWORKS as readonly Network[]).includes(network) ? gates[network as GatedNetwork] : 'on');
  // A network whose connector is not built yet is never offered, whatever the environment holds.
  const usable = (network: Network) => configured[network] && !all[network].notBuilt;
  const offered = NETWORKS.filter((network) => usable(network) && gateOf(network) === 'on');
  const offeredOnlyTo: Partial<Record<Network, string[]>> = {};
  for (const network of NETWORKS) {
    const gate = gateOf(network);
    if (usable(network) && Array.isArray(gate)) offeredOnlyTo[network] = gate;
  }
  // Not offered to everyone, but with its app values: an account already here can still be reconnected (Discord before
  // its live check; a gated network, by any account, listed or not).
  const reconnectable = NETWORKS.filter(
    (network) =>
      !offered.includes(network) &&
      !all[network].notBuilt &&
      (network === 'discord' ? Boolean(discord.clientId && discord.clientSecret) : (GATED_NETWORKS as readonly Network[]).includes(network) && configured[network]),
  );
  return {
    billing: readBilling(env),
    keys: readTokenKeys(env.TOKEN_KEYS),
    offered,
    offeredOnlyTo,
    reconnectable,
    // Until TikTok approves Builtiz (TIKTOK_AUDITED), it posts only from a private account and only for the person.
    privateOnly: configured.tiktok && !tiktok.audited && !all.tiktok.notBuilt ? ['tiktok'] : [],
    connectors: all,
    base: { http: http ?? guardedHttp({ allowLocal: anyDev }), resolveTxt, now: () => new Date() },
    localServers: anyDev,
    video: value('VIDEO_OFFERED') === 'on',
    blueskySearchUrl: dev.BLUESKY_DEV_URL ? `${dev.BLUESKY_DEV_URL}/xrpc/app.bsky.actor.searchActorsTypeahead` : BLUESKY_SEARCH_URL,
  };
}
