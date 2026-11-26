'use client';

import { cn } from 'cn';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Badge } from '@/components/ui/badge';
import { PreviewCard } from '@/components/preview-card';
import { DEMO_TEXT_MAX, demoCountLine, demoNetworks, demoNote, demoSummary, overAdvice, SAMPLE_ACCOUNT, SAMPLE_POST, type NoteTone } from '@/lib/site-demo';

/** How long typing rests before the notes are read to a screen reader. */
const SAY_AFTER_MS = 800;

/** The dot beside a note: the state's own colour; the words carry the meaning. */
const DOT: Record<NoteTone, string> = {
  fits: 'bg-posted-foreground',
  folds: 'bg-scheduled-foreground',
  over: 'bg-not-posted-foreground',
};

/**
 * The landing page's first screen, beside the headline: a box to type a post in, and the post as each network shows
 * it, with a note on what that network does to it and a dashed line from the post to each one. Everything happens
 * in the browser from the same rules as the composer (lib/site-demo.ts): nothing is sent, nothing is kept.
 *
 * The box is a plain text box drawn by the server with the sample in it and never filled from code afterwards, so
 * keys typed before this code loads stay, and the cards follow whatever the box holds once it has loaded.
 */
export function Demo({ intro }: { intro: ReactNode }) {
  const [text, setText] = useState(SAMPLE_POST);
  const [said, setSaid] = useState('');
  // Nothing is read aloud until the visitor changes the words: the page itself says what the cards show.
  const changed = useRef(false);
  const box = useRef<HTMLTextAreaElement>(null);
  const writeCard = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const lines = useRef<SVGSVGElement>(null);
  const cards = useRef<(HTMLLIElement | null)[]>([]);
  const [paths, setPaths] = useState<string[]>([]);
  const networks = demoNetworks();

  // Whatever was typed before this code loaded is what the cards show.
  useEffect(() => {
    if (box.current && box.current.value !== SAMPLE_POST) setText(box.current.value);
  }, []);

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
    if (shown.length === 0 || shown[0]!.left < from.right) {
      setPaths([]);
      return;
    }
    setPaths(
      shown.map((to, index) => {
        const x1 = from.right - frame.left;
        const y1 = from.top - frame.top + from.height * ((index + 1) / (shown.length + 1));
        const x2 = to.left - frame.left - 6;
        const y2 = to.top - frame.top + Math.min(to.height / 2, 72);
        const bend = (x2 - x1) / 2;
        return `M${x1} ${y1} C ${x1 + bend} ${y1}, ${x2 - bend} ${y2}, ${x2} ${y2}`;
      }),
    );
  }, []);

  useLayoutEffect(() => {
    measure();
  }, [measure, text]);

  useEffect(() => {
    const watcher = new ResizeObserver(() => measure());
    if (stage.current) watcher.observe(stage.current);
    return () => watcher.disconnect();
  }, [measure]);

  const onInput = (value: string) => {
    changed.current = true;
    setText(value);
    const svg = lines.current;
    if (!svg) return;
    // Start the lines' movement again from the top on each change.
    svg.removeAttribute('data-flowing');
    void svg.getBoundingClientRect();
    svg.setAttribute('data-flowing', '');
  };

  const putSampleBack = () => {
    if (!box.current) return;
    box.current.value = SAMPLE_POST;
    onInput(SAMPLE_POST);
    box.current.focus();
  };

  return (
    <div ref={stage} className="relative grid grid-cols-[minmax(0,1fr)] gap-x-16 gap-y-10 lg:grid-cols-[minmax(0,32.5rem)_minmax(0,1fr)] xl:gap-x-24">
      <div className="flex min-w-0 flex-col">
        {intro}
        <div
          ref={writeCard}
          className="mt-8 rounded-[20px] bg-card px-5 pt-4 pb-3 shadow-lift ring-1 ring-input-edge transition-shadow duration-200 focus-within:shadow-write focus-within:ring-2 focus-within:ring-primary sm:mt-10 sm:px-7 sm:pt-6 sm:pb-4"
        >
          <label htmlFor="demo-post" className="text-body font-semibold text-primary">
            Type your own post
          </label>
          <textarea
            id="demo-post"
            ref={box}
            defaultValue={SAMPLE_POST}
            maxLength={DEMO_TEXT_MAX}
            rows={8}
            spellCheck
            aria-describedby="demo-count demo-kept"
            onInput={(event) => onInput(event.currentTarget.value)}
            className="mt-2 block w-full resize-none bg-transparent text-title leading-7 text-foreground outline-none [field-sizing:content] focus-visible:outline-none"
          />
          <div className="mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t pt-3 text-body text-muted-foreground">
            <span id="demo-count">{demoCountLine(text)}</span>
            {text === SAMPLE_POST ? (
              <span>{`Shown on ${networks.length} networks`}</span>
            ) : (
              <button type="button" onClick={putSampleBack} className="inline-flex min-h-8 items-center rounded-sm font-medium text-primary underline underline-offset-4 pointer-coarse:min-h-11">
                Put the sample back
              </button>
            )}
          </div>
        </div>
        <p id="demo-kept" className="mt-4 text-body text-muted-foreground">
          No account needed. Nothing you type here is sent or kept.
        </p>
      </div>

      <div className="min-w-0 lg:pt-2">
        <h2 className="sr-only">Your post on each network</h2>
        <ul className="flex flex-col gap-9 lg:gap-10">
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
                <div className="absolute -top-4 right-3 z-10 flex items-center gap-1.5 sm:right-4">
                  {one.soon ? (
                    <Badge variant="secondary" className="h-7 rounded-full bg-card px-2.5 text-(length:--text-body) text-ink-secondary ring-1 ring-border">
                      {`${one.name} soon`}
                    </Badge>
                  ) : null}
                  <span className="inline-flex h-8 items-center gap-2 rounded-full bg-card pr-3 pl-2.5 text-body font-semibold whitespace-nowrap text-foreground shadow-card ring-1 ring-input-edge/60">
                    <span aria-hidden="true" className={cn('size-2 rounded-full', DOT[note.tone])} />
                    {note.words}
                  </span>
                </div>
                <PreviewCard
                  item={{ key: one.network, network: one.network, account: SAMPLE_ACCOUNT, words: text }}
                  className="gap-3.5 rounded-2xl border-0 p-5 pt-6 text-(length:--text-lead) leading-6 shadow-lift sm:p-6 sm:pt-7"
                />
                {note.tone === 'over' ? <p className="mt-2.5 px-1 text-body text-ink-secondary">{overAdvice(one.network)}</p> : null}
              </li>
            );
          })}
        </ul>
        <p className="mt-8 text-xs text-muted-foreground lg:text-right">Paperkite is a sample product. These look close to each network. They are not its own screens.</p>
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
