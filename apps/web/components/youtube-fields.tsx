'use client';

import type { AttachedMedia, NetworkDetails } from '@builtiz/contracts';
import { isShort, YOUTUBE_TITLE_MAX, youtubeDetailsProblem, youtubeDetailsSentence } from '@builtiz/connectors/rules';
import { useId } from 'react';
import { Input } from '@/components/ui/input';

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
 */
export function YoutubeFields({ details, video, onChange }: { details: Details; video: AttachedMedia | undefined; onChange: (next: Details) => void }) {
  const ids = useId();
  const title = details.videoTitle ?? '';
  const length = [...title].length;
  const problem = youtubeDetailsProblem(details);
  const set = (patch: Partial<Details>) => onChange({ ...details, ...patch });
  const short = video && video.width && video.height ? isShort({ width: video.width, height: video.height, durationMs: video.durationMs ?? null }) : false;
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
        <Input id={`${ids}-title`} value={title} maxLength={YOUTUBE_TITLE_MAX * 2} placeholder="What the video is about" onChange={(event) => set({ videoTitle: event.target.value })} aria-describedby={`${ids}-count ${ids}-about`} />
        <p id={`${ids}-about`} className="text-xs text-muted-foreground">
          {"The words above are the video's description."}
        </p>
      </div>

      <fieldset className="flex flex-col gap-1.5">
        <legend className="text-body font-semibold">Who can watch</legend>
        <div className="flex flex-col gap-y-1">
          {WHO_CAN_WATCH.map((one) => (
            <label key={one.value} className="flex cursor-pointer items-center gap-2 text-body pointer-coarse:min-h-11 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring rounded-md">
              <input type="radio" name={`${ids}-who`} value={one.value} className="size-4 accent-foreground outline-none" checked={details.visibility === one.value} onChange={() => set({ visibility: one.value })} />
              {one.label}
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset className="flex flex-col gap-1.5">
        <legend className="text-body font-semibold">Made for kids?</legend>
        <p className="text-xs text-muted-foreground">YouTube asks this of every video. Made for kids turns off comments and some features.</p>
        <div className="flex flex-wrap gap-x-6 gap-y-1">
          {[
            { value: false, label: 'No, not made for kids' },
            { value: true, label: 'Yes, made for kids' },
          ].map((one) => (
            <label key={String(one.value)} className="flex cursor-pointer items-center gap-2 text-body pointer-coarse:min-h-11 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring rounded-md">
              <input type="radio" name={`${ids}-kids`} className="size-4 accent-foreground outline-none" checked={details.madeForKids === one.value} onChange={() => set({ madeForKids: one.value })} />
              {one.label}
            </label>
          ))}
        </div>
      </fieldset>

      <label className="flex min-w-0 cursor-pointer items-start gap-3 rounded-md pointer-coarse:min-h-11 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring">
        <input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-foreground outline-none" checked={details.madeWithAi === true} onChange={(event) => set({ madeWithAi: event.target.checked })} />
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="text-body font-semibold">Made with AI</span>
          <span className="text-xs text-muted-foreground">Tick it when the video shows realistic people, places or events that were made or changed with AI. YouTube labels it.</span>
        </span>
      </label>

      <p className="text-xs text-muted-foreground">YouTube picks the cover from the video. You can change it later in YouTube Studio.</p>
      {short ? <p className="text-xs text-muted-foreground">This video is upright and 3 minutes or shorter, so it posts as a Short.</p> : null}
      {problem ? <p className="text-xs text-muted-foreground">{youtubeDetailsSentence(problem).reason}</p> : null}
      {/* YouTube's Developer Policies, III.A.1: the app shows a link to YouTube's terms where it uploads (14 Dec 2026). */}
      <p className="text-xs text-muted-foreground">
        {'When you post to YouTube, you agree to the '}
        <a href="https://www.youtube.com/t/terms" target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">
          YouTube Terms of Service
        </a>
        .
      </p>
    </div>
  );
}
