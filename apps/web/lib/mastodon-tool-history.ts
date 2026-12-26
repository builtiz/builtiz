import { MASTODON_LOOKUP_MAX, mastodonHost, type MastodonLimit } from '@builtiz/contracts';
import { POST_CHECK_MAX, type LookupState } from './site-tools';

const ENTRY_STATE_KEY = 'builtizMastodonToolEntry';
const ENTRY_PREFIX = 'mastodon:';
const ENTRY_LIMIT = 16;
const READ_ON_MAX = 100;
const LIMIT_MAX = 1_000_000;

export type MastodonShown = {
  limit: MastodonLimit;
  readOn?: string;
  own: boolean;
};

export type MastodonLookupHistory =
  | { kind: 'pending'; sharedServer: string | null }
  | Extract<LookupState, { kind: 'failed' | 'empty' | 'refused' }>;

export type MastodonToolHistory = {
  server: string;
  post: string;
  blueskyPost: string | null;
  comparing: boolean;
  shown: MastodonShown | null;
  lastRead: MastodonLimit | null;
  lookup?: MastodonLookupHistory;
};

export type MastodonToolEntryTarget = {
  state: unknown;
  navigationKey?: unknown;
  currentKey?: string | null;
  url: string;
  createKey: () => string;
  replaceState: (state: Record<string, unknown>) => void;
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

function lookupOf(value: unknown): MastodonLookupHistory | undefined {
  if (!object(value)) return undefined;
  if (value.kind === 'pending' && (value.sharedServer === null ||
      (text(value.sharedServer, MASTODON_LOOKUP_MAX) && mastodonHost(value.sharedServer) === value.sharedServer))) {
    return { kind: 'pending', sharedServer: value.sharedServer };
  }
  if (value.kind === 'empty' || value.kind === 'failed') return { kind: value.kind };
  if (value.kind === 'refused' && text(value.sentence, 2000)) return { kind: 'refused', sentence: value.sentence };
  return undefined;
}

function validSnapshot(value: unknown): MastodonToolHistory | null {
  if (!object(value) || !text(value.server, MASTODON_LOOKUP_MAX) ||
      !text(value.post, POST_CHECK_MAX) ||
      !(value.blueskyPost === null || text(value.blueskyPost, POST_CHECK_MAX)) ||
      typeof value.comparing !== 'boolean') return null;
  const shown = shownOf(value.shown);
  const lastRead = value.lastRead === null ? null : limitOf(value.lastRead);
  const lookup = lookupOf(value.lookup);
  if (shown === undefined || (value.lastRead !== null && !lastRead) || (value.lookup !== undefined && !lookup)) return null;
  return {
    server: value.server,
    post: value.post,
    blueskyPost: value.blueskyPost,
    comparing: value.comparing,
    shown,
    lastRead,
    ...(lookup ? { lookup } : {}),
  };
}

const snapshots = new Map<string, MastodonToolHistory>();
const fallbackUrls = new Map<string, string>();

function touch(key: string, value: MastodonToolHistory) {
  snapshots.delete(key);
  snapshots.set(key, value);
  while (snapshots.size > ENTRY_LIMIT) snapshots.delete(snapshots.keys().next().value!);
}

function touchFallbackUrl(key: string, url: string) {
  fallbackUrls.delete(key);
  fallbackUrls.set(key, url);
  while (fallbackUrls.size > ENTRY_LIMIT) fallbackUrls.delete(fallbackUrls.keys().next().value!);
}

function fallbackKey(value: unknown): string | null {
  if (!object(value)) return null;
  const key = value[ENTRY_STATE_KEY];
  return typeof key === 'string' && key.startsWith(ENTRY_PREFIX) && key.length <= 200 ? key : null;
}

/** Resolve one opaque key for this navigation entry without putting draft text in browser history. */
export function mastodonToolEntryKey(target: MastodonToolEntryTarget): string {
  if (typeof target.navigationKey === 'string' && target.navigationKey) {
    if (object(target.state) && 'builtizMastodonTool' in target.state) {
      const state = { ...target.state };
      delete state.builtizMastodonTool;
      try {
        target.replaceState(state);
      } catch {
        // A denied legacy scrub must not prevent the Navigation API entry from continuing in memory.
      }
    }
    return `navigation:${target.navigationKey}`;
  }
  const carried = fallbackKey(target.state);
  const current = target.currentKey?.startsWith(ENTRY_PREFIX) ? target.currentKey : null;
  const existing = carried ?? current;
  if (existing && (!fallbackUrls.has(existing) || fallbackUrls.get(existing) === target.url)) {
    if (object(target.state) && 'builtizMastodonTool' in target.state) {
      const state = { ...target.state };
      delete state.builtizMastodonTool;
      try {
        target.replaceState({ ...state, [ENTRY_STATE_KEY]: existing });
      } catch {
        // A denied legacy scrub must not prevent the fallback entry from continuing in memory.
      }
    }
    touchFallbackUrl(existing, target.url);
    return existing;
  }
  const key = `${ENTRY_PREFIX}${target.createKey()}`;
  try {
    const state = object(target.state) ? { ...target.state } : {};
    delete state.builtizMastodonTool;
    target.replaceState({ ...state, [ENTRY_STATE_KEY]: key });
  } catch {
    // A denied history write only removes cross-mount restoration in older browsers. The open tool still works.
  }
  touchFallbackUrl(key, target.url);
  return key;
}

/** Keep a guarded same-entry address replacement associated with the existing opaque fallback. */
export function mastodonToolEntryUrl(key: string, url: string) {
  if (key.startsWith(ENTRY_PREFIX)) touchFallbackUrl(key, url);
}

/** Store a validated copy in bounded per-tab memory. */
export function rememberMastodonTool(key: string, value: MastodonToolHistory) {
  const valid = validSnapshot(value);
  if (valid) touch(key, valid);
}

/** Restore only this navigation entry. */
export function mastodonToolFromEntry(key: string): MastodonToolHistory | null {
  const value = snapshots.get(key);
  const valid = validSnapshot(value);
  if (!valid) return null;
  touch(key, valid);
  return valid;
}

/** Reconcile a saved entry with text typed into the server-rendered fields before hydration. */
export function mastodonToolOpening(
  saved: MastodonToolHistory,
  live: { server: string; post: string },
  defaults: { server: string; post: string },
) {
  const restoreServer = live.server === defaults.server;
  const restorePost = live.post === defaults.post;
  return {
    value: {
      ...saved,
      server: restoreServer ? saved.server : live.server,
      post: restorePost ? saved.post : live.post,
    },
    restoreServer,
    restorePost,
  };
}
