import type { NetworkRules } from '../rules-shape.js';

// Read 22 Nov 2026 from Bluesky's post schema: 300 characters as people see them, and 3,000 bytes.
export const BLUESKY_RULES: NetworkRules = {
  name: 'Bluesky',
  text: { max: 300, maxBytes: 3000, count: 'seen' },
  // Read 13 Dec 2026 from Bluesky's image schema (app.bsky.embed.images): 4 images, 2,000,000 bytes each. The schema
  // states no length for the description; 2,000 is what Bluesky's own app takes. A GIF there is a still picture
  // (Bluesky's app turns one into a video), so none is sent. An upload no post uses is deleted "within a time
  // window (eg, minutes)" (com.atproto.repo.uploadBlob), so none is kept for a retry: every try uploads again.
  images: { max: 4, maxBytes: 2_000_000, descriptionMax: 2000, gif: 'no' },
  linkPreview: 'builtiz',
  check: 'exact',
  signIn: 'app-password',
  renewal: 'builtiz',
  // Bluesky's butterfly blue, from its brand page.
  color: '#1185FE',
  readOn: '2026-11-22',
};
