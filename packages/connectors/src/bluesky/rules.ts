import type { NetworkRules } from '../rules-shape.js';

// Read 22 Nov 2026 from Bluesky's post schema: 300 characters as people see them, and 3,000 bytes.
export const BLUESKY_RULES: NetworkRules = {
  name: 'Bluesky',
  text: { max: 300, maxBytes: 3000, count: 'seen' },
  linkPreview: 'builtiz',
  check: 'exact',
  signIn: 'app-password',
  renewal: 'builtiz',
  // Bluesky's butterfly blue, from its brand page.
  color: '#1185FE',
  readOn: '2026-11-22',
};
