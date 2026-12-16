'use client';

import type { SocialNetwork } from '@builtiz/contracts';
import { RULES } from '@builtiz/connectors/rules';
import { Button } from '@/components/ui/button';
import { openConnectForm } from '../lib/connect-form';
import { legalLinks } from '../lib/legal-links';
import { CONNECT_NOTE, connectButtonName, INSTAGRAM_NOTE, leavingWords, privateOnlyNote } from '../lib/network-sign-in';
import { useLeaving, useLeavingTo } from '../lib/network-sign-in-go';
import { useSocialAccounts } from '../lib/social-accounts-store';
import { NetworkIcon } from './network-mark';

/** The site's privacy policy, linked beside YouTube's terms where a person connects it (none on a self-hosted copy). */
const legal = legalLinks();

/**
 * A tile per network this copy can connect: its mark and name, and "Channel" under a network where Builtiz posts to
 * a place (Discord). What each network asks is in its own form, or said once under all of them (`CONNECT_NOTE`), with
 * each network's own note (Instagram's, YouTube's terms, a network that posts to private places only). The same tiles
 * on the Social accounts screen and over a post (components/network-picker.tsx), so a person connects from where
 * they are.
 */
export function NetworkTiles() {
  const { accounts, offered, privateOnly } = useSocialAccounts();
  const leaving = useLeaving();
  const leavingTo = useLeavingTo();
  return (
    <>
      {/* 3 tiles across, 4 once the card is wide enough: the card's own width decides, not the window's. */}
      <div className="@container/networks">
        <ul className="grid grid-cols-3 gap-2 @min-[440px]/networks:grid-cols-4">
          {offered.map((network: SocialNetwork) => {
            const going = leavingTo === network;
            const { name, place } = RULES[network];
            return (
              <li key={network} className="flex">
                <Button
                  variant="outline"
                  className="h-auto min-h-19 w-full flex-col justify-start gap-1.5 px-2 py-3 text-center whitespace-normal aria-disabled:cursor-wait aria-disabled:opacity-60"
                  aria-label={going ? leavingWords(network) : connectButtonName(network, accounts.some((account) => account.network === network))}
                  aria-disabled={leaving || undefined}
                  // While the browser leaves for one network, the others wait: no form opens over a page that is going.
                  onClick={() => (leaving ? undefined : openConnectForm(null, network))}
                >
                  <NetworkIcon network={network} className="size-5" />
                  <span className="font-semibold">{going ? leavingWords(network) : name}</span>
                  {place && !going ? <span className="text-xs text-muted-foreground">{`${place[0]!.toUpperCase()}${place.slice(1)}`}</span> : null}
                </Button>
              </li>
            );
          })}
        </ul>
      </div>
      <p className="text-xs text-ink-secondary">{CONNECT_NOTE}</p>
      {offered.includes('instagram') ? (
        <p data-network-note="Instagram" className="text-xs text-ink-secondary">
          {INSTAGRAM_NOTE}
        </p>
      ) : null}
      {/* YouTube's Developer Policies, III.A.1: the terms a person agrees to, linked where they connect (14 Dec 2026). */}
      {offered.includes('youtube') ? (
        <p data-network-note="YouTube" className="text-xs text-ink-secondary">
          {'Connecting YouTube means you agree to the '}
          <a href="https://www.youtube.com/t/terms" target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">
            YouTube Terms of Service
          </a>
          .
          {legal ? (
            <>
              {' What Builtiz keeps from YouTube is in Builtiz’s '}
              <a href={`${legal.privacy}#youtube`} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">
                privacy policy
              </a>
              .
            </>
          ) : null}
        </p>
      ) : null}
      {privateOnly
        .filter((network) => offered.includes(network))
        .map((network) => (
          <p key={network} className="text-xs text-ink-secondary">
            {privateOnlyNote(network)}
          </p>
        ))}
    </>
  );
}
