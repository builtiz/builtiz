'use client';

import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { closeNetworkPicker, type OpenPicker } from '../lib/connect-form';
import { useLeaving } from '../lib/network-sign-in-go';
import { NetworkTiles } from './network-tiles';

/**
 * The networks to connect, over the post the person is writing (lib/connect-form.ts `openNetworkPicker`): the same
 * tiles as Social accounts. A tile opens its network's form over the post, or goes to the network's own page and comes
 * back to the post (lib/network-sign-in-go.ts), so the person never leaves what they wrote.
 */
export function NetworkPicker({ asked }: { asked: OpenPicker }) {
  const leaving = useLeaving();
  return (
    <Dialog open onOpenChange={(open) => (open || leaving ? undefined : closeNetworkPicker())}>
      <DialogContent
        className="max-h-[90dvh] gap-4 overflow-y-auto"
        closeDisabled={leaving}
        onCloseAutoFocus={(event) => {
          // A tile's form takes the keyboard when it opens; closed with no choice, back to what opened the networks.
          const opener = asked.opener?.isConnected ? asked.opener : null;
          if (!opener) return;
          event.preventDefault();
          opener.focus();
        }}
      >
        <div className="flex flex-col gap-1.5 pr-8 pointer-coarse:pr-12">
          <DialogTitle className="text-title font-bold">Connect a social account</DialogTitle>
          <DialogDescription className="text-body text-ink-secondary">Choose a network. Your post stays as it is, and you come back to it.</DialogDescription>
        </div>
        <NetworkTiles />
        <Button type="button" variant="secondary" size="lg" className="h-10 w-full" aria-disabled={leaving || undefined} onClick={() => (leaving ? undefined : closeNetworkPicker())}>
          Close
        </Button>
      </DialogContent>
    </Dialog>
  );
}
