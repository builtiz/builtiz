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
import { alsoStopsUploads, signOutStops, signOutUploading } from '@/lib/upload-keeper';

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
  /** The question before signing out: text that is not saved (and files uploading too), or files uploading alone. */
  // The question stays as it was while the dialog fades out, so the other question never shows for a moment.
  const [asking, setAsking] = useState<{ unsaved: string[] | null; uploading: number } | null>(null);
  const [askOpen, setAskOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  // Held here, so the menu closed for signing out stays closed when a question comes back instead.
  const [menuOpen, setMenuOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  if (!me) return null;
  const email = me.user.email;

  // Signing out first saves, which can take a few seconds. Until it is done, the menu button says so, and the
  // page cannot be typed in: text typed now would only be asked about too late.
  const signOut = async (answer: { deleteUnsaved?: boolean; stopUploads?: boolean } = {}) => {
    if (signingOut) return;
    setMenuOpen(false);
    setSigningOut(true);
    setPageInert(true);
    const result = await theSession().signOut(answer);
    if (result === 'signed_out') return; // The gate loads the sign-in screen as a fresh page.
    setSigningOut(false);
    setPageInert(false);
    trigger.current?.focus();
    // The last file finished while signing out saved: nothing is left to ask about, so sign out as asked.
    if (result === 'uploading' && theSession().uploading() === 0) return void signOut(answer);
    if (result === 'unsaved' || result === 'uploading') {
      setAsking({ unsaved: result === 'unsaved' ? theSession().unsavedTitles() : null, uploading: theSession().uploading() });
      return setAskOpen(true);
    }
    say(UNREACHABLE, { tone: 'failed' });
  };

  return (
    <>
      <DropdownMenu open={menuOpen && !signingOut} onOpenChange={(open) => setMenuOpen(open && !signingOut)}>
        <DropdownMenuTrigger
          aria-label={signingOut ? 'Signing out…' : `Account: ${email}`}
          ref={trigger}
          aria-busy={signingOut || undefined}
          aria-disabled={signingOut || undefined}
          className="flex h-9 max-w-full shrink-0 items-center gap-2 rounded-lg px-1.5 text-left text-ink-secondary hover:bg-accent hover:text-foreground aria-disabled:opacity-70 md:mt-auto md:ml-0 md:px-2"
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
          <DropdownMenuItem asChild>
            <Link href="/settings/support">Help and feedback</Link>
          </DropdownMenuItem>
          {legal ? (
            <DropdownMenuItem asChild>
              <a href={legal.privacy} target="_blank" rel="noopener">
                Privacy policy
                <span className="sr-only"> (opens in a new tab)</span>
              </a>
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuItem onSelect={() => void signOut()}>Sign out</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <AlertDialog open={askOpen} onOpenChange={setAskOpen}>
        <AlertDialogContent>
          {asking?.unsaved ? (
            <>
              <AlertDialogHeader>
                <AlertDialogTitle>Sign out and delete unsaved text?</AlertDialogTitle>
                <AlertDialogDescription>{"Some of your text is not saved yet. Signing out deletes it from this browser. You can't undo this."}</AlertDialogDescription>
                {asking.unsaved.length > 0 ? <p className="text-body text-foreground">Not saved yet: {asking.unsaved.join(', ')}</p> : null}
                {asking.uploading > 0 ? <p className="text-body text-foreground">{alsoStopsUploads(asking.uploading)}</p> : null}
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Stay signed in</AlertDialogCancel>
                <AlertDialogAction variant="destructive" onClick={() => void signOut({ deleteUnsaved: true })}>
                  Sign out and delete
                </AlertDialogAction>
              </AlertDialogFooter>
            </>
          ) : (
            <>
              <AlertDialogHeader>
                <AlertDialogTitle>{signOutUploading(asking?.uploading ?? 1)}</AlertDialogTitle>
                <AlertDialogDescription>{signOutStops(asking?.uploading ?? 1)}</AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Stay signed in</AlertDialogCancel>
                <AlertDialogAction variant="destructive" onClick={() => void signOut({ stopUploads: true })}>
                  Sign out and stop
                </AlertDialogAction>
              </AlertDialogFooter>
            </>
          )}
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
