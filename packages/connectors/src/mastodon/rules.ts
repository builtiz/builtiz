import type { NetworkRules } from '../rules-shape.js';

/**
 * Mastodon's rules. A stub from the shared base (25 Nov 2026); the pull request that connects Mastodon writes the
 * rest in this file only (a link counts 23, a mention only its `@name`).
 *
 * Each server sets its own limit (500 on most), read at connect into the account's own limit
 * (`social_accounts.text_max`). A person connects by typing their address (`@name@server`), which says whose
 * sign-in page it is.
 */
export const MASTODON_RULES: NetworkRules = {
  name: 'Mastodon',
  text: { max: 500, count: 'seen' },
  linkPreview: 'network',
  check: 'words',
  signIn: 'network-page-by-address',
  renewal: 'builtiz',
  // Mastodon's purple, from its brand page.
  color: '#6364FF',
  readOn: '2026-11-25',
};
