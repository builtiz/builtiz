'use client';

import { cn } from '@/lib/utils';
import { useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { CalendarClock, Check, ChevronDown } from 'lucide-react';
import { DemoSchedule } from './demo-schedule';
import { DemoDestinations } from './demo-destinations';
import { changeVersion, previewText, SAMPLE_TIMES, schedulePosts, canPreviewSchedule } from '@/lib/site-demo-schedule';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { previewFor, type PreviewItem } from '@/components/previews';
import type { Network } from '@builtiz/connectors/rules';
import { SITE_EVENTS, siteEvent } from '@/lib/site-analytics';
import { DEMO_BOX_START, DEMO_MOMENTS, demoBox, demoBoxFromEarly, demoBoxLink, isSampleText, type DemoBoxAction, DEMO_PILLS, DEMO_SEARCH_FROM, DEMO_TEXT_MAX, demoCountLine, demoFoldLine, demoNetworks, demoOverview, demoStates, demoSummary, demoTextLimitNotice, demoWords, findNetworks, overAdvice, SAMPLE_ACCOUNTS, SAMPLE_POST, typedEarly, type DemoState, type NoteTone } from '@/lib/site-demo';
import { PUBLIC_USE_CASE_EXAMPLES, type PublicUseCaseExample } from '@/lib/public-use-case-examples';

/** How long typing rests before the notes are read to a screen reader. */
const SAY_AFTER_MS = 800;

/** The dot beside a note: the state's own colour; the words carry the meaning. */
const DOT: Record<NoteTone, string> = {
  fits: 'bg-posted-foreground',
  folds: 'bg-scheduled-foreground',
  over: 'bg-not-posted-foreground',
};

const BOX_ID = 'demo-post';

function sampleTime({ weekday, localTime }: PublicUseCaseExample['versions'][number]['publishAt']): string {
  const [hours, minutes] = localTime.split(':').map(Number) as [number, number];
  const hour = hours % 12 || 12;
  return `${weekday} at ${hour}:${String(minutes).padStart(2, '0')} ${hours < 12 ? 'AM' : 'PM'} in that account’s time zone`;
}

/**
 * What a pressable thing in the demo does under the pointer and while pressed (15 Dec audits: none answered, so a
 * pill that shows a card looked like the note that hangs on one). Colour only, 150 ms (docs/design-system.md, "Motion
 * is small"). On the white card ("See all", a row of the list): the canvas's grey under the pointer, the hover grey
 * while pressed.
 */
const PRESSABLE = 'transition-colors duration-150 hover:bg-secondary active:bg-accent';
/**
 * A pressable pill sits on the grey canvas, where the canvas's grey would empty it: it stays white under the pointer
 * and its edge darkens (a ring, so it is named for the fade), which the note on a card never does; the hover grey
 * while pressed. The chosen chip keeps the hover grey and its tick, so a pointer over another chip never looks like a choice.
 */
const PILL = 'transition-[background-color,box-shadow] duration-150 hover:ring-input-edge active:bg-accent active:ring-input-edge';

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

  // The box's words, the visitor's own words held while a sample is in it, and the sample last chosen (lib/site-demo.ts
  // `demoBox`, where the rule that never loses the visitor's words lives, with its tests).
  const [boxState, setBoxState] = useState(DEMO_BOX_START);
  const { text, versions } = boxState;
  const providedDestinations = useContext(DemoDestinations);
  const [sampleDestinations, setSampleDestinations] = useState<readonly [Network, Network] | null>(null);
  const destinations = sampleDestinations ?? providedDestinations;
  const activeSample = sampleDestinations
    ? PUBLIC_USE_CASE_EXAMPLES.find((example) => example.id === boxState.moment) ?? null
    : null;
  // Pair identity ignores order: choosing the same two destinations in the other order keeps the open preview.
  const pairKey = destinations ? [...destinations].sort().join(',') : '';
  const [scheduledPair, setScheduledPair] = useState<string | null>(null);
  const canSchedule = !activeSample && canPreviewSchedule(destinations ?? undefined);
  const scheduling = canSchedule && scheduledPair === pairKey;
  const [time, setTime] = useState<string>(SAMPLE_TIMES[0]);
  const toggleSchedule = useRef<HTMLButtonElement>(null);
  const [reviewing, setReviewing] = useState(false);
  const posts = scheduling ? schedulePosts(text, versions, destinations ?? undefined) : [];
  const versionPreviews = scheduling ? posts : schedulePosts(
    text, versions, (destinations ?? []).filter((network) => versions[network] !== undefined),
  );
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
  // Keep the current card until the comparison changes. Begin with its first network.
  const [selection, setSelection] = useState<{ pairKey: string; network: Network } | null>(null);
  const previousPair = useRef(pairKey);
  useEffect(() => {
    if (previousPair.current === pairKey) return;
    previousPair.current = pairKey;
    setSelection(null);
    setScheduledPair(null);
  }, [pairKey]);
  const chosen = selection?.pairKey === pairKey ? selection.network : null;
  const setChosen = (network: Network | null) => setSelection(network ? { pairKey, network } : null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const states = demoStates(text, networks, versionPreviews);
  const overview = demoOverview(states);
  const scheduleNote = overview.over.length > 0 && posts.length > 0 && posts.every((post) => !post.problem)
    ? 'All posts in your schedule preview fit.'
    : '';
  const summary = [demoTextLimitNotice(text), demoSummary(text, states), scheduleNote].filter(Boolean).join(' ');
  const shownFirst = chosen ?? destinations?.[0] ?? overview.first;
  // Always keep the pair on desktop. A visitor can still inspect another network from the full list.
  const cardStates = [...new Set([shownFirst, ...(destinations ?? []), ...overview.all.map((one) => one.network)])]
    .slice(0, destinations && destinations.includes(shownFirst) ? 2 : 3)
    .map((network) => overview.all.find((one) => one.network === network)!);
  const firstRow = useRef<HTMLButtonElement>(null);
  const focusRow = useRef(false);
  const choose = (network: Network) => {
    setChosen(network);
    flow();
    const state = overview.all.find((one) => one.network === network);
    if (state) setSaid(`Showing ${state.note.words.replace(' · ', ': ')}.`);
    // The card may be below the list: bring it into view, without movement for a person who asked for less.
    requestAnimationFrame(() => {
      const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      cards.current[0]?.scrollIntoView({ block: 'nearest', behavior: reduce ? 'auto' : 'smooth' });
    });
  };
  // "{n} more" opens the list and puts the cursor on its first row; with the list already open it only moves the cursor.
  const openList = () => {
    if (open && firstRow.current) {
      firstRow.current.focus();
      firstRow.current.scrollIntoView({ block: 'nearest' });
      return;
    }
    // Closed, or open on a search that found nothing: open it with every network, then move to the first.
    focusRow.current = true;
    setQuery('');
    setOpen(true);
  };
  useEffect(() => {
    if (open && focusRow.current && firstRow.current) {
      focusRow.current = false;
      firstRow.current.focus();
    }
  }, [open, query]);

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
    setBoxState(demoBoxFromEarly(typed));
    // A sample a browser put back after a reload is not typing: not counted, not read aloud.
    if (isSampleText(typed)) return;
    changed.current = true;
    countTyped();
  }, [countTyped]);

  // Read the notes once typing rests, never on each key.
  useEffect(() => {
    if (!changed.current) return;
    const timer = window.setTimeout(() => setSaid(summary), SAY_AFTER_MS);
    return () => window.clearTimeout(timer);
  }, [summary, text]);

  // The lines run from the box's right edge to each card's left edge, only while the cards sit to the right.
  const measure = useCallback(() => {
    const from = writeCard.current?.getBoundingClientRect();
    const frame = stage.current?.getBoundingClientRect();
    if (!from || !frame) return;
    const shown = cards.current
      .filter((card): card is HTMLLIElement => card !== null)
      .map((card) => card.getBoundingClientRect())
      .filter((rect) => rect.width > 0);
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
  }, [measure, text, shownFirst, open, query, scheduling, versions]);

  useEffect(() => {
    const watcher = new ResizeObserver(() => measure());
    if (stage.current) watcher.observe(stage.current);
    // One movement on arrival, from the post to each network (none for a person who asked for less motion).
    flow();
    return () => watcher.disconnect();
  }, [measure, flow]);

  // Every change to the box goes through `demoBox`. New words, new answer: the card follows the sentence again.
  // `focus`: the links under the box put the cursor back in it; a moment chip leaves it, so a phone's keyboard does not
  // open over the cards.
  const act = (action: DemoBoxAction, focus = false) => {
    let next = demoBox(boxState, action);
    if (action.type === 'typed' && activeSample) {
      // Editing the shared version must not replace the other audience's separate copy.
      next = { ...next, versions: boxState.versions };
    }
    const sampleId = action.type === 'moment'
      ? action.moment.id
      : action.type === 'putSampleBack' || action.type === 'putWordsBack'
        ? next.moment
        : null;
    const sample = sampleId ? PUBLIC_USE_CASE_EXAMPLES.find((example) => example.id === sampleId) : null;
    if (sample) {
      const defaults = Object.fromEntries(sample.versions.slice(1).map((version) => [version.network, version.text]));
      next = { ...next, versions: { ...defaults, ...next.versions } };
      const [first, second] = sample.versions;
      setSampleDestinations([first.network, second.network]);
      const details = sample.versions.map((version) => {
        const name = networks.find((one) => one.network === version.network)?.name ?? version.network;
        return `${name}, ${version.intendedAudience}, ${sampleTime(version.publishAt)}`;
      });
      setSaid(`${sample.name}. Sample only. ${details.join('; ')}.`);
    } else if (action.type === 'moment' || action.type === 'putWordsBack') {
      setSampleDestinations(null);
    }
    if (action.type !== 'typed' && box.current) box.current.value = next.text;
    if (action.type === 'typed') countTyped();
    changed.current = !sample;
    setReviewing(false);
    setBoxState(next);
    flow();
    if (focus) box.current?.focus();
  };
  const link = demoBoxLink(boxState);

  // Ink under the pointer and while pressed, as a link in a sentence (`TEXT_LINK`).
  const footLink = 'inline-flex min-h-8 items-center rounded-sm font-medium text-link underline underline-offset-4 transition-colors duration-150 hover:text-foreground active:text-foreground pointer-coarse:min-h-11';

  return (
    <div ref={stage} className="relative grid grid-cols-[minmax(0,1fr)] gap-x-24 gap-y-10 lg:grid-cols-[minmax(0,30rem)_minmax(0,1fr)] xl:gap-x-32">
      <div className="flex min-w-0 flex-col">
        {intro}
        <div role="group" aria-labelledby="demo-moments" className="mt-8 flex flex-wrap items-center gap-2 sm:mt-10">
          <span id="demo-moments" className="mr-1 text-body text-ink-secondary">
            Start from a sample:
          </span>
          {DEMO_MOMENTS.map((moment) => (
            <button
              key={moment.id}
              type="button"
              aria-current={text === moment.text ? 'true' : undefined}
              onClick={() => act({ type: 'moment', moment })}
              className={cn('inline-flex min-h-8 items-center gap-1.5 rounded-full bg-card px-3 text-body font-semibold text-foreground shadow-card ring-1 ring-input-edge/60 aria-[current=true]:bg-accent pointer-coarse:min-h-11', PILL)}
            >
              {text === moment.text ? <Check aria-hidden="true" className="size-4 shrink-0" /> : null}
              {moment.label}
            </button>
          ))}
        </div>
        {activeSample ? (
          <div className="mt-3 rounded-2xl border border-border bg-card px-4 py-3 text-body">
            <p className="font-semibold text-foreground">{activeSample.name} · Sample only</p>
            <ul className="mt-1 space-y-1 text-ink-secondary" aria-label={`${activeSample.name} sample audiences and times`}>
              {activeSample.versions.map((version) => (
                <li key={version.network}>
                  <span className="font-semibold text-foreground">{networks.find((one) => one.network === version.network)?.name ?? version.network}</span>
                  {' · '}{version.intendedAudience}{' · '}{sampleTime(version.publishAt)}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        <div
          ref={writeCard}
          className="mt-4 rounded-panel bg-card px-5 pt-4 pb-3 shadow-write ring-[1.5px] ring-foreground/55 outline-within sm:px-7 sm:pt-6 sm:pb-4"
        >
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <label htmlFor={BOX_ID} className="text-body font-semibold text-foreground">
              Type your own post
            </label>
            <span aria-hidden="true" className="text-body font-medium text-ink-secondary lg:hidden" data-numbers="">
              {text.trim() ? `Fits ${overview.fits} of ${overview.all.length} previews` : null}
            </span>
          </div>
          <textarea
            id={BOX_ID}
            ref={box}
            defaultValue={SAMPLE_POST}
            maxLength={DEMO_TEXT_MAX}
            rows={8}
            spellCheck
            autoComplete="off"
            placeholder="Write a post…"
            aria-describedby="demo-count demo-kept"
            onInput={(event) => act({ type: 'typed', text: event.currentTarget.value })}
            className="mt-2 block max-h-42 min-h-35 w-full resize-none overflow-y-auto bg-transparent text-title leading-7 text-foreground [field-sizing:content] placeholder:text-muted-foreground focus:outline-hidden sm:max-h-[60vh]"
          />
          <div className="mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t pt-3 text-body text-muted-foreground">
            <span id="demo-count" data-numbers="">{demoCountLine(text)}</span>
            {link === 'putWordsBack' || link === 'putOtherWordsBack' ? (
              <button type="button" onClick={() => act({ type: 'putWordsBack' }, true)} className={footLink}>
                {link === 'putOtherWordsBack' ? 'Put my other words back' : 'Put my words back'}
              </button>
            ) : link === 'putSampleBack' ? (
              <button type="button" onClick={() => act({ type: 'putSampleBack' }, true)} className={footLink}>
                Put the sample back
              </button>
            ) : (
              <span className="hidden lg:inline">{`${networks.length} network previews`}</span>
            )}
          </div>
        </div>
        <p id="demo-kept" className="mt-4 text-body text-muted-foreground">
          No account needed. Nothing you type here is sent or kept.
        </p>
        {activeSample ? (
          <p className="mt-4 text-body text-muted-foreground">
            The account-local sample times are shown above. Nothing was scheduled.
          </p>
        ) : canSchedule ? (
          <button
            type="button"
            ref={toggleSchedule}
            aria-expanded={scheduling}
            aria-controls={scheduling ? 'demo-schedule' : undefined}
            className={cn('mt-4 flex min-h-12 w-full items-center gap-3 rounded-2xl bg-card px-4 py-2 text-left text-lead font-semibold shadow-card ring-1 ring-input-edge/40', PRESSABLE)}
            onClick={() => {
              setScheduledPair(scheduling ? null : pairKey);
              setChosen(null);
              setReviewing(false);
              flow();
            }}
          >
            <CalendarClock aria-hidden="true" className="size-5 shrink-0" />
            {scheduling ? 'Hide schedule' : 'Try a schedule'}
            <ChevronDown aria-hidden="true" className={cn('ml-auto size-5 shrink-0', scheduling && 'rotate-180')} />
          </button>
        ) : (
          <p className="mt-4 text-body text-muted-foreground">
            Scheduling is unavailable for this pair. You can still preview the posts and check their limits.
          </p>
        )}
      </div>

      <div className="min-w-0 lg:pt-2">
        <h2 className="sr-only">Your post on each network</h2>
        <p className="text-promise font-bold text-foreground sm:text-statement">{overview.line}</p>
        {scheduleNote ? <p className="mt-2 text-body text-ink-secondary">{scheduleNote}</p> : null}
        {destinations && (
          <div role="group" aria-label="Selected network previews" className="mt-4 flex flex-wrap gap-2">
            {destinations.map((network) => {
              const name = networks.find((one) => one.network === network)?.name ?? network;
              return (
                <button
                  key={network}
                  type="button"
                  aria-pressed={network === shownFirst}
                  className={cn('inline-flex min-h-11 items-center gap-1.5 rounded-full bg-card px-3 text-body font-semibold ring-1 ring-input-edge/60 aria-pressed:bg-accent', PILL)}
                  onClick={() => choose(network)}
                >
                  {network === shownFirst && <Check aria-hidden="true" className="size-4" />}
                  {name}
                </button>
              );
            })}
          </div>
        )}
        {overview.over.length > 0 ? (
          <ul className="mt-4 flex flex-wrap gap-2" aria-label="Networks over a limit">
            {overview.over.slice(0, DEMO_PILLS).map((one) => (
              <li key={one.network}>
                <NotePill state={one} current={one.network === shownFirst} onPress={() => choose(one.network)} />
              </li>
            ))}
            {overview.over.length > DEMO_PILLS ? (
              <li>
                <button
                  type="button"
                  onClick={openList}
                  aria-controls="demo-all"
                  className={cn('inline-flex min-h-8 items-center rounded-full bg-card px-3 text-body font-semibold text-foreground shadow-card ring-1 ring-input-edge/60 pointer-coarse:min-h-11', PILL)}
                >
                  {/* The spoken name starts with the words shown (WCAG 2.5.3): "3 more networks over a limit". */}
                  {`${overview.over.length - DEMO_PILLS} more`}
                  <span className="sr-only">{` ${overview.over.length - DEMO_PILLS === 1 ? 'network' : 'networks'} over a limit`}</span>
                </button>
              </li>
            ) : null}
          </ul>
        ) : null}
        <div className="mt-4 rounded-2xl bg-card shadow-card ring-1 ring-input-edge/40">
          <button
            type="button"
            aria-expanded={open}
            aria-controls="demo-all"
            onClick={() => setOpen((was) => !was)}
            className={cn('flex min-h-12 w-full items-center gap-3 rounded-2xl px-4 text-left text-body aria-expanded:rounded-b-none', PRESSABLE)}
          >
            <span className="font-semibold text-foreground">{`See all ${overview.all.length} networks`}</span>
            <span className="flex-1 text-muted-foreground" data-numbers="">
              {demoFoldLine(overview)}
            </span>
            <span aria-hidden="true" className="font-semibold text-link underline underline-offset-4">
              {open ? 'Hide' : 'Show'}
            </span>
          </button>
          <div id="demo-all" hidden={!open} className="border-t px-4 pb-2">
            {overview.all.length > DEMO_SEARCH_FROM ? (
              <Input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.currentTarget.value)}
                placeholder="Find a network"
                aria-label="Find a network"
                autoComplete="off"
                className="mt-3 h-11 text-base md:text-base"
              />
            ) : null}
            <ul className="flex flex-col">
              {findNetworks(overview.all, query).map((one, index) => (
                <li key={one.network} className="border-b last:border-b-0">
                  <button
                    ref={index === 0 ? firstRow : undefined}
                    type="button"
                    aria-current={one.network === shownFirst ? 'true' : undefined}
                    onClick={() => choose(one.network)}
                    // The fill runs 8 px past the words on each side, to the card's own inset, with rounded ends.
                    className={cn('-mx-2 flex min-h-11 w-[calc(100%+1rem)] items-center gap-3 rounded-lg px-2 py-2 text-left text-body aria-[current=true]:font-semibold', PRESSABLE)}
                  >
                    <span aria-hidden="true" className={cn('size-2 shrink-0 rounded-full', DOT[one.note.tone])} />
                    <span className="font-semibold text-foreground">{one.name}</span>
                    <span className="flex-1 text-ink-secondary">{one.note.detail}</span>
                    {one.soon ? <span className="text-xs text-muted-foreground">Preview only</span> : null}
                    {one.network === shownFirst ? <Check aria-hidden="true" className="size-4 shrink-0 text-foreground" /> : null}
                  </button>
                </li>
              ))}
            </ul>
            {findNetworks(overview.all, query).length === 0 ? <p className="py-3 text-body text-muted-foreground">No network by that name.</p> : null}
          </div>
        </div>
        <ul className="mt-10 flex flex-col gap-8 lg:gap-10">
          {cardStates.map((one, index) => {
            const note = one.note;
            return (
              <li
                key={one.network}
                data-network={one.network}
                ref={(node) => {
                  cards.current[index] = node;
                }}
                className={cn('relative', index > 0 && 'hidden lg:block')}
              >
                {/* On a phone the note sits above its card and may wrap; from 640 px it hangs on the card's corner. */}
                <div className="mb-2 flex items-center justify-end gap-1.5 sm:absolute sm:-top-4 sm:right-4 sm:z-10 sm:mb-0">
                  {/* From 1024 px the preview label sits beside the note; narrower, under the card, where the pair has room. */}
                  {one.soon ? (
                    <Badge variant="secondary" className="hidden h-7 rounded-full bg-card text-(length:--text-xs) text-ink-secondary ring-1 ring-border lg:inline-flex">
                      Preview only
                    </Badge>
                  ) : null}
                  <span className="inline-flex min-h-8 items-center gap-2 rounded-full bg-card py-1 pr-3 pl-2.5 text-body font-semibold text-foreground shadow-card ring-1 ring-input-edge/60 sm:whitespace-nowrap">
                    <span aria-hidden="true" className={cn('size-2 shrink-0 rounded-full', DOT[note.tone])} />
                    {note.words}
                  </span>
                </div>
                <Preview
                  network={one.network}
                  item={{ key: one.network, network: one.network, account: SAMPLE_ACCOUNTS[one.network] ?? null, words: demoWords(one.network, previewText(one.network, text, versionPreviews)) }}
                  className="gap-3.5 rounded-2xl border-0 p-5 text-(length:--text-lead) leading-6 shadow-lift sm:p-6 sm:pt-7"
                />
                {one.soon || note.tone === 'over' || note.note ? (
                  <div className={cn('mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1.5 px-1 text-body text-ink-secondary', note.tone !== 'over' && !note.note && 'lg:hidden')}>
                    {one.soon ? (
                      <Badge variant="secondary" className="h-6 rounded-full lg:hidden bg-card text-(length:--text-xs) text-ink-secondary ring-1 ring-border">
                        Preview only
                      </Badge>
                    ) : null}
                    {note.note ? <span>{note.note}</span> : null}
                    {note.tone === 'over' ? <span>{overAdvice(one.network, note)}</span> : null}
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
        <p className="mt-8 text-xs text-muted-foreground lg:text-right">The preview cards use example accounts.</p>
      </div>

      {scheduling ? (
        <DemoSchedule
          onClose={() => {
            setScheduledPair(null);
            setReviewing(false);
            setChosen(null);
            toggleSchedule.current?.focus();
          }}
          posts={posts}
          time={time}
          onTime={setTime}
          reviewing={reviewing}
          onReview={setReviewing}
          onChoose={setChosen}
          onChange={(network, words, typed) => {
            if (typed) countTyped();
            changed.current = true;
            setChosen(network);
            setBoxState((current) => ({
              ...current,
              versions: changeVersion(current.versions, network, words, previewText(network, text, posts)),
            }));
            flow();
          }}
        />
      ) : null}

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

/** A network's note as a button: pressing it shows that network's card. */
function NotePill({ state, current, onPress }: { state: DemoState; current: boolean; onPress: () => void }) {
  return (
    <button
      type="button"
      aria-current={current ? 'true' : undefined}
      onClick={onPress}
      className={cn('inline-flex min-h-8 items-center gap-2 rounded-full bg-card py-1 pr-3 pl-2.5 text-left text-body font-semibold text-foreground shadow-card ring-1 ring-input-edge/60 pointer-coarse:min-h-11', PILL)}
    >
      <span aria-hidden="true" className={cn('size-2 shrink-0 rounded-full', DOT[state.note.tone])} />
      {state.note.words}
      {state.soon ? <span className="font-normal text-muted-foreground">· Preview only</span> : null}
      {current ? <Check aria-hidden="true" className="size-4 shrink-0" /> : null}
    </button>
  );
}

/** Each network drawn by its own preview, as in the app: X's link cut and @name, Mastodon's address. */
function Preview({ network, item, className }: { network: Network; item: PreviewItem; className?: string }) {
  const Own = previewFor(network);
  return <Own item={item} className={className} />;
}
