'use client';

import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { addressHint, addressProblemWords, addressWords, leaving, readAddress } from '../lib/address-connect';
import { closeConnectForm, type OpenForm } from '../lib/connect-form';
import { beforeLeaving } from '../lib/network-sign-in';
import { placeToComeBackTo } from '../lib/network-sign-in-go';
import { theSession } from '../lib/session-store';
import { startAddressSignIn } from '../lib/social-accounts-api';
import type { FormProblem } from '../lib/social-accounts';
import { Field, MainButton } from './sign-in/pieces';

/**
 * The form that connects a network a person connects by their address (Mastodon): one field, "Your Mastodon
 * address". Continue finds their server, and the browser goes to its own sign-in page; the person allows posting
 * there and comes back to the place they started from (the same return as LinkedIn's). A problem shows beside the
 * field, and the form stays open with what was typed. A reconnect never opens this form: it knows the address.
 */
export function AddressDialog({ asked }: { asked: OpenForm }) {
  const network = asked.network;
  const words = addressWords(network);
  const [owner] = useState(() => theSession().account());
  const [typed, setTyped] = useState('');
  const [problem, setProblem] = useState<FormProblem | 'no_address' | null>(null);
  const [problemTyped, setProblemTyped] = useState('');
  const [waiting, setWaiting] = useState(false);
  /** Where the browser is going, once the server is found: its host, on the button. */
  const [going, setGoing] = useState<string | null>(null);
  /** Each refused Continue: the problem's line is drawn again, so a screen reader says it again even when it is the same. */
  const [refusals, setRefusals] = useState(0);
  /** The wait's own end, should the page not leave: one at a time, so an earlier trip never ends a later wait. */
  const waitEnd = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // Back from the server's page, a browser may show this page from its memory, as it was: the wait is over.
  useEffect(() => {
    const back = (event: PageTransitionEvent) => {
      if (event.persisted) {
        clearTimeout(waitEnd.current);
        setWaiting(false);
        setGoing(null);
      }
    };
    window.addEventListener('pageshow', back);
    return () => {
      window.removeEventListener('pageshow', back);
      clearTimeout(waitEnd.current);
    };
  }, []);
  const field = useRef<HTMLInputElement>(null);
  const problemId = useId();
  const hintId = useId();

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (waiting) return;
    const address = readAddress(typed);
    if (!address) {
      setProblem(typed.trim() === '' ? 'no_address' : 'address_shape');
      setProblemTyped(typed);
      setRefusals((count) => count + 1);
      field.current?.focus();
      return;
    }
    setWaiting(true);
    setGoing(null);
    setProblem(null);
    try {
      const answer = await startAddressSignIn(network, address, await placeToComeBackTo(), owner);
      if ('refused' in answer) {
        setProblem(answer.refused);
        setProblemTyped(typed);
        setRefusals((count) => count + 1);
        setWaiting(false);
        field.current?.focus();
        return;
      }
      setGoing(leaving(network, answer.address));
      window.location.assign(answer.address);
      // The page is leaving; back from the server, the page is new, or shown as it was and `pageshow` ends the wait.
      clearTimeout(waitEnd.current);
      waitEnd.current = setTimeout(() => setWaiting(false), 10_000);
    } catch {
      setProblem('other');
      setProblemTyped(typed);
      setRefusals((count) => count + 1);
      setWaiting(false);
      field.current?.focus();
    }
  }

  return (
    <Dialog open onOpenChange={(open) => (open || waiting ? undefined : closeConnectForm())}>
      <DialogContent
        className="max-h-[90dvh] gap-4 overflow-y-auto"
        closeDisabled={waiting}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          field.current?.focus();
        }}
        onCloseAutoFocus={(event) => {
          // Back to the button that opened the form; when that is gone, to the pane's main button, or to the place itself.
          const opener = asked.opener?.isConnected ? asked.opener : null;
          const to = opener ?? document.querySelector<HTMLElement>('[data-main-action]') ?? document.querySelector<HTMLElement>('[data-accounts-list]') ?? document.querySelector<HTMLElement>('main h1');
          if (!to) return;
          event.preventDefault();
          if (to instanceof HTMLHeadingElement) to.tabIndex = -1;
          to.focus();
        }}
      >
        <div className="flex flex-col gap-1.5 pr-8 pointer-coarse:pr-12">
          <DialogTitle className="text-title font-bold">{words.title}</DialogTitle>
          <DialogDescription className="text-body text-ink-secondary">{beforeLeaving(network)}</DialogDescription>
        </div>
        <form className="flex flex-col gap-3.5" noValidate aria-busy={waiting || undefined} onSubmit={(event) => void submit(event)}>
          <Field label={words.label}>
            {(props) => (
              <>
                <Input
                  {...props}
                  ref={field}
                  name="address"
                  value={typed}
                  readOnly={waiting}
                  placeholder={words.example}
                  autoComplete="off"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  inputMode="email"
                  maxLength={300}
                  aria-invalid={problem ? true : undefined}
                  aria-describedby={[problem ? problemId : null, hintId].filter(Boolean).join(' ')}
                  onChange={(event) => setTyped(event.target.value)}
                />
                {problem ? (
                  <p key={refusals} id={problemId} role="alert" className="mt-1.5 text-body text-not-posted-foreground">
                    {addressProblemWords(network, problem, problemTyped)}
                  </p>
                ) : null}
                <p id={hintId} className="mt-1.5 text-body text-muted-foreground">
                  {addressHint(network)}
                </p>
              </>
            )}
          </Field>
          <span role="status" aria-live="polite" className="sr-only">
            {waiting ? (going ?? words.going) : ''}
          </span>
          <div className="flex flex-col gap-2">
            <MainButton waiting={waiting} waitingWords={going ?? words.going}>
              {words.button}
            </MainButton>
            <Button type="button" variant="secondary" size="lg" className="h-10 w-full" aria-disabled={waiting || undefined} onClick={() => (waiting ? undefined : closeConnectForm())}>
              Close
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
