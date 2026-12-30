'use client';

import { cn } from '@/lib/utils';
import { useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { CalendarClock, Check, ChevronDown } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DemoSchedule, CopyDemoPost } from './demo-schedule';
import Link from 'next/link';
import { applyDemoVenueChange } from '@/lib/site-demo-venue';
import { DemoHeader, DemoDestinations } from './demo-destinations';
import { changeVersion, previewText, SAMPLE_TIMES, schedulePosts, canPreviewSchedule } from '@/lib/site-demo-schedule';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { previewFor, type PreviewItem } from '@/components/previews';
import type { Network } from '@builtiz/connectors/rules';
import { SITE_EVENTS, siteEvent } from '@/lib/site-analytics';
import { DEMO_BOX_START, DEMO_MOMENTS, demoBox, demoBoxFromEarly, demoBoxLink, isSampleText, type DemoBoxAction, DEMO_PILLS, DEMO_SEARCH_FROM, DEMO_TEXT_MAX, demoCountLine, demoFoldLine, demoNetworks, demoOverview, demoStates, demoSummary, demoTextLimitNotice, demoWords, findNetworks, overAdvice, SAMPLE_ACCOUNTS, SAMPLE_POST, typedEarly, type DemoState, type NoteTone } from '@/lib/site-demo';

/** How long typing rests before the notes are read to a screen reader. */
const SAY_AFTER_MS = 800;

/** The dot beside a note: the state's own colour; the words carry the meaning. */
const DOT: Record<NoteTone, string> = {
  fits: 'bg-posted-foreground',
  folds: 'bg-scheduled-foreground',
  over: 'bg-not-posted-foreground',
};

function sampleAccount(network: Network, shared: string) {
  if (network === 'discord' && shared === DEMO_MOMENTS.find((sample) => sample.id === 'workshop')?.text) {
    return { name: '#mentors', handle: '', avatarUrl: null };
  }
  if (network === 'linkedin') return { name: 'Maya Chen', handle: '', avatarUrl: null };
  if (shared === SAMPLE_POST && network === 'discord') return { name: '#crew · City Walks', handle: '', avatarUrl: null };
  return SAMPLE_ACCOUNTS[network] ?? null;
}

