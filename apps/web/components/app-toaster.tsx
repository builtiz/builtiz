import { Toaster } from '@/components/ui/sonner';

/**
 * Where the app's messages show (docs/design-system.md, "Messages"). In the app's frame and the sign-in screens,
 * not the root layout, so the static public pages carry neither its code nor its empty live regions.
 * No focus shortcut: a message is reached with Tab at the end of the page, its Undo also with Command or Control
 * with Z, and a post's Undo is in its own "…" menu while the message shows.
 */
export function AppToaster() {
  return <Toaster hotkey={[]} containerAriaLabel="Messages" />;
}
