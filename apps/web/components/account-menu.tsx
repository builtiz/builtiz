'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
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
  const router = useRouter();
  const { me } = useSession();
  const [asking, setAsking] = useState(false);
  if (!me) return null;
  const email = me.user.email;

  const signOut = async (deleteUnsaved = false) => {
    const result = await theSession().signOut({ deleteUnsaved });
    if (result === 'unsaved') return setAsking(true);
    if (result === 'failed') return void toast(UNREACHABLE);
    router.replace('/sign-in');
  };

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          aria-label={`Account: ${email}`}
          className="ml-auto flex h-9 max-w-full shrink-0 items-center gap-2 rounded-lg px-1.5 text-left text-ink-secondary outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring md:mt-auto md:ml-0 md:px-2"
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
      <AlertDialog open={asking} onOpenChange={setAsking}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Sign out and delete unsaved text?</AlertDialogTitle>
            <AlertDialogDescription>{"This draft is not saved yet. Signing out deletes its text from this browser. You can't undo this."}</AlertDialogDescription>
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
