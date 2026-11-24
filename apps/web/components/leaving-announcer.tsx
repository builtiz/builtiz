'use client';

import { leavingWords } from '../lib/network-sign-in';
import { useLeavingTo } from '../lib/network-sign-in-go';

/**
 * In the frame of every place: while the browser leaves for a network's own sign-in page (Connect or Reconnect
 * LinkedIn), screen readers are told so, when they are free, as the button that started it says it on screen.
 */
export function LeavingAnnouncer() {
  const network = useLeavingTo();
  return (
    <span role="status" className="sr-only">
      {network ? leavingWords(network) : null}
    </span>
  );
}
