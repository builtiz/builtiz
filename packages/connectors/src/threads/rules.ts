import type { NetworkRules } from '../rules-shape.js';

/**
 * Threads' rules. A stub from the shared base (25 Nov 2026); the pull request that connects Threads writes the rest
 * in this file only (how an emoji counts is to be confirmed in its live test).
 *
 * Threads builds a container for a post and asks for about 30 seconds before it is published, so the engine
 * allows that much more before the create. A lost reply is settled exactly by the container's own status.
 */
export const THREADS_RULES: NetworkRules = {
  name: 'Threads',
  text: { max: 500, count: 'code-points' },
  linkPreview: 'network',
  check: 'exact',
  signIn: 'network-page',
  renewal: 'builtiz',
  publishWaitSeconds: 60,
  // Threads' mark is black; drawn in ink so it shows in a dark look too.
  color: null,
  readOn: '2026-11-25',
};
