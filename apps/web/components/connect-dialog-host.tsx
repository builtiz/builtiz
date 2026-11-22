'use client';

import { lazy, Suspense, useEffect } from 'react';
import { closeConnectForm, useConnectForm } from '../lib/connect-form';

/** The form's code loads only when a form first opens: the frame of every screen carries none of it. */
const ConnectDialog = lazy(() => import('./connect-dialog').then((module) => ({ default: module.ConnectDialog })));

/**
 * The one connect form of the app, in the frame of every screen. The banner, a post's pane and the Social
 * accounts screen open it (lib/connect-form.ts `openConnectForm`), and it opens over the place the person is
 * in: after a reconnect they are still on their post.
 */
export function ConnectDialogHost() {
  const asked = useConnectForm();
  // The frame is built again when another account signs in here: a form opened for the last one closes with it.
  useEffect(() => () => closeConnectForm(), []);
  if (!asked) return null;
  return (
    <Suspense fallback={null}>
      <ConnectDialog key={asked.turn} asked={asked} />
    </Suspense>
  );
}
