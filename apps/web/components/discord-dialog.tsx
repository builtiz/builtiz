'use client';

import { useId } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { closeConnectForm, type OpenForm } from '../lib/connect-form';
import { DISCORD_BOX, leavingWords } from '../lib/network-sign-in';
import { goToNetworkSignIn, useLeavingTo } from '../lib/network-sign-in-go';
import { MainButton } from './sign-in/pieces';

/**
 * Connect Discord's box, before a new Discord channel: Discord's page asks for a server, then a channel, and lists only
 * the servers where the person has "Manage Server". The box says those steps here, where they can be read, then
 * Continue goes to Discord's page (lib/network-sign-in-go.ts), and the person comes back where they started. A
 * reconnect never opens it: the person has been through Discord's page once.
 */
export function DiscordDialog({ asked }: { asked: OpenForm }) {
  // Only Discord's own trip holds the box: it says "Opening Discord…" and can't be closed while the page leaves.
  const going = useLeavingTo() === 'discord';
  const lead = useId();
  const steps = useId();
  return (
    <Dialog open onOpenChange={(open) => (open || going ? undefined : closeConnectForm())}>
      <DialogContent
        className="max-h-[90dvh] gap-4 overflow-y-auto"
        closeDisabled={going}
        // The focus starts on Continue: the box is described by its lead and its steps, so a reader hears them first.
        aria-describedby={`${lead} ${steps}`}
        onCloseAutoFocus={(event) => {
          // Back to the button that opened the box; when that is gone, to the list, or to the place itself.
          const opener = asked.opener?.isConnected ? asked.opener : null;
          const to = opener ?? document.querySelector<HTMLElement>('[data-accounts-list]') ?? document.querySelector<HTMLElement>('main h1');
          if (!to) return;
          event.preventDefault();
          if (to instanceof HTMLHeadingElement) to.tabIndex = -1;
          to.focus();
        }}
      >
        <div className="flex flex-col gap-1.5 pr-8 pointer-coarse:pr-12">
          <DialogTitle className="text-title font-bold">{DISCORD_BOX.title}</DialogTitle>
          <DialogDescription id={lead} className="text-body text-ink-secondary">{DISCORD_BOX.lead}</DialogDescription>
        </div>
        <ol id={steps} className="flex list-decimal flex-col gap-2 pl-5 text-body marker:text-muted-foreground">
          {DISCORD_BOX.steps.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
        <p className="text-body text-ink-secondary">{DISCORD_BOX.after}</p>
        <form
          className="flex flex-col gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void goToNetworkSignIn('discord', null);
          }}
        >
          <span role="status" aria-live="polite" className="sr-only">
            {going ? leavingWords('discord') : ''}
          </span>
          <MainButton waiting={going} waitingWords={leavingWords('discord')}>
            {DISCORD_BOX.button}
          </MainButton>
          <Button type="button" variant="secondary" size="lg" className="h-10 w-full aria-disabled:cursor-wait aria-disabled:opacity-60" aria-disabled={going || undefined} onClick={() => (going ? undefined : closeConnectForm())}>
            Close
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
