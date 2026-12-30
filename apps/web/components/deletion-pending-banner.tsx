'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { deletionPendingNotice } from '../lib/deletion-pending';
import { useSession } from '../lib/session-store';
import { Notice } from './notice';

/** Tells every signed-in screen that a confirmed account deletion has paused publication. */
export function DeletionPendingBanner() {
  const path = usePathname();
  const { me } = useSession();
  const notice = deletionPendingNotice(me, path);
  if (!notice) return null;
  return (
    <Notice
      role="status"
      actions={notice.href ? (
        <Button variant="outline" size="sm" asChild className="pointer-coarse:h-11">
          <Link href={notice.href}>Contact support</Link>
        </Button>
      ) : undefined}
    >
      {notice.words}
    </Notice>
  );
}