const BOX_ID = 'demo-post';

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
 * while pressed. The chosen pill keeps its tick when the pointer moves away.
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
  const destinations = useContext(DemoDestinations);
  const header = useContext(DemoHeader);
  const [engaged, setEngaged] = useState(false);
  const [firstEdit, setFirstEdit] = useState<Network | null>(null);
  // Pair identity ignores order: choosing the same two destinations in the other order keeps the open preview.
  const pairKey = destinations ? [...destinations].sort().join(',') : '';
  const [scheduledPair, setScheduledPair] = useState<string | null>(null);
  const canSchedule = canPreviewSchedule(destinations ?? undefined);
  const scheduling = canSchedule && scheduledPair === pairKey;
  const [time, setTime] = useState<string>(SAMPLE_TIMES[0]);
  const toggleSchedule = useRef<HTMLButtonElement>(null);
  const [reviewing, setReviewing] = useState(false);
  const posts = schedulePosts(text, versions, destinations ?? undefined);
  const example = DEMO_MOMENTS.find((moment) => moment.text === text);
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
  const states = demoStates(text, networks, posts);
  const overview = demoOverview(states);
  const scheduleNote = scheduling && overview.over.length > 0 && posts.length > 0 && posts.every((post) => !post.problem)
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
  // `focus`: the links under the box put the cursor back in it; choosing an example leaves it, so a phone's keyboard does not
  // open over the cards.
  const act = (action: DemoBoxAction, focus = false) => {
    const next = demoBox(destinations ? { ...boxState, pair: destinations } : boxState, action);
    if (action.type === 'moment' || action.type === 'putSampleBack') {
      const pair = DEMO_MOMENTS.find((item) => item.text === next.text)?.pair;
      if (pair) header?.pickPair(...pair);
    } else if (action.type === 'putWordsBack' && next.pair) {
      header?.pickPair(...next.pair);
    }
    if (action.type !== 'typed' && box.current) box.current.value = next.text;
    setEngaged(true);
    if (action.type === 'typed') countTyped();
    changed.current = true;
    setReviewing(false);
    setBoxState(next);
    flow();
    if (focus) box.current?.focus();
  };
  const link = demoBoxLink(boxState);

  // Ink under the pointer and while pressed, as a link in a sentence (`TEXT_LINK`).
  const footLink = 'inline-flex min-h-8 items-center rounded-sm font-medium text-link underline underline-offset-4 transition-colors duration-150 hover:text-foreground active:text-foreground pointer-coarse:min-h-11';

  return (
    <div ref={stage} className="relative grid grid-cols-[minmax(0,1fr)] items-start gap-x-14 gap-y-3 sm:gap-y-4 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1fr)] lg:grid-rows-[auto_1fr] xl:gap-x-20">
      <div className="flex min-w-0 flex-col">
        {header?.intro ?? intro}
        <div
          ref={writeCard}
          data-editor-input=""
          className="mt-2 rounded-panel bg-card px-4 pt-3 pb-1 sm:mt-3 shadow-write ring-[1.5px] ring-foreground/55 outline-within sm:px-6 sm:pt-5 sm:pb-3"
        >
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <label htmlFor={BOX_ID} className="text-body font-semibold text-foreground">
              Type your own post
            </label>
            <span aria-hidden="true" className="text-body font-medium text-ink-secondary lg:hidden" data-numbers={engaged ? "" : undefined}>
              {text.trim() ? `Fits ${overview.fits} of ${overview.all.length} previews` : null}
            </span>
          </div>
          <textarea
            id={BOX_ID}
            ref={box}
            defaultValue={SAMPLE_POST}
            maxLength={DEMO_TEXT_MAX}
            dir="auto"
            onFocus={() => setEngaged(true)}
            rows={3}
            spellCheck
            autoComplete="off"
            placeholder="Write a post…"
            aria-describedby="demo-count demo-kept"
            onInput={(event) => act({ type: 'typed', text: event.currentTarget.value })}
            className="mt-2 block max-h-42 min-h-20 w-full resize-none overflow-y-auto bg-transparent text-title leading-6 text-foreground sm:leading-7 [field-sizing:content] placeholder:text-muted-foreground focus:outline-hidden sm:max-h-[60vh]"
          />
          <div className="mt-2 flex flex-wrap items-center justify-between gap-x-2 border-t text-body text-muted-foreground">
            <span id="demo-count" data-numbers={engaged ? "" : undefined}>{demoCountLine(text)}</span>
            <label className="relative inline-flex min-h-11 items-center gap-1 text-ink-secondary">
              {example && <span aria-hidden="true" className="hidden min-[22rem]:inline">Example</span>}
              <select
                aria-label="Example post"
                value={example?.id ?? ''}
                onChange={(event) => {
                  const moment = DEMO_MOMENTS.find((item) => item.id === event.currentTarget.value);
                  if (moment) act({ type: 'moment', moment });
                }}
                className="min-h-11 cursor-pointer appearance-none rounded-lg bg-transparent pl-2 pr-7 text-base font-semibold text-foreground hover:bg-secondary"
              >
                {!example && <option value="" disabled>Examples</option>}
                {DEMO_MOMENTS.map((moment) => (
                  <option key={moment.id} value={moment.id}>{moment.label}</option>
                ))}
              </select>
              <ChevronDown aria-hidden="true" className="pointer-events-none absolute right-1 size-4" />
            </label>
            {link === 'putWordsBack' || link === 'putOtherWordsBack' ? (
              <button type="button" onClick={() => act({ type: 'putWordsBack' }, true)} className={footLink}>
                {link === 'putOtherWordsBack' ? 'Put my other words back' : 'Put my words back'}
              </button>
            ) : link === 'putSampleBack' ? (
              <button type="button" onClick={() => act({ type: 'putSampleBack' }, true)} className={footLink}>
                Put the sample back
              </button>
            ) : null}
          </div>
        </div>
        <p data-editor-only="" id="demo-kept" className="mt-2 text-sm leading-5 text-ink-secondary sm:text-body sm:leading-normal">
          Simulation only. Nothing is saved, scheduled or posted.
          {example && canSchedule ? ' Typing here replaces both samples.' : null}
        </p>
      </div>

      <div className="min-w-0 rounded-panel bg-card p-3 shadow-lift ring-1 ring-input-edge/30 sm:p-6 lg:col-start-2 lg:row-span-2 lg:row-start-1">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-step font-bold">Compare previews</h2>
          {header?.pickers}
        </div>
        {cardStates.some((card) => card.network === 'x') && (
          <p className="mt-2 text-body">
            Posting to X requires a paid plan. {header?.paidAvailable ? null : 'Paid plans aren’t available yet. '}
            <Link className="text-link underline" href="/pricing" target="_blank" rel="noopener">See pricing<span className="sr-only"> (opens in a new tab)</span></Link>
          </p>
        )}
        {cardStates.some((card) => card.network === 'mastodon') && (
          <p className="mt-2 text-body">This preview uses 500 characters. Your Mastodon account may have a different limit.</p>
        )}
        {cardStates.some((card) => card.network === 'telegram') && (
          <p className="mt-2 text-body"><Link className="text-link underline" href="/networks/telegram" target="_blank" rel="noopener">See Telegram setup and posting permissions<span className="sr-only"> (opens in a new tab)</span></Link></p>
        )}
        {/* The compact count in the editor is visual only. Keep this summary available to screen readers. */}
        <p className={cn('text-body font-medium text-ink-secondary', overview.fits === overview.all.length ? 'sr-only lg:not-sr-only lg:mt-2' : 'mt-2')}>
          {overview.line}
        </p>
        {scheduleNote ? <p className="mt-2 text-body text-ink-secondary">{scheduleNote}</p> : null}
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
        <ul className="mt-2 flex flex-col gap-4 sm:mt-3">
          {cardStates.map((one, index) => {
            const note = one.note;
            const version = previewText(one.network, text, posts);
            const audience = posts.find((post) => post.network === one.network)?.audience;
            return (
              <li
                key={one.network}
                data-network={one.network}
                ref={(node) => {
                  cards.current[index] = node;
                }}
                className="relative flex min-w-0 flex-col border-t pt-2"
              >
                <Preview
                  network={one.network}
                  item={{ key: one.network, network: one.network, account: sampleAccount(one.network, text), words: demoWords(one.network, version) }}
                  className="gap-2 rounded-xl border-0 bg-secondary/50 p-3 text-base leading-6 shadow-none sm:p-4"
                  extra={one.network === 'linkedin' ? <span className="text-body text-ink-secondary">Personal profile</span> : undefined}
                />
                <div className="flex flex-wrap items-center justify-between gap-x-1 text-sm sm:order-first">
                  <div className="flex min-h-10 flex-wrap items-center gap-x-2">
                    <span className={cn('size-2 shrink-0 rounded-full', DOT[note.tone])} />
                    {!one.soon ? (
                      <Link href={'/networks/' + one.network} target="_blank" rel="noopener" className="inline-flex min-h-11 items-center gap-1 font-semibold hover:underline">
                        {one.name} guide <span aria-hidden="true">↗</span><span className="sr-only"> (opens in a new tab)</span>
                      </Link>
                    ) : <strong>{one.name}</strong>}
                    <span className="hidden text-ink-secondary sm:inline">{note.detail}</span>
                  </div>
                  {destinations?.includes(one.network) && canSchedule && !scheduling ? (
                    <div className="flex items-center gap-1">
                      {version.trim() ? <CopyDemoPost name={one.name} text={version} /> : null}
                      <button
                        type="button"
                        aria-label={'Edit ' + one.name + ' version'}
                        className="min-h-11 px-2 font-semibold text-link underline underline-offset-4 hover:text-foreground"
                        onClick={() => {
                          setFirstEdit(one.network);
                          setScheduledPair(pairKey);
                          setChosen(one.network);
                          setReviewing(false);
                        }}
                      >
                        Edit
                      </button>
                    </div>
                  ) : null}
                </div>
                <p className="mb-2 text-body text-ink-secondary sm:hidden">{note.detail}</p>
                {audience ? <p className="mt-2 text-body text-ink-secondary">Sample audience: {audience}</p> : null}
                {one.network === 'discord' && (
                  <p className="mt-2 text-body text-ink-secondary">Connecting Discord requires Manage Server permission.</p>
                )}
                {one.soon || note.tone === 'over' || note.note ? (
                  <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1.5 px-1 text-body text-ink-secondary">
                    {one.soon ? (
                      <Badge variant="secondary" className="h-6 rounded-full bg-card text-(length:--text-xs) text-ink-secondary ring-1 ring-border">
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
        {canSchedule ? <p data-editor-only="" className="mt-2 text-body text-ink-secondary">Edit each version without AI.</p> : null}
        <div data-editor-only="" className="mt-4 rounded-2xl bg-card shadow-card ring-1 ring-input-edge/40">
          <button
            type="button"
            aria-expanded={open}
            aria-controls="demo-all"
            onClick={() => setOpen((was) => !was)}
            className={cn('flex min-h-12 w-full items-center gap-3 rounded-2xl px-4 text-left text-body aria-expanded:rounded-b-none', PRESSABLE)}
          >
            <span className="font-semibold text-foreground">{`See all ${overview.all.length} networks`}</span>
            <span className="flex-1 text-muted-foreground" data-numbers={engaged ? "" : undefined}>
              {overview.over.length > 0 ? demoFoldLine(overview) : null}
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
        <p className="mt-3 text-xs text-muted-foreground">
          The preview cards use example accounts. {example ? 'Only samples have prewritten versions.' : null}
          {!example && canSchedule && !scheduling && !Object.keys(versions).length ? 'Choose Edit to change one version at a time.' : null}
        </p>
      </div>

      <div className="min-w-0 lg:col-start-1 lg:row-start-2">
        {/* Keep the same node for the site bar's intersection observer when a preview-only pair changes. */}
        <div hidden={!canSchedule}>
          <Button
            size="hero"
            type="button"
            ref={toggleSchedule}
            aria-expanded={scheduling}
            aria-controls={scheduling ? 'demo-schedule' : undefined}
            data-main=""
            className="w-full gap-3 lg:w-fit"
            onClick={() => {
              setFirstEdit(null);
              setScheduledPair(scheduling ? null : pairKey);
              setChosen(null);
              setReviewing(false);
              flow();
            }}
          >
            <CalendarClock aria-hidden="true" className="size-5 shrink-0" />
            {scheduling ? 'Hide schedule' : 'Try a schedule'}
            <ChevronDown aria-hidden="true" className={cn('ml-auto size-5 shrink-0', scheduling && 'rotate-180')} />
          </Button>
        </div>
        <p className="mt-3 text-body text-ink-secondary">
          <Link href="/use-cases" target="_blank" rel="noopener" className={footLink}>Explore six more examples<span className="sr-only"> (opens in a new tab)</span></Link>
        </p>
        {!canSchedule && (
          <p className="text-body text-muted-foreground">
            Scheduling is unavailable for this pair. You can still preview the posts and check their limits.
          </p>
        )}
      </div>

      {scheduling ? (
        <DemoSchedule
          initialEdit={firstEdit}
          photoWalk={text === SAMPLE_POST}
          onVenueChange={(changes, direction) => setBoxState((current) => applyDemoVenueChange(current, changes, direction))}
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
function Preview({ network, item, className, extra }: { network: Network; item: PreviewItem; className?: string; extra?: ReactNode }) {
  const Own = previewFor(network);
  return <Own item={item} className={className} extra={extra} />;
}
