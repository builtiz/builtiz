'use client';

import type { AttachedMedia, NetworkDetails } from '@builtiz/contracts';
import { isShort, YOUTUBE_TITLE_MAX, youtubeDetailsProblem, youtubeDetailsSentence } from '@builtiz/connectors/rules';
import { useEffect, useId, useRef, useState } from 'react';
import { Input } from '@/components/ui/input';
import { fieldOf, shownAsWrong, type DetailsField } from '../lib/details-fields';
import { OutLink } from './out-link';

type Details = NonNullable<NetworkDetails['youtube']>;

/** Who can watch, in YouTube's own words. */
export const WHO_CAN_WATCH = [
  { value: 'public', label: 'Public: anyone can find it' },
  { value: 'unlisted', label: 'Unlisted: only people with the link' },
  { value: 'private', label: 'Private: only you' },
] as const;

/**
 * YouTube's own fields, in its tab under the words: the video's title, who can watch it, made for kids and made with
 * AI. YouTube asks for all but the last before it takes a video, so each says so until it is chosen; the words above
 * are the video's description. An upright video of 3 minutes or less posts as a Short, said here so it is no surprise.
 * Every video form people know shows a cover; Builtiz sets none yet, so the tab says YouTube picks it.
 *
 * What stops Schedule is said under the field it is about, tied to it for screen readers (`aria-describedby`), so
 * it is read once, when the field has the keyboard. `ask` changes when Schedule is refused for these choices or the
 * person pressed "Choose": the keyboard goes to that field, and an answer not given yet turns red.
 */
