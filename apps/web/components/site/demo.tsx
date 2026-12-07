'use client';

import { cn } from '@/lib/utils';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Badge } from '@/components/ui/badge';
import { previewFor, type PreviewItem } from '@/components/previews';
import type { Network } from '@builtiz/connectors/rules';
import { SITE_EVENTS, siteEvent } from '@/lib/site-analytics';
import { DEMO_TEXT_MAX, demoCountLine, demoNetworks, demoNote, demoSummary, demoWords, overAdvice, SAMPLE_ACCOUNTS, SAMPLE_POST, typedEarly, type NoteTone } from '@/lib/site-demo';

/** How long typing rests before the notes are read to a screen reader. */
const SAY_AFTER_MS = 800;

/** The dot beside a note: the state's own colour; the words carry the meaning. */
const DOT: Record<NoteTone, string> = {
  fits: 'bg-posted-foreground',
  folds: 'bg-scheduled-foreground',
  over: 'bg-not-posted-foreground',
};

const BOX_ID = 'demo-post';

/** The box's text as the browser holds it, read during the first render: before React puts the server's text back. */
function liveBoxText(): string | null {
  if (typeof document === 'undefined') return null;
  const box = document.getElementById(BOX_ID);
  return box instanceof HTMLTextAreaElement ? box.value : null;
}

/**
 * The landing page's first screen, beside the headline: a box to type a post in, and the post as each network shows
 * it, with a note on what that network does to it and a dashed line from the post to each one. Everything happens
 * in the browser from the same rules as the composer (lib/site-demo.ts): nothing is sent, nothing is kept.
 *
 * The box is a plain text box drawn by the server with the sample in it. Keys typed before this code loads are
 * read before React hydrates the box (which puts the server's text back) and restored right after
 * (`typedEarly`), so nothing typed is lost.
 */
