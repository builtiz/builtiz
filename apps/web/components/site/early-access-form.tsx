'use client';

import { CircleCheck } from 'lucide-react';
import Link from 'next/link';
import { cn } from '@/lib/utils';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { SITE_EVENTS, siteEvent } from '@/lib/site-analytics';
import { checkBeforeSending, CONSENT_PRIVACY_WORDS, EARLY_ACCESS_CONSENT, EARLY_ACCESS_FIELD_ID, EARLY_ACCESS_ID, EARLY_ACCESS_WORDS, earlyAccessAnswerFor, earlyAccessLine, leadsToFormHere, placeCursorOnArrival, sendEarlyAccess, type EarlyAccessState } from '@/lib/early-access';
import { CONTACT_EMAIL, PRIVACY_HREF } from '@/lib/site-claims';

/** The consent sentence as one sentence, its email address and "privacy policy" links. */
function Consent() {
  const [before, rest = ''] = EARLY_ACCESS_CONSENT.split(CONTACT_EMAIL);
  const [middle, after = ''] = rest.split(CONSENT_PRIVACY_WORDS);
  const link = 'underline underline-offset-2 hover:text-foreground';
  return (
    <p id="early-access-consent" className="mt-3 text-body text-ink-secondary">
      {before}
      <a href={`mailto:${CONTACT_EMAIL}`} className={link}>
        {CONTACT_EMAIL}
      </a>
      {middle}
      <Link href={PRIVACY_HREF} className={link}>
        {CONSENT_PRIVACY_WORDS}
      </Link>
      {after}
    </p>
  );
}

/**
 * "Email me at launch": one field and one button. It keeps only the email address (lib/early-access.ts says what
 * it shows in each state). Its button is the page's main orange button (`data-main`), so the bar's turns quiet while
 * this one is in view. Until its code loads the button cannot be pressed, so the form never sends the address
 * anywhere but the API; without JavaScript a line says how to join.
 */
export function EarlyAccessForm({ className }: { className?: string }) {
  const [state, setState] = useState<EarlyAccessState>({ kind: 'ready' });
  const [ready, setReady] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  // One send at a time, even for two presses in the same moment.
  const busy = useRef(false);
  // The address saved last: the thanks stays while the field still holds it.
  const savedEmail = useRef<string | null>(null);
  useEffect(() => setReady(true), []);

  // Arriving at the form by its address (`#early-access`) puts the cursor in the field, so a keyboard or screen-reader
  // visitor can type at once (the 13 Dec site audit: from a page with no form the field was 23 Tabs away). That covers
  // the bar's button and "Leave your email" from another page (Next has already set the address and scrolled when this
  // runs, and leaves the focus alone), a page opened at that address, a link on the same page (`hashchange`), and that
  // link pressed when the address already ends in it, which changes nothing (a press, read after the browser scrolls).
  // When is in plain code: `placeCursorOnArrival`, `leadsToFormHere`. `preventScroll`: the form is already in view.
  useEffect(() => {
    const arrive = () => {
      const input = field.current;
      if (!input) return;
      const active = document.activeElement;
      const typingElsewhere = active instanceof HTMLElement && active !== input && active.matches('input, textarea, select, [contenteditable]:not([contenteditable="false"])');
      const box = input.getBoundingClientRect();
      if (placeCursorOnArrival({ hash: window.location.hash, typingElsewhere, fieldTop: box.top, fieldBottom: box.bottom, viewportHeight: window.innerHeight })) input.focus({ preventScroll: true });
    };
    const pressed = (event: MouseEvent) => {
      // A press another piece handled (the bar's button), or one that opens a new tab, is not an arrival here.
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const link = event.target instanceof Element ? event.target.closest('a[href]') : null;
      if (link instanceof HTMLAnchorElement && leadsToFormHere(link.href, window.location.href)) requestAnimationFrame(arrive);
    };
    arrive();
    window.addEventListener('hashchange', arrive);
    document.addEventListener('click', pressed);
    return () => {
      window.removeEventListener('hashchange', arrive);
      document.removeEventListener('click', pressed);
    };
  }, []);

  const line = earlyAccessLine(state);
  const sending = state.kind === 'sending';

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy.current) return;
    const checked = checkBeforeSending(field.current?.value ?? '');
    if ('kind' in checked) {
      setState(checked);
      field.current?.focus();
      return;
    }
    busy.current = true;
    setState({ kind: 'sending' });
    const answer = await sendEarlyAccess(checked.email);
    busy.current = false;
    savedEmail.current = answer.kind === 'saved' ? checked.email : null;
    // Counted with no address (lib/site-analytics.ts).
    if (answer.kind === 'saved') siteEvent(SITE_EVENTS.launchJoined);
    const displayed = earlyAccessAnswerFor(field.current?.value ?? '', checked.email, answer);
    setState(displayed);
    if (displayed.kind !== 'saved' && displayed.kind !== 'ready') field.current?.focus();
  };

  const onInput = (value: string) => {
    if (state.kind === 'ready' || state.kind === 'sending') return;
    if (state.kind === 'saved' && value.trim().toLowerCase() === savedEmail.current) return;
    setState({ kind: 'ready' });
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
          required
          readOnly={sending}
          maxLength={254}
          placeholder="you@example.com"
          aria-invalid={line?.problem ? true : undefined}
          aria-describedby={`early-access-consent${line ? ' early-access-line' : ''}`}
          onInput={(event) => onInput(event.currentTarget.value)}
          className="h-12 rounded-xl px-4 text-title md:text-title"
        />
        <Button type="submit" size="hero" data-main="" disabled={!ready} aria-disabled={sending ? true : undefined} className="shadow-main transition-colors sm:w-auto">
          {sending ? EARLY_ACCESS_WORDS.sending : EARLY_ACCESS_WORDS.button}
        </Button>
      </div>
      <Consent />
      <noscript>
        <p className="mt-3 text-body text-ink-secondary">{`This form needs JavaScript. You can also write to ${CONTACT_EMAIL} to join the list.`}</p>
      </noscript>
      {/* Two live regions that stay on the page, in a place of fixed height so nothing above them moves: a problem
          is read at once, the thanks when the reader is free. */}
      <div className="min-h-10">
        <div role="alert">
          {line?.problem ? (
            <p id="early-access-line" className="mt-3 text-lead font-medium text-not-posted-foreground">
              {line.words}
            </p>
          ) : null}
        </div>
        <div role="status">
          {line && !line.problem ? (
            <p id="early-access-line" className="mt-3 flex items-center gap-2 text-lead font-medium text-posted-foreground">
              <CircleCheck aria-hidden="true" className="size-4 shrink-0" />
              {line.words}
            </p>
          ) : null}
        </div>
      </div>
    </form>
  );
}