export function YoutubeFields({
  details,
  video,
  ask = 0,
  onAsked,
  onNothingToFix,
  stillAsked,
  onChange,
}: {
  details: Details;
  video: AttachedMedia | undefined;
  /** Changes when the keyboard is to go to the field that stops Schedule. */
  ask?: number;
  /** The request was taken: a tab opened again later does not take it twice. */
  onAsked?: () => void;
  /** The request found nothing left to fix (fixed meanwhile): the keyboard goes back to Schedule. */
  onNothingToFix?: () => void;
  /** False once the person has moved the keyboard elsewhere since the request: it is then dropped, never acted on. */
  stillAsked?: () => boolean;
  onChange: (next: Details) => void;
}) {
  const ids = useId();
  const title = details.videoTitle ?? '';
  const length = [...title].length;
  const problem = youtubeDetailsProblem(details);
  const set = (patch: Partial<Details>) => onChange({ ...details, ...patch });
  const short = video && video.width && video.height ? isShort({ width: video.width, height: video.height, durationMs: video.durationMs ?? null }) : false;

  const [asked, setAsked] = useState(false);
  const fields = useRef<Partial<Record<DetailsField, HTMLElement | null>>>({});
  const handled = useRef(0);
  useEffect(() => {
    if (ask === 0 || ask === handled.current) return;
    handled.current = ask;
    setAsked(true);
    onAsked?.();
    if (stillAsked && !stillAsked()) return;
    const now = youtubeDetailsProblem(details);
    if (now) focusField(fields.current[fieldOf({ network: 'youtube', problem: now })]);
    else onNothingToFix?.();
    // Once per request; `details` is read as it is at that moment.
  }, [ask, details, onAsked, stillAsked, onNothingToFix]);

  const at = problem ? fieldOf({ network: 'youtube', problem }) : null;
  const wrong = problem !== null && shownAsWrong(problem, asked);
  const problemId = `${ids}-problem`;
  const line = problem ? (
    <p id={problemId} className={`text-xs ${wrong ? 'text-not-posted-foreground' : 'text-muted-foreground'}`}>
      {youtubeDetailsSentence(problem).reason}
    </p>
  ) : null;
  const about = (field: DetailsField) => (at === field ? { 'aria-invalid': wrong || undefined, describedBy: problemId } : { 'aria-invalid': undefined, describedBy: null });
  const radio = 'flex w-fit cursor-pointer items-center gap-2 rounded-md text-body pointer-coarse:min-h-11';

  return (
    <div className="mt-5 flex flex-col gap-4 border-t pt-4" aria-label="YouTube details" role="group">
      <div className="flex flex-col gap-1.5">
        <div className="flex items-baseline justify-between gap-3">
          <label htmlFor={`${ids}-title`} className="text-body font-semibold">
            Title
          </label>
          <span id={`${ids}-count`} className={length > YOUTUBE_TITLE_MAX ? 'text-xs text-not-posted-foreground tabular-nums' : 'text-xs text-muted-foreground tabular-nums'}>{`${length} of ${YOUTUBE_TITLE_MAX}`}</span>
        </div>
        {/* Room past YouTube's 100 to see the count go over, never past the 200 the API saves: a long paste is cut here
            rather than refusing every save of the draft. */}
        <Input
          id={`${ids}-title`}
          ref={(node) => {
            fields.current.title = node;
          }}
          value={title}
          maxLength={YOUTUBE_TITLE_MAX * 2}
          placeholder="What the video is about"
          onChange={(event) => set({ videoTitle: event.target.value })}
          aria-required="true"
          aria-invalid={about('title')['aria-invalid']}
          aria-describedby={[about('title').describedBy, `${ids}-count`, `${ids}-about`].filter(Boolean).join(' ')}
        />
        {at === 'title' ? line : null}
        <p id={`${ids}-about`} className="text-xs text-muted-foreground">
          {"The words above are the video's description."}
        </p>
      </div>

      <div className="flex flex-col gap-1.5">
        <span id={`${ids}-who-label`} className="text-body font-semibold">
          Who can watch
        </span>
        <div
          role="radiogroup"
          ref={(node) => {
            fields.current.visibility = node;
          }}
          aria-labelledby={`${ids}-who-label`}
          aria-required="true"
          aria-invalid={about('visibility')['aria-invalid']}
          aria-describedby={about('visibility').describedBy ?? undefined}
          className="flex flex-col gap-y-1"
        >
          {WHO_CAN_WATCH.map((one) => (
            <label key={one.value} className={radio}>
              <input type="radio" name={`${ids}-who`} value={one.value} className="size-4 accent-foreground" checked={details.visibility === one.value} onChange={() => set({ visibility: one.value })} />
              {one.label}
            </label>
          ))}
        </div>
        {at === 'visibility' ? line : null}
      </div>

      <div className="flex flex-col gap-1.5">
        <span id={`${ids}-kids-label`} className="text-body font-semibold">
          Made for kids?
        </span>
        <p id={`${ids}-kids-about`} className="text-xs text-muted-foreground">
          YouTube asks this of every video. Made for kids turns off comments and some features.
        </p>
        <div
          role="radiogroup"
          ref={(node) => {
            fields.current.kids = node;
          }}
          aria-labelledby={`${ids}-kids-label`}
          aria-required="true"
          aria-invalid={about('kids')['aria-invalid']}
          aria-describedby={[about('kids').describedBy, `${ids}-kids-about`].filter(Boolean).join(' ')}
          className="flex flex-wrap gap-x-6 gap-y-1"
        >
          {[
            { value: false, label: 'No, not made for kids' },
            { value: true, label: 'Yes, made for kids' },
          ].map((one) => (
            <label key={String(one.value)} className={radio}>
              <input type="radio" name={`${ids}-kids`} className="size-4 accent-foreground" checked={details.madeForKids === one.value} onChange={() => set({ madeForKids: one.value })} />
              {one.label}
            </label>
          ))}
        </div>
        {at === 'kids' ? line : null}
      </div>

      <label className="flex w-fit min-w-0 cursor-pointer items-start gap-3 rounded-md pointer-coarse:min-h-11">
        <input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-foreground" checked={details.madeWithAi === true} onChange={(event) => set({ madeWithAi: event.target.checked })} />
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="text-body font-semibold">Made with AI</span>
          <span className="text-xs text-muted-foreground">Tick it when the video shows realistic people, places or events that were made or changed with AI. YouTube labels it.</span>
        </span>
      </label>

      <p className="text-xs text-muted-foreground">YouTube picks the cover from the video. You can change it later in YouTube Studio.</p>
      {short ? <p className="text-xs text-muted-foreground">This video is upright and 3 minutes or shorter, so it posts as a Short.</p> : null}
      {/* YouTube's Developer Policies, III.A.1: the app shows a link to YouTube's terms where it uploads (14 Dec 2026). */}
      <p className="text-xs text-muted-foreground">
        {'When you post to YouTube, you agree to the '}
        <OutLink href="https://www.youtube.com/t/terms">YouTube Terms of Service</OutLink>.
      </p>
    </div>
  );
}

/**
 * Puts the keyboard on a field: a text field, or the chosen radio of a set (else its first), as Tab would. Scrolled
 * into view above the bar at the foot (the page's `scroll-padding-bottom`).
 */
export function focusField(field: HTMLElement | null | undefined): void {
  if (!field) return;
  const target = field.matches('input, textarea, button, select') ? field : (field.querySelector<HTMLElement>('input:checked:not(:disabled)') ?? field.querySelector<HTMLElement>('input:not(:disabled)') ?? field);
  // A set with no choice that can take the keyboard: its box takes it, reached by the page only, never by Tab.
  if (target === field && field.tabIndex < 0 && !field.hasAttribute('tabindex')) field.tabIndex = -1;
  // Shown as a keyboard's focus even after a click on Schedule, so the eye finds the field too (FocusOptions has no
  // `focusVisible` in TypeScript's types yet; browsers without it ignore it).
  target.focus({ focusVisible: true } as FocusOptions);
}
