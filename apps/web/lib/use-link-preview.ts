'use client';

import type { LinkPreview } from '@builtiz/contracts';
import { useEffect, useState } from 'react';
import { currentAccount } from './current-account';
import { LINK_WAIT_MS, linkCards } from './link-card';
import { useOnline } from './use-online';

/**
 * The card for an address, read once typing has stopped (lib/link-card.ts). A card read before shows at once.
 * Null while there is none, or none yet.
 */
export function useLinkPreview(url: string | null): LinkPreview | null {
  const account = currentAccount();
  const [card, setCard] = useState<{ url: string; card: LinkPreview | null } | null>(null);
  const known = url ? linkCards.known(account, url) : undefined;
  // Back online, a card that could not be asked is asked again (a failed read is never kept).
  const online = useOnline();
  useEffect(() => {
    if (!url || known !== undefined || !online) return;
    let live = true;
    const timer = setTimeout(() => {
      void linkCards.read(account, url).then((read) => {
        if (live) setCard({ url, card: read });
      });
    }, LINK_WAIT_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [account, url, known, online]);
  if (!url) return null;
  if (known !== undefined) return known;
  return card?.url === url ? card.card : null;
}
