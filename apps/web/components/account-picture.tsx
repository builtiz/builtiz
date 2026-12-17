'use client';

import type { PostNetwork } from '@builtiz/connectors/rules';
import { useCallback, useEffect, useRef, useState } from 'react';
import { pictureFailed, pictureKnownToFail, usablePicture } from '../lib/account-picture';
import { NetworkIcon } from './network-mark';

/**
 * A social account's face, beside its @name: the picture the person shows on the network when Builtiz has its
 * address and it loads, else the network's mark alone, exactly as before there were pictures. Decoration: the
 * @name beside it is the name, so the picture has no words of its own; where it stands without one (after "May post
 * to" in Settings > AI assistants), the caller names each account on hover and to screen readers.
 *
 * - `row`: one circle of 36 px. The picture fills it, with the network's mark as a badge on its corner.
 *   Without a picture: the mark in its own colour, in a white circle. The box has one size either way, so nothing moves.
 * - `chip`: the mark first, then the picture at the mark's size. Without a picture: the mark alone.
 * - `avatar`: a 24 px circle, the composer's account chips and its preview, and Settings > AI assistants: the
 *   picture with the mark as a badge on its corner, or the mark in its own colour in a white circle.
 *
 * Which address may be shown is plain code (lib/account-picture.ts): https only. The address is whatever https
 * address the person's own server on the network gives, which may be any host, so it is a plain `<img>` that
 * sends no referrer.
 */
export function AccountPicture({ network, avatarUrl, size, onRetrySettled }: {
  network: PostNetwork;
  avatarUrl: string | null | undefined;
  size: 'row' | 'chip' | 'avatar';
  /** Set on a keyed instance after the person requests a photo refresh. */
  onRetrySettled?: (loaded: boolean) => void;
}) {
  const address = usablePicture(avatarUrl);
  // The address that failed here; with the ones that failed before in this tab, the mark shows at once.
  const [failed, setFailed] = useState<string | null>(null);
  const shown = address && failed !== address && (onRetrySettled || !pictureKnownToFail(address)) ? address : null;
  const retried = useRef(false);
  const settleRetry = useCallback((loaded: boolean) => {
    if (!address || !onRetrySettled || retried.current) return;
    retried.current = true;
    onRetrySettled(loaded);
  }, [address, onRetrySettled]);
  const onError = useCallback(() => {
    if (!address) return;
    // Clicking Refresh photo gets one image retry. Its failure does not queue another connector read.
    if (onRetrySettled) settleRetry(false);
    else pictureFailed(address);
    setFailed(address);
  }, [address, onRetrySettled, settleRetry]);
  // A picture that failed before this page's code ran never fires onError: look once it is on the page.
  const picture = useRef<HTMLImageElement>(null);
  /** The picture that has drawn: until then the mark underneath shows, with no badge, so the mark is never doubled. */
  const [loaded, setLoaded] = useState<string | null>(null);
  const onLoad = useCallback(() => {
    if (!shown) return;
    setLoaded(shown);
    settleRetry(true);
  }, [shown, settleRetry]);
  useEffect(() => {
    const img = picture.current;
    if (!img || !img.complete) return;
    if (img.naturalWidth === 0 && img.naturalHeight === 0) onError();
    else if (shown && loaded !== shown) onLoad();
  }, [shown, loaded, onError, onLoad]);

  if (size === 'chip') {
    return (
      <>
        <NetworkIcon network={network} className="size-3.5" />
        {shown ? (
          <img src={shown} alt="" width={14} height={14} loading="lazy" decoding="async" referrerPolicy="no-referrer" ref={picture} data-account-picture onError={onError} className="size-3.5 shrink-0 rounded-full bg-accent object-cover" />
        ) : null}
      </>
    );
  }

  // The network's mark is always underneath: a picture still loading, or one that never comes, never shows a blank circle.
  const box = size === 'avatar' ? 'size-6' : 'size-9';
  return (
    <span aria-hidden="true" className={`relative flex shrink-0 ${box}`}>
      <span className={`flex items-center justify-center rounded-full bg-card ring-1 ring-border ${box}`}>
        <NetworkIcon network={network} className={size === 'avatar' ? 'size-3.5' : 'size-[18px]'} />
      </span>
      {shown ? (
        <>
          <img src={shown} alt="" width={size === 'avatar' ? 24 : 36} height={size === 'avatar' ? 24 : 36} loading="lazy" decoding="async" referrerPolicy="no-referrer" ref={picture} data-account-picture onLoad={onLoad} onError={onError} className={`absolute inset-0 rounded-full bg-card object-cover ${box} ${loaded === shown ? '' : 'opacity-0'}`} />
          <span className={`${loaded === shown ? 'flex' : 'hidden'} absolute -right-1 -bottom-1 items-center justify-center rounded-full bg-card ring-1 ring-border ${size === 'avatar' ? 'size-4' : 'size-[18px]'}`}>
            <NetworkIcon network={network} className={size === 'avatar' ? 'size-2.5' : 'size-3'} />
          </span>
        </>
      ) : null}
    </span>
  );
}
