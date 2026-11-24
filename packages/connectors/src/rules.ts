/**
 * What each network accepts, as data. The composer and the poster both read
 * this file, so the count a person sees is the count that is enforced. Nothing
 * here touches a server: it runs in a browser too.
 *
 * A network offers no way to read its rules, so they are written here from its
 * own documentation, with the date they were read and a test per rule.
 */

/** The networks a social account can be on. `test` is Builtiz's own test network, used while no social account is connected. */
export const NETWORKS = ['bluesky', 'linkedin'] as const;
export type Network = (typeof NETWORKS)[number];
export type PostNetwork = Network | 'test';

export interface NetworkRules {
  /** The name people see. */
  name: string;
  text: {
    /** The most characters, counted the network's way. */
    max: number;
    /** The most bytes, where the network also limits those. */
    maxBytes?: number;
    /** `seen`: characters as a person sees them (an emoji is 1). `code-points`: as the database counts them. */
    count: 'seen' | 'code-points';
  };
  /** Who makes the preview under a link: the network itself, Builtiz, or nobody. */
  linkPreview: 'network' | 'builtiz' | 'none';
  /** Whether a lost reply can be settled: `exact` reads the post back by a key Builtiz chose; `none` cannot check. */
  check: 'exact' | 'none';
  /**
   * How the person signs in to connect. `app-password`: they type a handle and an app password into Builtiz.
   * `network-page`: Builtiz sends them to the network's own sign-in page, and the network sends them back.
   */
  signIn: 'app-password' | 'network-page' | 'none';
  /**
   * Who keeps the sign-in alive. `builtiz`: Builtiz renews it quietly, so it never ends only because time passed.
   * `person`: the network gives no way to renew it, so it ends on a known date and the person signs in again.
   */
  renewal: 'builtiz' | 'person';
  /** Where the signed-in person sees their own recent posts, for a network Builtiz cannot ask (`check: 'none'`). */
  ownPosts?: string;
  /** When the rules were read from the network's own documentation. */
  readOn: string;
}

export const RULES: Record<PostNetwork, NetworkRules> = {
  // Read 22 Nov 2026 from Bluesky's post schema: 300 characters as people see them, and 3,000 bytes.
  bluesky: {
    name: 'Bluesky',
    text: { max: 300, maxBytes: 3000, count: 'seen' },
    linkPreview: 'builtiz',
    check: 'exact',
    signIn: 'app-password',
    renewal: 'builtiz',
    readOn: '2026-11-22',
  },
  // Read 23 Nov 2026 from LinkedIn's Posts API, its authorization and token pages and its API terms. LinkedIn
  // documents no length for a post's text; 3,000 is the limit people meet in LinkedIn's own composer. Counted
  // by code points, which is never fewer than what a person sees, so a post the composer accepts is not refused
  // for its length. LinkedIn builds no preview for a link sent through its API, so Builtiz builds it. A
  // self-serve app cannot read a person's posts, so a lost reply cannot be checked, and it gets no way to renew
  // a sign-in: the person signs in again every 60 days.
  linkedin: {
    name: 'LinkedIn',
    text: { max: 3000, count: 'code-points' },
    linkPreview: 'builtiz',
    check: 'none',
    signIn: 'network-page',
    renewal: 'person',
    // "in/me" opens the profile of whoever is signed in to LinkedIn, so Builtiz needs no profile address.
    ownPosts: 'https://www.linkedin.com/in/me/recent-activity/all/',
    readOn: '2026-11-23',
  },
  // The test network keeps the limit every post had before a social account could be connected.
  test: {
    name: 'Test network',
    text: { max: 280, count: 'code-points' },
    linkPreview: 'none',
    check: 'exact',
    signIn: 'none',
    renewal: 'builtiz',
    readOn: '2026-11-22',
  },
};

export function isNetwork(value: unknown): value is Network {
  return typeof value === 'string' && (NETWORKS as readonly string[]).includes(value);
}

let segmenter: Intl.Segmenter | undefined;

/** How many characters a text has, counted the way the network counts them. */
export function countText(network: PostNetwork, text: string): number {
  if (RULES[network].text.count === 'code-points') return Array.from(text).length;
  segmenter ??= new Intl.Segmenter(undefined, { granularity: 'grapheme' });
  let total = 0;
  for (const _ of segmenter.segment(text)) total += 1;
  return total;
}

const encoder = new TextEncoder();

/**
 * How far a text is over the network's limit, in characters; 0 when it fits. A text within the character
 * limit but over the byte limit (long runs of joined emoji) answers at least 1.
 */
export function overLimit(network: PostNetwork, text: string): number {
  const { max, maxBytes } = RULES[network].text;
  const over = countText(network, text) - max;
  if (over > 0) return over;
  if (maxBytes !== undefined && encoder.encode(text).length > maxBytes) return 1;
  return 0;
}
