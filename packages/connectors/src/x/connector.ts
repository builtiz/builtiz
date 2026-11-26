import type { Connector } from '../contract.js';
import { notBuiltConnector } from '../not-built.js';
import { X_RULES } from './rules.js';

/**
 * X's connector. A stub from the shared base: the pull request that connects X writes it here, on Builtiz's own
 * X app for posting (OAuth 2.0 with PKCE), apart from the app for signing in to Builtiz, since X keeps one live
 * grant per person per app.
 */
export interface XConfig {
  /** Builtiz's X app for posting (`X_POSTING_CLIENT_ID`, `X_POSTING_CLIENT_SECRET`). Empty: X is not offered. */
  clientId: string;
  clientSecret: string;
  /** X's sign-in page and its API. Tests and local demos: a stand-in on this machine. */
  authUrl: string;
  apiUrl: string;
}

export const X_DEFAULTS: Omit<XConfig, 'clientId' | 'clientSecret'> = { authUrl: 'https://x.com', apiUrl: 'https://api.x.com' };

export function xConnector(_config: XConfig): Connector {
  return notBuiltConnector('x', X_RULES);
}
