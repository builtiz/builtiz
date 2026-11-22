'use client';

import { useSyncExternalStore } from 'react';
import { ownedBy } from './owned-work';
import { saveAccountZone } from './posts-api';
import { browserZone } from './schedule-times';
import { theSession, useSession } from './session-store';

/**
 * The account's time zone. Every time Builtiz shows is in it (decided 21 Nov). It is read with who is signed in
 * (`me.timeZone`); a change saved since is held here, under the account it was saved for, so the screens follow
 * it without asking the API again.
 */
let saved: { account: string; zone: string } | null = null;
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The zone the account has saved, or null when it has none yet. */
export function accountZone(account: string | null, fromSignIn: string | null): string | null {
  if (account && saved?.account === account) return saved.zone;
  return fromSignIn;
}

/** Saves the account's zone. Bound to the account it is for: nothing is sent once another person is signed in here. */
export async function saveZone(zone: string, account: string | null, ifUnset = false): Promise<string> {
  const api = ownedBy(account, () => theSession().account(), { save: (value: string) => saveAccountZone(value, account, ifUnset) });
  const { timeZone } = await api.save(zone);
  const kept = timeZone ?? zone;
  saved = { account: account!, zone: kept };
  for (const listener of listeners) listener();
  return kept;
}

/**
 * Before the first post is scheduled the account has no zone: the browser's is saved first, so every later
 * time (and every email) has one zone to be in. Answers the zone to use.
 */
export async function ensureZone(account: string | null, known: string | null): Promise<string> {
  if (known) return known;
  // A zone chosen in another tab since this one loaded wins: the API keeps it and answers it.
  return saveZone(browserZone(), account, true);
}

/** The account's zone for the screens: `saved` is null until one is saved, `shown` falls back to the browser's. */
export function useTimeZone(): { account: string | null; saved: string | null; shown: string } {
  const { me } = useSession();
  useSyncExternalStore(subscribe, () => saved, () => null);
  const account = me?.accountId ?? null;
  const zone = accountZone(account, me?.timeZone ?? null);
  return { account, saved: zone, shown: zone ?? browserZone() };
}

/** For a sign-out: forget the zone held for the last account. */
export function forgetZone(): void {
  saved = null;
}
