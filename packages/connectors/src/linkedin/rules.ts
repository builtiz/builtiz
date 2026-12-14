import type { NetworkRules } from '../rules-shape.js';

// Read 23 Nov 2026 from LinkedIn's Posts API, its authorization and token pages and its API terms. LinkedIn
// documents no length for a post's text; 3,000 is the limit people meet in LinkedIn's own composer. Counted
// by code points, which is never fewer than what a person sees, so a post the composer accepts is not refused
// for its length. LinkedIn builds no preview for a link sent through its API, so Builtiz builds it. A
// self-serve app cannot read a person's posts, so a lost reply cannot be checked, and it gets no way to renew
// a sign-in: the person signs in again every 60 days.
export const LINKEDIN_RULES: NetworkRules = {
  name: 'LinkedIn',
  text: { max: 3000, count: 'code-points' },
  linkPreview: 'builtiz',
  // Read 14 Dec 2026 from LinkedIn's Images, MultiImage and Posts pages (docs/research/2026-12-14-media-and-networks/
  // slice-2-images-gaps.md): one image or 2 to 20, JPG, GIF or PNG, under 36,152,320 pixels, a description up to
  // 4,086 characters. The API names no file size; 5 MB is LinkedIn's own limit for its share box, used here to be
  // safe. A GIF goes alone: nothing says one may sit beside photos. An upload is never used again: each try uploads.
  // The description is capped at a draft's 4,000, inside LinkedIn's 4,086, so the composer never counts past what a
  // draft keeps.
  images: { max: 20, maxBytes: 5_000_000, descriptionMax: 4000, gif: 'alone' },
  // LinkedIn processes each image before a post may name it: waited for, a minute at most (`waitUntilReady`).
  publishWaitSeconds: 60,
  check: 'none',
  signIn: 'network-page',
  renewal: 'person',
  signInDays: 60,
  // "in/me" opens the profile of whoever is signed in to LinkedIn, so Builtiz needs no profile address.
  ownPosts: 'https://www.linkedin.com/in/me/recent-activity/all/',
  // Where LinkedIn folds a long post behind "…see more" in the feed: about 210 characters (it may fold sooner, at 3 lines).
  preview: { fold: 210 },
  // LinkedIn's own page of the apps a person allowed, where Builtiz can be removed on LinkedIn too.
  removeAccessAt: 'https://www.linkedin.com/mypreferences/d/permitted-services',
  // LinkedIn words its one posting permission broadly for every app: said before the person sees that page.
  beforeLeaving: "LinkedIn's page lists creating, changing and deleting posts, which is how LinkedIn words this permission for every app.",
  color: '#0A66C2',
  readOn: '2026-11-23',
};
