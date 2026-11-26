import type { NetworkRules } from '../rules-shape.js';

/**
 * X's rules. A stub from the shared base (25 Nov 2026): the decided parts are here, and the pull request that
 * connects X writes the rest in this file only (its weighted count: most scripts 1, emoji and Chinese, Japanese,
 * Korean 2, any link 23, hand-written from X's published ranges, with tests).
 *
 * Decided 25 Nov 2026: one X account per post (X bars the same words on several accounts); hosted X posts are
 * counted against an allowance and a daily cap before Schedule; a lost reply is settled by reading the account's
 * newest posts and matching the words (X takes no key of ours).
 */
export const X_RULES: NetworkRules = {
  name: 'X',
  // Until X's own count is written: code points, never fewer than X's weighted count for plain text.
  text: { max: 280, count: 'code-points' },
  linkPreview: 'network',
  check: 'words',
  signIn: 'network-page',
  renewal: 'builtiz',
  onePerPost: true,
  checksBeforeSchedule: true,
  // X's mark is black; drawn in ink so it shows in a dark look too.
  color: null,
  readOn: '2026-11-25',
};
