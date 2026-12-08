'use client';

import { lazy, Suspense, useEffect } from 'react';
import { closeName, useNameAsked } from '../lib/account-name';

const NameDialog = lazy(() => import('./name-dialog').then((module) => ({ default: module.NameDialog })));

/** The name dialog for a channel the network does not name (Discord), when one is asked for; its code loads only then. */
export function NameDialogHost() {
  const asked = useNameAsked();
  // The frame is built again when another account signs in here: a dialog asked for the last one closes with it.
  useEffect(() => () => closeName(), []);
  if (!asked) return null;
  return (
    <Suspense fallback={null}>
      <NameDialog key={asked.turn} asked={asked} />
    </Suspense>
  );
}
