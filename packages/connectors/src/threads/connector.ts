import type { Connector } from '../contract.js';
import { notBuiltConnector } from '../not-built.js';
import { THREADS_RULES } from './rules.js';

/**
 * Threads' connector. A stub from the shared base: the pull request that connects Threads writes it here, on
 * Builtiz's Meta app (in tester mode until Meta's review passes). `prepare` builds the container and answers its
 * id as the post's key; the engine waits `publishWaitSeconds` at most before the create.
 */
export interface ThreadsConfig {
  /** Builtiz's Meta app for Threads (`THREADS_APP_ID`, `THREADS_APP_SECRET`). Empty: Threads is not offered. */
  appId: string;
  appSecret: string;
  /** Threads' sign-in page and its API. Tests and local demos: a stand-in on this machine. */
  authUrl: string;
  apiUrl: string;
}

export const THREADS_DEFAULTS: Omit<ThreadsConfig, 'appId' | 'appSecret'> = { authUrl: 'https://threads.net', apiUrl: 'https://graph.threads.net' };

export function threadsConnector(_config: ThreadsConfig): Connector {
  return notBuiltConnector('threads', THREADS_RULES);
}
