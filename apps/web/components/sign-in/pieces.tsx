'use client';

import type { SignInNetwork, SignInOptions } from '@builtiz/contracts';
import { Eye, EyeOff } from 'lucide-react';
import { useEffect, useId, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import { Notice } from '@/components/notice';
import { FlightArt } from '@/components/flight-art';
import { Section, SectionBody } from '@/components/section';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { fetchSignInOptions, networkSignInAddress } from '@/lib/sign-in-api';
import { UNREACHABLE } from '@/lib/sign-in-words';
import { NETWORK_NAMES, NetworkMark } from './network-marks';

/** The one card of a sign-in screen: a heading, then what the screen holds. */
export function SignInCard({ title, children }: { title: string; children: ReactNode }) {
  const card = useRef<HTMLElement>(null);
  const placed = useRef(false);
  // The cursor starts in the card's first field, once, as soon as that field is on the page (a card may show
  // grey shapes first). Done here and not with a field's own `autoFocus`, which does nothing on a page that was
  // drawn before its code loaded.
  useEffect(() => {
    if (placed.current) return;
    const first = card.current?.querySelector<HTMLElement>('[data-first-field]');
    if (!first) return;
    first.focus();
    // A field that is not shown yet cannot take the cursor. It is tried again when the card next changes.
    placed.current = document.activeElement === first;
  });
  return (
    <Section ref={card}>
      <header className="workspace-paper flex min-h-20 items-center justify-between gap-2 rounded-t-2xl px-4 py-3 sm:px-[26px]">
        <h1 className="workspace-title text-2xl leading-tight text-balance">{title}</h1>
        <FlightArt scene="draft" className="w-[27%] max-w-28 shrink-0" />
      </header>
      <SectionBody className="gap-4 py-5">
        {children}
      </SectionBody>
    </Section>
  );
}

/** A message in the card. Read aloud when it appears: a problem at once, a note when the reader is free. */
export function CardMessage({ tone, children }: { tone: 'problem' | 'note'; children: ReactNode }) {
  return tone === 'problem' ? (
    <Notice tone="not-posted" role="alert">
      {children}
    </Notice>
  ) : (
    <Notice tone="note" role="status">
      {children}
    </Notice>
  );
}

/** What a field hands to its input: the id its label points to, and the hint read with it. */
export interface FieldProps {
  id: string;
  'aria-describedby'?: string;
}

/** A labeled field. The label is always visible, above the field. */
export function Field({ label, aside, hint, children }: { label: string; aside?: ReactNode; hint?: string; children: (field: FieldProps) => ReactNode }) {
  const id = useId();
  const hintId = `${id}-hint`;
  // A grid, so "Forgot password?" sits beside the label but comes after the field in reading and Tab order.
  return (
    <div className="grid grid-cols-[1fr_auto] items-baseline gap-x-3 gap-y-1.5">
      <label htmlFor={id} className="col-start-1 row-start-1 text-body font-semibold">
        {label}
      </label>
      <div className="col-span-2 row-start-2">{children(hint ? { id, 'aria-describedby': hintId } : { id })}</div>
      {hint ? (
        <p id={hintId} className="col-span-2 row-start-3 text-body text-muted-foreground">
          {hint}
        </p>
      ) : null}
      {aside ? <div className="col-start-2 row-start-1">{aside}</div> : null}
    </div>
  );
}

/** A password field with a control to show what was typed. `showLabel` names that control for what the field holds. */
export function PasswordInput({ showLabel = 'Show password', ...props }: ComponentProps<typeof Input> & { showLabel?: string }) {
  const [shown, setShown] = useState(false);
  return (
    <div className="relative">
      <Input {...props} type={shown ? 'text' : 'password'} className="pr-10" />
      <button
        type="button"
        onClick={() => setShown(!shown)}
        aria-pressed={shown}
        aria-label={showLabel}
        className="absolute inset-y-0 right-0 flex w-10 items-center justify-center rounded-lg text-muted-foreground -outline-offset-2 hover:text-foreground"
      >
        {shown ? <EyeOff className="size-4" aria-hidden="true" /> : <Eye className="size-4" aria-hidden="true" />}
      </button>
    </div>
  );
}

/** The main button of a card. Says what is happening while it waits. */
export function MainButton({ waiting, waitingWords, children, ...props }: ComponentProps<typeof Button> & { waiting: boolean; waitingWords: string }) {
  // Not `disabled` while waiting: a disabled button drops the keyboard's place to the top of the page. It refuses
  // a second press instead, Enter in a field included (that presses this button too).
  return (
    <Button
      type="submit"
      size="lg"
      className="mt-1 h-10 w-full font-semibold aria-disabled:cursor-default aria-disabled:opacity-70"
      aria-disabled={waiting || undefined}
      onClick={(event) => {
        if (waiting) event.preventDefault();
      }}
      {...props}
    >
      {waiting ? waitingWords : children}
    </Button>
  );
}

/** "Continue with Google" and the other networks this copy is set up for, then "or". Nothing when there are none. */
export function NetworkButtons({ networks, comeBackTo, onProblem }: { networks: SignInNetwork[]; comeBackTo: string; onProblem: (words: string) => void }) {
  const [going, setGoing] = useState<SignInNetwork | null>(null);
  if (networks.length === 0) return null;
  const go = async (network: SignInNetwork) => {
    setGoing(network);
    const address = await networkSignInAddress(network, comeBackTo);
    if (address) window.location.assign(address);
    else {
      setGoing(null);
      onProblem(UNREACHABLE);
    }
  };
  return (
    <>
      <div className="flex flex-col gap-2">
        {networks.map((network) => (
          <Button
            key={network}
            type="button"
            variant="secondary"
            size="lg"
            disabled={going !== null && going !== network}
            aria-disabled={going === network || undefined}
            onClick={() => {
              if (going === null) void go(network);
            }}
            // The mark sits in one column on every button, so five logos line up; the words stay centred.
            className="relative h-10 w-full justify-center border-input-edge bg-card px-10 hover:bg-secondary"
          >
            <span className="absolute left-3.5 flex">
              <NetworkMark network={network} />
            </span>
            {going === network ? `Opening ${NETWORK_NAMES[network]}…` : `Continue with ${NETWORK_NAMES[network]}`}
          </Button>
        ))}
      </div>
      <p className="flex items-center gap-3 text-body text-muted-foreground before:h-px before:flex-1 before:bg-input after:h-px after:flex-1 after:bg-input">
        or
      </p>
    </>
  );
}

/** What this copy offers on its sign-in screens. `undefined` while it is being asked, `null` when Builtiz did not answer. */
export function useSignInOptions(): SignInOptions | null | undefined {
  const [options, setOptions] = useState<SignInOptions | null | undefined>(undefined);
  useEffect(() => {
    let current = true;
    void fetchSignInOptions().then((answer) => {
      if (current) setOptions(answer);
    });
    return () => {
      current = false;
    };
  }, []);
  return options;
}

/** The grey shapes of a card while its options are being asked. They stand where the form will be, so nothing jumps. */
export function CardLoading() {
  return (
    <div aria-hidden="true" className="flex flex-col gap-3.5">
      {[0, 1].map((field) => (
        <div key={field} className="flex flex-col gap-1.5">
          <Skeleton className="h-4 w-20" />
          <Skeleton className="h-10 w-full" />
        </div>
      ))}
      <Skeleton className="mt-1 h-10 w-full" />
    </div>
  );
}

export const quietLink = 'text-body text-link underline underline-offset-2 rounded-sm';
