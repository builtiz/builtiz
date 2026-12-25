import { MASTODON_LOOKUP_MAX, mastodonHost, type MastodonLimit } from '@builtiz/contracts';
import { POST_CHECK_MAX } from './site-tools';

const HISTORY_KEY = 'builtizMastodonTool';
const READ_ON_MAX = 100;
const LIMIT_MAX = 1_000_000;

export type MastodonShown = {
  limit: MastodonLimit;
  readOn?: string;
  own: boolean;
};

export type MastodonToolHistory = {
  server: string;
  post: string;
  blueskyPost: string | null;
  comparing: boolean;
  shown: MastodonShown | null;
  lastRead: MastodonLimit | null;
};

function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function text(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.length <= max;
}

function limitOf(value: unknown): MastodonLimit | null {
  if (!object(value) || !text(value.server, MASTODON_LOOKUP_MAX) ||
      mastodonHost(value.server) !== value.server ||
      !Number.isSafeInteger(value.maxCharacters) || Number(value.maxCharacters) < 1 ||
      Number(value.maxCharacters) > LIMIT_MAX || typeof value.stated !== 'boolean') return null;
  return {
    server: value.server,
    maxCharacters: Number(value.maxCharacters),
    stated: value.stated,
  };
}

function shownOf(value: unknown): MastodonShown | null | undefined {
  if (value === null) return null;
  if (!object(value) || typeof value.own !== 'boolean' ||
      (value.readOn !== undefined && !text(value.readOn, READ_ON_MAX))) return undefined;
  const limit = limitOf(value.limit);
  if (!limit) return undefined;
  return { limit, own: value.own, ...(value.readOn === undefined ? {} : { readOn: value.readOn }) };
}

/** Restore only validated local text and results attached to this navigation entry. */
export function mastodonToolFromHistory(state: unknown): MastodonToolHistory | null {
  if (!object(state)) return null;
  const value = state[HISTORY_KEY];
  if (!object(value) || !text(value.server, MASTODON_LOOKUP_MAX) ||
      !text(value.post, POST_CHECK_MAX) ||
      !(value.blueskyPost === null || text(value.blueskyPost, POST_CHECK_MAX)) ||
      typeof value.comparing !== 'boolean') return null;
  const shown = shownOf(value.shown);
  const lastRead = value.lastRead === null ? null : limitOf(value.lastRead);
  if (shown === undefined || (value.lastRead !== null && !lastRead)) return null;
  return {
    server: value.server,
    post: value.post,
    blueskyPost: value.blueskyPost,
    comparing: value.comparing,
    shown,
    lastRead,
  };
}

/** Preserve Next.js's private fields while keeping post text out of URLs, requests and Web Storage. */
export function mastodonToolHistoryState(state: unknown, value: MastodonToolHistory): Record<string, unknown> {
  return {
    ...(object(state) ? state : {}),
    [HISTORY_KEY]: value,
  };
}
