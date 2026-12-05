'use client';

import Link from 'next/link';
import { useRef, useState } from 'react';
import { say } from '../lib/toasts';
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
import { legalLinks } from '@/lib/legal-links';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { theSession, useSession } from '@/lib/session-store';
import { UNREACHABLE } from '@/lib/sign-in-words';

/** The place's content, which cannot be typed in or clicked while signing out. */
function setPageInert(inert: boolean): void {
  const main = document.querySelector('main');
  if (main) main.inert = inert;
}

/** The privacy policy, on a copy with public pages (Google asks for it inside the app). */
const legal = legalLinks();

/**
 * The signed-in person, at the foot of the menu: their email, Settings, and Sign out. It is the same control for
 * everyone, so the menu stays a menu of places. Signing out saves first; only text that could not be saved asks a question.
 */
export function AccountMenu() {
  const { me } = useSession();
  const [asking, setAsking] = useState<string[] | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  if (!me) return null;
  const email = me.user.email;

  // Signing out first saves, which can take a few seconds. Until it is done, the menu button says so, and the
  // page cannot be typed in: text typed now would only be asked about too late.
  const signOut = async (deleteUnsaved = false) => {
    if (signingOut) return;
    setSigningOut(true);
    setPageInert(true);
    const result = await theSession().signOut({ deleteUnsaved });
    if (result === 'signed_out') return; // The gate loads the sign-in screen as a fresh page.
    setSigningOut(false);
    setPageInert(false);
    trigger.current?.focus();
    if (result === 'unsaved') return setAsking(theSession().unsavedTitles());
    say(UNREACHABLE, { tone: 'failed' });
  };

  return (
    <>
      <DropdownMenu open={signingOut ? false : undefined}>
        <DropdownMenuTrigger
          aria-label={signingOut ? 'Signing out…' : `Account: ${email}`}
          ref={trigger}
          aria-busy={signingOut || undefined}
          aria-disabled={signingOut || undefined}
          className="flex h-9 max-w-full shrink-0 items-center gap-2 rounded-lg px-1.5 text-left text-ink-secondary outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring aria-disabled:opacity-70 md:mt-auto md:ml-0 md:px-2"
        >
          {/* The first letter is drawn by CSS, not written in the button, so the button's visible words stay the email its name holds. */}
          <span
            aria-hidden="true"
            data-initial={email.slice(0, 1)}
            className="flex size-6 shrink-0 items-center justify-center rounded-full bg-accent text-xs font-semibold text-foreground uppercase before:content-[attr(data-initial)]"
          />
          <span className="hidden min-w-0 truncate text-body md:block">{signingOut ? 'Signing out…' : email}</span>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" side="top" className="min-w-52">
          <DropdownMenuLabel className="truncate font-normal text-muted-foreground">{email}</DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuItem asChild>
            <Link href="/settings">Settings</Link>
          </DropdownMenuItem>
          {legal ? (
            <DropdownMenuItem asChild>
              <a href={legal.privacy} target="_blank" rel="noopener">
                Privacy policy
              </a>
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuItem onSelect={() => void signOut()}>Sign out</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <AlertDialog open={asking !== null} onOpenChange={(open) => (open ? undefined : setAsking(null))}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Sign out and delete unsaved text?</AlertDialogTitle>
            <AlertDialogDescription>{"Some of your text is not saved yet. Signing out deletes it from this browser. You can't undo this."}</AlertDialogDescription>
            {asking && asking.length > 0 ? <p className="text-body text-foreground">Not saved yet: {asking.join(', ')}</p> : null}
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
