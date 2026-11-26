import type { Connector } from '../contract.js';
import { notBuiltConnector } from '../not-built.js';
import { MASTODON_RULES } from './rules.js';

/**
 * Mastodon's connector. A stub from the shared base: the pull request that connects Mastodon writes it here. A
 * person connects by their address: `findServer` finds their server, `registerApp` registers Builtiz there once
 * (the engine keeps it in `server_apps`), then the server's own sign-in page. Mastodon needs no app values of ours.
 */
export interface MastodonConfig {
  /** Tests and local demos: every server's address is replaced by a stand-in on this machine. */
  standInUrl?: string | undefined;
}

export const MASTODON_DEFAULTS: MastodonConfig = {};

export function mastodonConnector(_config: MastodonConfig): Connector {
  return notBuiltConnector('mastodon', MASTODON_RULES);
}
