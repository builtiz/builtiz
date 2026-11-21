'use client';

import Link from 'next/link';
import { useState } from 'react';
import { toast } from 'sonner';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { theSession, useSession } from '@/lib/session-store';
import { UNREACHABLE } from '@/lib/sign-in-words';

/**
 * The signed-in person, at the foot of the menu: their email, Settings, and Sign out. It is the same control for
 * everyone, so the menu stays a menu of places. Signing out saves first; only text that could not be saved asks a question.
 */
export function AccountMenu() {
  const { me } = useSession();
  const [asking, setAsking] = useState<string[] | null>(null);
  if (!me) return null;
  const email = me.user.email;

  const signOut = async (deleteUnsaved = false) => {
    const result = await theSession().signOut({ deleteUnsaved });
    if (result === 'unsaved') return setAsking(theSession().unsavedTitles());
    if (result === 'failed') return void toast(UNREACHABLE);
    // Signed out: the gate loads the sign-in screen as a fresh page.
  };

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          aria-label={`Account: ${email}`}
          className="flex h-9 max-w-full shrink-0 items-center gap-2 rounded-lg px-1.5 text-left text-ink-secondary outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring md:mt-auto md:ml-0 md:px-2"
        >
          <span aria-hidden="true" className="flex size-6 shrink-0 items-center justify-center rounded-full bg-accent text-xs font-semibold text-foreground uppercase">
            {email.slice(0, 1)}
          </span>
          <span className="hidden min-w-0 truncate text-body md:block">{email}</span>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" side="top" className="min-w-52">
          <DropdownMenuLabel className="truncate font-normal text-muted-foreground">{email}</DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuItem asChild>
            <Link href="/settings">Settings</Link>
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => void signOut()}>Sign out</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <AlertDialog open={asking !== null} onOpenChange={(open) => (open ? undefined : setAsking(null))}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Sign out and delete unsaved text?</AlertDialogTitle>
            <AlertDialogDescription>
              {"Some of your text is not saved yet. Signing out deletes it from this browser. You can't undo this."}
              {asking && asking.length > 0 ? <span className="mt-2 block text-foreground">Not saved yet: {asking.join(', ')}</span> : null}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Stay signed in</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={() => void signOut(true)}>
              Sign out and delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
