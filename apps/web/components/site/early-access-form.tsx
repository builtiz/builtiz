'use client';

import { CircleCheck } from 'lucide-react';
import { cn } from 'cn';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { checkBeforeSending, EARLY_ACCESS_CONSENT, EARLY_ACCESS_WORDS, earlyAccessLine, sendEarlyAccess, type EarlyAccessState } from '@/lib/early-access';

/** The id the bar's "Email me at launch" leads to, and the field it puts the cursor in. */
export const EARLY_ACCESS_ID = 'early-access';
export const EARLY_ACCESS_FIELD_ID = 'early-access-email';

/**
 * "Email me at launch": one field and one button. It keeps only the email address (lib/early-access.ts says what
 * it shows in each state). Its button is the page's main blue button (`data-main`), so the bar's turns quiet while
 * this one is in view. Before its code loads the form sends nothing, and never puts the address in the page's address.
 */
export function EarlyAccessForm({ className }: { className?: string }) {
  const [state, setState] = useState<EarlyAccessState>({ kind: 'ready' });
  const [ready, setReady] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => setReady(true), []);

  const line = earlyAccessLine(state);
  const sending = state.kind === 'sending';

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (sending) return;
    const checked = checkBeforeSending(field.current?.value ?? '');
    if ('kind' in checked) {
      setState(checked);
      field.current?.focus();
      return;
    }
    setState({ kind: 'sending' });
    const answer = await sendEarlyAccess(checked.email);
    setState(answer);
    if (answer.kind !== 'saved') field.current?.focus();
  };

  return (
    <form method="post" noValidate onSubmit={submit} className={cn('flex flex-col', className)} aria-label="Email me at launch">
      <label htmlFor={EARLY_ACCESS_FIELD_ID} className="text-lead font-semibold">
        {EARLY_ACCESS_WORDS.label}
      </label>
      <div className="mt-2 flex flex-col gap-3 sm:flex-row">
        <Input
          ref={field}
          id={EARLY_ACCESS_FIELD_ID}
          name="email"
          type="email"
          inputMode="email"
          autoComplete="email"
          spellCheck={false}
          maxLength={254}
          placeholder="you@example.com"
          aria-invalid={line?.problem ? true : undefined}
          aria-describedby={`early-access-consent${line ? ' early-access-line' : ''}`}
          onInput={() => {
            if (state.kind !== 'ready' && state.kind !== 'sending') setState({ kind: 'ready' });
          }}
          className="h-12 rounded-xl px-4 text-(length:--text-title) md:text-(length:--text-title)"
        />
        <Button
          type="submit"
          size="hero"
          data-main=""
          aria-disabled={sending || !ready ? true : undefined}
          className="shadow-main sm:w-auto"
        >
          {sending ? EARLY_ACCESS_WORDS.sending : EARLY_ACCESS_WORDS.button}
        </Button>
      </div>
      <p id="early-access-consent" className="mt-3 text-body text-ink-secondary">
        {EARLY_ACCESS_CONSENT}
      </p>
      {/* Two live regions that stay on the page: a problem is read at once, the thanks when the reader is free. */}
      <div role="alert" className="empty:hidden">
        {line?.problem ? (
          <p id="early-access-line" className="mt-3 text-lead font-medium text-not-posted-foreground">
            {line.words}
          </p>
        ) : null}
      </div>
      <div role="status" className="empty:hidden">
        {line && !line.problem ? (
          <p id="early-access-line" className="mt-3 flex items-center gap-2 text-lead font-medium text-posted-foreground">
            <CircleCheck aria-hidden="true" className="size-4 shrink-0" />
            {line.words}
          </p>
        ) : null}
      </div>
    </form>
  );
}
