'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { Toaster } from '@/components/ui/sonner';
import { whenAskedToGo } from '../lib/go-to';

/**
 * Where the app's messages show (docs/design-system.md, "Messages"). In the app's frame and the sign-in screens,
 * not the root layout, so the static public pages carry neither its code nor its empty live regions.
 * No focus shortcut: a message is reached with Tab at the end of the page, its Undo also with Command or Control
 * with Z, and a post's Undo is in its own "…" menu while the message shows.
 * A message's button that opens another screen goes through the app's router (lib/go-to.ts), so nothing reloads.
 */
export function AppToaster() {
  const router = useRouter();
  useEffect(() => whenAskedToGo((path) => router.push(path)), [router]);
  return <Toaster hotkey={[]} containerAriaLabel="Messages" />;
}
