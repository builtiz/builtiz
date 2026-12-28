'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { emailRefusedNotice } from '../lib/email-refused';
import { useSession } from '../lib/session-store';
import { Notice } from './notice';

/** On every screen inside the app, while Builtiz's emails to this person do not arrive (lib/email-refused.ts has its words). */
export function EmailRefusedBanner() {
  const path = usePathname();
  const { me } = useSession();
  const notice = emailRefusedNotice(me, path);
  if (!notice) return null;
  return (
    <Notice
      role="status"
      actions={
        <Button variant="outline" size="sm" asChild className="pointer-coarse:h-11">
          <Link href={notice.href}>{notice.button}</Link>
        </Button>
      }
    >
      {/* A long address breaks inside itself, so it never widens a phone's screen. */}
      <span className="[overflow-wrap:anywhere]">{notice.words}</span>
    </Notice>
  );
}
