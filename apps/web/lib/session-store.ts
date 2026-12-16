'use client';

import { useSyncExternalStore } from 'react';
import { ACCOUNT_KEY } from './browser-keys';
import { readAccountWith } from './current-account';
import { createSession, type Session, type SessionMessage, type SessionState } from './session';
import { endSession, fetchMe } from './sign-in-api';

/** This browser tab's session: the rules of `session.ts`, joined to the real API, storage and the other tabs. */
function build(): Session {
  let storage: Storage | null = null;
  try {
    storage = window.localStorage;
  } catch {
    // A blocked store: kept text is not offered, nothing else changes.
  }
  const tabs = typeof BroadcastChannel === 'function' ? new BroadcastChannel('builtiz:session') : null;
  const made = createSession({
    fetchMe,
    endSession,
    storage,
    channel: tabs
      ? {
          post: (message) => tabs.postMessage(message),
          listen: (hear) => {
            tabs.onmessage = (event: MessageEvent<SessionMessage>) => hear(event.data);
          },
        }
      : null,
    forgetDrafts: () => forgetDrafts(),
    uploading: () => countUploads(),
  });
  // Another tab signing in or out changes what the browser remembers. This tab asks again, even if the message
  // between tabs did not arrive.
  readAccountWith(() => made.account());
  window.addEventListener('storage', (event) => {
    if (event.key === ACCOUNT_KEY) void made.check();
  });
  return made;
}

let session: Session | undefined;

/**
 * How to empty the drafts this tab holds in memory. Set by the app's own screens (`SessionGate`), so the sign-in
 * screens, which hold no drafts, do not load the drafts code at all.
 */
let forgetDrafts: () => void = () => undefined;
export function whenForgettingDrafts(run: () => void): void {
  forgetDrafts = run;
}

/** How many files are still uploading. Set by the app's own screens, so the sign-in screens load no upload code. */
let countUploads: () => number = () => 0;
export function whenCountingUploads(count: () => number): void {
  countUploads = count;
}

/** The one session of this tab. Made on first use, in the browser only. */
export function theSession(): Session {
  session ??= build();
  return session;
}

const SERVER_STATE: SessionState = { status: 'checking', me: null };

const subscribe = (listener: () => void) => theSession().subscribe(listener);

export function useSession(): SessionState {
  return useSyncExternalStore(
    subscribe,
    () => theSession().state(),
    () => SERVER_STATE,
  );
}
