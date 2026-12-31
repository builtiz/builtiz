'use client';

import { Check, Copy } from 'lucide-react';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { commandWords } from '@/components/command-words';
import { Button } from '@/components/ui/button';
import { ON_CANVAS } from '@/components/site/site-pieces';

const subscribe = () => () => {};
const ready = () => true;
const pending = () => false;

/**
 * What is copied, which sets how it is drawn (Register 13 Dec, 1), so "run this", "paste this" and "say this" never
 * look alike:
 * - `command`: a command to run in a terminal, in the terminal's monospace on a dark box (the ink colour, with the
 *   canvas's grey for its text). Only a command is dark: no window frame, no dots, no `$`, and what it prints stays
 *   outside, under "You should see" (docs/design-system.md, "Drawn stand-ins").
 * - `address`: an address to paste into a form, in monospace on the light box.
 * - `lines`: lines of a settings file, in monospace on the light box; they keep their lines and scroll sideways.
 * - `message`: a message to send in a chat, a sentence a person says, so in the page's own font at a sentence's size.
 */
export type CopyKind = 'command' | 'address' | 'lines' | 'message';

/**
 * Something to copy on a public page: the text is drawn by the server, so it can be read and selected without
 * JavaScript; the button copies it once the code has loaded, and says so for 2 s.
 *
 * `what` names what is copied for a screen reader, after the visible "Copy" ("step 2"), so the button's spoken name
 * starts with the words on it. `inCard`: inside a white card (a field of an assistant's step), drawn flat and grey with
 * no space above, so it is not a card inside a card.
 */
export function CopyText({ text, what, kind, inCard = false, bubble = false, joined = false, showLabel = false }: { text: string; what: string; kind: CopyKind; inCard?: boolean; bubble?: boolean; joined?: boolean; showLabel?: boolean }) {
  const interactive = useSyncExternalStore(subscribe, ready, pending);
  const [copied, setCopied] = useState<'yes' | 'no' | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => clearTimeout(timer.current ?? undefined), []);
  const copy = async () => {
    let worked = true;
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      worked = false;
    }
    setCopied(worked ? 'yes' : 'no');
    clearTimeout(timer.current ?? undefined);
    timer.current = setTimeout(() => setCopied(null), worked ? 2000 : 4000);
  };
  // Lines of settings keep their lines and scroll sideways on a phone: `url = "…"` broken after `=` reads as 3 lines.
  // A one-line command wraps instead. A block that scrolls takes the keyboard's focus, so keys can scroll it too.
  const lines = text.includes('\n');
  // On the dark box, selected text turns light-on-ink to ink-on-light: the site's orange tint (`[data-site]
  // ::selection` in globals.css, which a plain utility does not outrank) left it unreadable there.
  const box = kind === 'command' ? 'bg-foreground text-background selection:bg-background! selection:text-foreground' : inCard ? 'bg-secondary' : 'bg-card shadow-card';
  // On the setup panel, keep Copy inside the command or question even on narrow phones.
  const strip = kind === 'command' ? 'mt-3 bg-foreground text-card' : 'bg-secondary';
  const joinedButton = kind === 'command' ? 'bg-foreground text-card border-card/40 hover:bg-card/20 hover:text-card focus-visible:outline-card' : 'bg-card hover:bg-accent';
  return (
    <div className={joined ? `flex min-w-0 flex-wrap items-center rounded-xl pr-2 py-1 ${strip}` : bubble ? 'flex flex-col items-start gap-3 rounded-2xl rounded-bl-sm bg-foreground p-5 text-card shadow-card sm:flex-row sm:gap-5' : `${inCard ? '' : 'mt-3 '}flex min-w-0 flex-col gap-2 sm:flex-row sm:items-start`}>
      {kind === 'message' ? (
        <p className={bubble ? 'flex-1 text-lead leading-6 selection:bg-card! selection:text-foreground' : `min-w-0 flex-1 rounded-lg px-3.5 py-2 text-title leading-7 ${box}`}>{text}</p>
      ) : (
        // `translate="no"`: a browser that translates the page leaves what is copied and typed as it is.
        <pre
          translate="no"
          tabIndex={lines ? 0 : undefined}
          className={`min-w-0 flex-1 rounded-lg px-3.5 py-2.5 font-mono text-body leading-6 ${kind === 'address' && showLabel ? 'max-sm:px-2 max-sm:text-xs' : ''} ${box} ${lines ? 'overflow-x-auto whitespace-pre' : 'whitespace-pre-wrap [overflow-wrap:anywhere]'}`}
        >
          <code>{commandWords(text)}</code>
        </pre>
      )}
      {/* `outline`: the page's grey is the same as `secondary`'s fill, which drew the button with no edge. Its hover is
          `accent`, as `outline`'s own `muted` is the page's grey too and the button vanished under the pointer
          (`ON_CANVAS`, shared with the not-found page's button and the bar's quiet one; inside a white card the ring's
          gap stays white). One width
          from 640 px, so the box beside it does not move or rewrap when "Copy" turns to "Copied" or "Not copied". A
          one-line box is 44 px tall, as the button is. */}
      <Button type="button" disabled={!interactive} variant="outline" className={joined ? `h-11 shrink-0 ${showLabel ? "max-sm:px-2 max-sm:[&>svg]:hidden" : "max-sm:w-11 max-sm:p-0"} sm:w-24 ${joinedButton}` : `h-11 shrink-0 self-start sm:w-28 ${bubble ? 'border-transparent bg-card text-foreground focus-visible:-outline-offset-4' : inCard ? 'transition-colors hover:bg-accent' : ON_CANVAS}`} onClick={() => void copy()}>
        {copied === 'yes' ? <Check className="size-4" aria-hidden="true" /> : <Copy className="size-4" aria-hidden="true" />}
        <span className={joined && !showLabel ? 'max-sm:sr-only' : undefined}>{copied === 'yes' ? 'Copied' : copied === 'no' ? 'Not copied' : 'Copy'}</span>
        <span className="sr-only">{` ${what}`}</span>
      </Button>
      <span role="status" className={joined && copied === 'no' ? 'w-full px-3 pb-2 text-body' : bubble && copied === 'no' ? 'text-body text-card' : 'sr-only'}>
        {copied === 'yes' ? 'Copied.' : copied === 'no' ? 'Builtiz couldn\'t copy it. Select it and copy it.' : ''}
      </span>
    </div>
  );
}
