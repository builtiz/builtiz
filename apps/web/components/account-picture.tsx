'use client';

import type { PostNetwork } from '@builtiz/connectors/rules';
import { useState } from 'react';
import { pictureFailed, pictureKnownToFail, usablePicture } from '../lib/account-picture';
import { NetworkIcon } from './network-mark';

/**
 * A social account's face, beside its @name: the picture the person shows on the network when Builtiz has its
 * address and it loads, else the network's mark alone, exactly as before there were pictures. Decoration: the
 * @name beside it is the name, so the picture has no words of its own.
 *
 * - `row`: one box of 36 px. The picture fills it as a circle, with the network's mark as a small badge on its corner.
 *   Without a picture: the mark in its grey box. The box has one size either way, so nothing moves.
 * - `chip`: the mark first, then the picture at the mark's size. Without a picture: the mark alone.
 * - `avatar`: a 24 px circle, the composer's account chips and its preview: the picture with the mark as a small
 *   badge on its corner, or the mark in its grey circle.
 *
 * Which address may be shown is plain code (lib/account-picture.ts): https only. The address is whatever https
 * address the person's own server on the network gives, which may be any host, so it is a plain `<img>` that
 * sends no referrer.
 */
export function AccountPicture({ network, avatarUrl, size }: { network: PostNetwork; avatarUrl: string | null | undefined; size: 'row' | 'chip' | 'avatar' }) {
  const address = usablePicture(avatarUrl);
  // The address that failed here; with the ones that failed before in this tab, the mark shows at once.
  const [failed, setFailed] = useState<string | null>(null);
  const shown = address && failed !== address && !pictureKnownToFail(address) ? address : null;
  const onError = () => {
    if (!address) return;
    pictureFailed(address);
    setFailed(address);
  };

  if (size === 'chip') {
    return (
      <>
        <NetworkIcon network={network} className="size-3.5" />
        {shown ? (
          <img src={shown} alt="" width={14} height={14} loading="lazy" decoding="async" referrerPolicy="no-referrer" data-account-picture onError={onError} className="size-3.5 shrink-0 rounded-full bg-accent object-cover" />
        ) : null}
      </>
    );
  }

  if (size === 'avatar') {
    return (
      <span aria-hidden="true" className="relative flex size-6 shrink-0">
        {shown ? (
          <img src={shown} alt="" width={24} height={24} loading="lazy" decoding="async" referrerPolicy="no-referrer" data-account-picture onError={onError} className="size-6 rounded-full bg-secondary object-cover" />
        ) : (
          <span className="flex size-6 items-center justify-center rounded-full bg-accent text-ink-secondary">
            <NetworkIcon network={network} className="size-3.5" />
          </span>
        )}
        {shown ? (
          <span className="absolute -right-1 -bottom-1 flex size-3.5 items-center justify-center rounded-full bg-card text-ink-secondary ring-1 ring-border">
            <NetworkIcon network={network} className="size-2" />
          </span>
        ) : null}
      </span>
    );
  }

  if (!shown) {
    return (
      <span aria-hidden="true" className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-secondary text-ink-secondary">
        <NetworkIcon network={network} className="size-4" />
      </span>
    );
  }
  return (
    <span aria-hidden="true" className="relative flex size-9 shrink-0">
      <img src={shown} alt="" width={36} height={36} loading="lazy" decoding="async" referrerPolicy="no-referrer" data-account-picture onError={onError} className="size-9 rounded-full bg-secondary object-cover" />
      <span className="absolute -right-1 -bottom-1 flex size-4 items-center justify-center rounded-full bg-card text-ink-secondary ring-1 ring-border">
        <NetworkIcon network={network} className="size-2.5" />
      </span>
    </span>
  );
}
