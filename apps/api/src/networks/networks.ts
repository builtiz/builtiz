import { connectors, type Http } from '@builtiz/connectors';
import { guardedHttp, resolveTxt } from './guarded-http.js';
import { readTokenKeys } from './secrets.js';
import type { Networks } from './social-accounts.js';

/**
 * Builds what the API and the worker need to reach the networks, from the environment.
 *
 * TOKEN_KEYS: the keys that encrypt stored sign-ins. Not set: social accounts are turned off.
 * BLUESKY_DEV_URL: tests and local demos only. A stand-in Bluesky server to call in place of Bluesky;
 * it also lets calls reach this machine. Refused in production.
 */
export function createNetworks(env: Record<string, string | undefined> = process.env, http?: Http): Networks {
  const devUrl = env.BLUESKY_DEV_URL;
  if (devUrl && env.NODE_ENV === 'production') throw new Error('BLUESKY_DEV_URL is for tests and local demos. Remove it in production.');
  return {
    keys: readTokenKeys(env.TOKEN_KEYS),
    connectors: connectors(devUrl ? { bluesky: { handleLookupUrl: devUrl, plcUrl: `${devUrl}/plc` } } : {}),
    base: { http: http ?? guardedHttp({ allowLocal: Boolean(devUrl) }), resolveTxt, now: () => new Date() },
  };
}