export function Demo({ intro }: { intro: ReactNode }) {
  const early = useRef<string | null | undefined>(undefined);
  if (early.current === undefined) early.current = typedEarly(liveBoxText(), SAMPLE_POST);

  const [text, setText] = useState(SAMPLE_POST);
  // The visitor's own words while the sample is back in the box, for "Put my words back".
  const [kept, setKept] = useState<string | null>(null);
  const [said, setSaid] = useState('');
  // Nothing is read aloud until the visitor changes the words: the page itself says what the cards show.
  const changed = useRef(false);
  // Typing is counted once a page load, with no words: the demo's text never leaves the browser (lib/site-analytics.ts).
  const typedCounted = useRef(false);
  const countTyped = useCallback(() => {
    if (typedCounted.current) return;
    typedCounted.current = true;
    siteEvent(SITE_EVENTS.demoTyped);
  }, []);
  const box = useRef<HTMLTextAreaElement>(null);
  const writeCard = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const lines = useRef<SVGSVGElement>(null);
  const cards = useRef<(HTMLLIElement | null)[]>([]);
  const [paths, setPaths] = useState<string[]>([]);
  const networks = demoNetworks();

  const flow = useCallback(() => {
    const svg = lines.current;
    if (!svg) return;
    // Start the lines' movement again from the top.
    svg.removeAttribute('data-flowing');
    void svg.getBoundingClientRect();
    svg.setAttribute('data-flowing', '');
  }, []);

  // What was typed before this code loaded goes back in the box, with the cursor at its end if the box has focus.
  useLayoutEffect(() => {
    const typed = early.current;
    const node = box.current;
    if (typed === null || typed === undefined || !node) return;
    node.value = typed;
    if (document.activeElement === node) node.setSelectionRange(typed.length, typed.length);
    changed.current = true;
    setText(typed);
    countTyped();
  }, [countTyped]);

  // Read the notes once typing rests, never on each key.
  useEffect(() => {
    if (!changed.current) return;
    const timer = window.setTimeout(() => setSaid(demoSummary(text)), SAY_AFTER_MS);
    return () => window.clearTimeout(timer);
  }, [text]);

  // The lines run from the box's right edge to each card's left edge, only while the cards sit to the right.
  const measure = useCallback(() => {
    const from = writeCard.current?.getBoundingClientRect();
    const frame = stage.current?.getBoundingClientRect();
    if (!from || !frame) return;
    const shown = cards.current.filter((card): card is HTMLLIElement => card !== null).map((card) => card.getBoundingClientRect());
    const next =
      shown.length === 0 || shown[0]!.left < from.right
        ? []
        : shown.map((to, index) => {
            const x1 = from.right - frame.left;
            const y1 = from.top - frame.top + from.height * ((index + 1) / (shown.length + 1));
            const x2 = to.left - frame.left - 6;
            const y2 = to.top - frame.top + Math.min(to.height / 2, 72);
            const bend = (x2 - x1) / 2;
            return `M${x1} ${y1} C ${x1 + bend} ${y1}, ${x2 - bend} ${y2}, ${x2} ${y2}`;
          });
    setPaths((before) => (before.join('|') === next.join('|') ? before : next));
  }, []);

  useLayoutEffect(() => {
    measure();
  }, [measure, text]);

  useEffect(() => {
    const watcher = new ResizeObserver(() => measure());
    if (stage.current) watcher.observe(stage.current);
    // One movement on arrival, from the post to each network (none for a person who asked for less motion).
    flow();
    return () => watcher.disconnect();
  }, [measure, flow]);

  const onInput = (value: string) => {
    countTyped();
    changed.current = true;
    setKept(null);
    setText(value);
    flow();
  };

  const putBack = (value: string, keep: string | null) => {
    if (!box.current) return;
    box.current.value = value;
    changed.current = true;
    setText(value);
    setKept(keep);
    flow();
    box.current.focus();
  };

  const footLink = 'inline-flex min-h-8 items-center rounded-sm font-medium text-link underline underline-offset-4 pointer-coarse:min-h-11';

  return (
    <div ref={stage} className="relative grid grid-cols-[minmax(0,1fr)] gap-x-24 gap-y-10 lg:grid-cols-[minmax(0,30rem)_minmax(0,1fr)] xl:gap-x-32">
      <div className="flex min-w-0 flex-col">
        {intro}
        <div
          ref={writeCard}
          className="mt-8 rounded-panel bg-card px-5 pt-4 pb-3 shadow-write ring-[1.5px] ring-foreground/55 transition-shadow duration-200 has-[textarea:focus]:ring-2 has-[textarea:focus]:ring-foreground sm:mt-10 sm:px-7 sm:pt-6 sm:pb-4"
        >
          <label htmlFor={BOX_ID} className="text-body font-semibold text-foreground">
            Type your own post
          </label>
          <textarea
            id={BOX_ID}
            ref={box}
            defaultValue={SAMPLE_POST}
            maxLength={DEMO_TEXT_MAX}
            rows={8}
            spellCheck
            placeholder="Write a post…"
            aria-describedby="demo-count demo-kept"
            onInput={(event) => onInput(event.currentTarget.value)}
            className="mt-2 block max-h-42 min-h-35 w-full resize-none overflow-y-auto bg-transparent text-title leading-7 text-foreground outline-none [field-sizing:content] placeholder:text-muted-foreground focus-visible:outline-none sm:max-h-[60vh]"
          />
          <div className="mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t pt-3 text-body text-muted-foreground">
            <span id="demo-count" data-numbers="">{demoCountLine(text)}</span>
            {text !== SAMPLE_POST ? (
              <button type="button" onClick={() => putBack(SAMPLE_POST, text)} className={footLink}>
                Put the sample back
              </button>
            ) : kept !== null ? (
              <button type="button" onClick={() => putBack(kept, null)} className={footLink}>
                Put my words back
              </button>
            ) : (
              <span>{`Shown on ${networks.length} networks`}</span>
            )}
          </div>
        </div>
        <p id="demo-kept" className="mt-4 text-body text-muted-foreground">
          No account needed. Nothing you type here is sent or kept.
        </p>
      </div>

      <div className="min-w-0 lg:pt-2">
        <h2 className="sr-only">Your post on each network</h2>
        <ul className="flex flex-col gap-8 lg:gap-10">
          {networks.map((one, index) => {
            const note = demoNote(one.network, text);
            return (
              <li
                key={one.network}
                ref={(node) => {
                  cards.current[index] = node;
                }}
                className="relative"
              >
                {/* On a phone the note sits above its card and may wrap; from 640 px it hangs on the card's corner. */}
                <div className="mb-2 flex items-center justify-end gap-1.5 sm:absolute sm:-top-4 sm:right-4 sm:z-10 sm:mb-0">
                  {/* From 1024 px the soon mark sits beside the note; narrower, under the card, where the pair has room. */}
                  {one.soon ? (
                    <Badge variant="secondary" className="hidden h-7 rounded-full bg-card text-(length:--text-xs) text-ink-secondary ring-1 ring-border lg:inline-flex">
                      Soon in Builtiz
                    </Badge>
                  ) : null}
                  <span className="inline-flex min-h-8 items-center gap-2 rounded-full bg-card py-1 pr-3 pl-2.5 text-body font-semibold text-foreground shadow-card ring-1 ring-input-edge/60 sm:whitespace-nowrap">
                    <span aria-hidden="true" className={cn('size-2 shrink-0 rounded-full', DOT[note.tone])} />
                    {note.words}
                  </span>
                </div>
                <Preview
                  network={one.network}
                  item={{ key: one.network, network: one.network, account: SAMPLE_ACCOUNTS[one.network] ?? null, words: demoWords(one.network, text) }}
                  className="gap-3.5 rounded-2xl border-0 p-5 text-(length:--text-lead) leading-6 shadow-lift sm:p-6 sm:pt-7"
                />
                {one.soon || note.tone === 'over' || note.note ? (
                  <div className={cn('mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1.5 px-1 text-body text-ink-secondary', note.tone !== 'over' && !note.note && 'lg:hidden')}>
                    {one.soon ? (
                      <Badge variant="secondary" className="h-6 rounded-full lg:hidden bg-card text-(length:--text-xs) text-ink-secondary ring-1 ring-border">
                        Soon in Builtiz
                      </Badge>
                    ) : null}
                    {note.note ? <span>{note.note}</span> : null}
                    {note.tone === 'over' ? <span>{overAdvice(one.network)}</span> : null}
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
        <p className="mt-8 text-xs text-muted-foreground lg:text-right">{`Paperkite is a sample product. These cards look close to each network. They are not the networks' own screens.`}</p>
      </div>

      <svg ref={lines} aria-hidden="true" className="demo-lines pointer-events-none absolute inset-0 hidden size-full overflow-visible lg:block">
        {paths.map((d, index) => (
          <path key={index} d={d} fill="none" stroke="var(--input-edge)" strokeWidth="1.5" strokeDasharray="4 5" strokeLinecap="round" />
        ))}
      </svg>

      <p aria-live="polite" className="sr-only">
        {said}
      </p>
    </div>
  );
}

/** Each network drawn by its own preview, as in the app: X's link cut and @name, Mastodon's address. */
function Preview({ network, item, className }: { network: Network; item: PreviewItem; className?: string }) {
  const Own = previewFor(network);
  return <Own item={item} className={className} />;
}
