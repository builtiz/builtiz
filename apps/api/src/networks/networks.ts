import { connectors, type Http, type Network } from '@builtiz/connectors';
import { guardedHttp, resolveTxt } from './guarded-http.js';
import { readTokenKeys } from './secrets.js';
import type { Networks } from './social-accounts.js';

/**
 * Builds what the API and the worker need to reach the networks, from the environment.
 *
 * TOKEN_KEYS: the keys that encrypt stored sign-ins. Not set: social accounts are turned off.
 * LINKEDIN_POSTING_CLIENT_ID, LINKEDIN_POSTING_CLIENT_SECRET: Builtiz's LinkedIn app for posting (its own app,
 * apart from the one for signing in to Builtiz: LinkedIn ends a person's earlier sign-ins when one app asks for
 * a different set of permissions). Both set: LinkedIn is offered.
 * BLUESKY_DEV_URL, LINKEDIN_DEV_URL: tests and local demos only. A stand-in server to call in place of the
 * network; either also lets calls reach this machine. Refused in production.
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

export function createNetworks(env: Record<string, string | undefined> = process.env, http?: Http): Networks {
  const blueskyDev = env.BLUESKY_DEV_URL;
  const linkedinDev = env.LINKEDIN_DEV_URL;
  if ((blueskyDev || linkedinDev) && env.NODE_ENV === 'production') throw new Error('BLUESKY_DEV_URL and LINKEDIN_DEV_URL are for tests and local demos. Remove them in production.');
  if (linkedinDev && !onThisMachine(linkedinDev)) throw new Error('LINKEDIN_DEV_URL must be an address on this machine, such as http://127.0.0.1:4011.');
  const clientId = env.LINKEDIN_POSTING_CLIENT_ID?.trim();
  const clientSecret = env.LINKEDIN_POSTING_CLIENT_SECRET?.trim();
  const offered: Network[] = ['bluesky'];
  if (clientId && clientSecret) offered.push('linkedin');
  return {
    keys: readTokenKeys(env.TOKEN_KEYS),
    offered,
    connectors: connectors({
      ...(blueskyDev ? { bluesky: { handleLookupUrl: blueskyDev, plcUrl: `${blueskyDev}/plc` } } : {}),
      linkedin: { clientId: clientId ?? '', clientSecret: clientSecret ?? '', ...(linkedinDev ? { authUrl: linkedinDev, apiUrl: linkedinDev } : {}) },
    }),
    base: { http: http ?? guardedHttp({ allowLocal: Boolean(blueskyDev || linkedinDev) }), resolveTxt, now: () => new Date() },
  };
}
