import { useLayoutEffect, useRef, useState } from 'react';
import { ArrowRight, CalendarClock } from 'lucide-react';
import { NetworkIcon } from '@/components/network-mark';
import { Button } from '@/components/ui/button';
import { DemoVenue } from './demo-venue';
import { DEMO_TEXT_MAX, demoTextLimitNotice } from '@/lib/site-demo';
import type { DemoVenueChange } from '@/lib/site-demo-venue';
import type { Network } from '@builtiz/connectors/rules';
import { SAMPLE_TIMES, type SchedulePost } from '@/lib/site-demo-schedule';

type Props = {
  posts: SchedulePost[];
  time: string;
  onClose: () => void;
  onTime: (time: string) => void;
  reviewing: boolean;
  onReview: (reviewing: boolean) => void;
  onChoose: (network: Network) => void;
  onChange: (network: Network, text: string | null, typed: boolean) => void;
  photoWalk: boolean;
  onVenueChange: (changes: readonly DemoVenueChange[], direction: 'apply' | 'undo') => void;
  initialEdit?: Network | null;
};

export function DemoSchedule({ onClose, posts, time, onTime, reviewing, onReview, onChoose, onChange, photoWalk, onVenueChange, initialEdit }: Props) {
  const [editing, setEditing] = useState<Network | null>(() => {
    if (reviewing || !initialEdit || !posts.some((post) => post.network === initialEdit)) return null;
    return initialEdit;
  });
  const title = useRef<HTMLHeadingElement>(null);
  // Focus on opening and explicit review steps before a quick Edit press can move the cursor.
  // Changing the shared words can also end review and must leave the keyboard in that field.
  const focusTitle = useRef(editing === null);
  useLayoutEffect(() => {
    if (!focusTitle.current) return;
    focusTitle.current = false;
    title.current?.focus({ preventScroll: true });
    title.current?.scrollIntoView({ block: 'start' });
  }, [reviewing]);
  const blocked = posts.some((post) => post.problem);
  function review(next: boolean) {
    setEditing(null);
    focusTitle.current = true;
    onReview(next);
  }
  return (
    <section id="demo-schedule" aria-labelledby="schedule-title" className="col-span-full min-w-0 rounded-panel bg-card px-4 py-5 shadow-card ring-1 ring-input-edge/30 sm:p-8">
      <div className="flex flex-wrap items-center justify-between gap-x-2">
        <h2 id="schedule-title" ref={title} tabIndex={-1} className="scroll-mt-24 text-step font-bold sm:text-statement">
          {reviewing ? 'Your posts' : 'Schedule preview'}
        </h2>
        <button type="button" onClick={onClose} className="min-h-11 rounded-sm px-2 text-body font-semibold text-link underline underline-offset-4">Close preview</button>
      </div>
      {reviewing ? (
        <>
          <p className="mt-2 flex items-center gap-2 text-lead font-semibold"><CalendarClock aria-hidden="true" className="size-5 shrink-0" />{`Friday at ${time} Pacific time.`}</p>
          <p className="mt-1 text-body text-ink-secondary">Preview only. Nothing was scheduled.</p>
        </>
      ) : (
        <p className="mt-1 text-lead text-ink-secondary">Choose a time for the selected networks. You can edit each post.</p>
      )}
      <ul className="mt-5 grid divide-y border-y lg:grid-flow-col lg:auto-cols-fr lg:divide-x lg:divide-y-0">
        {posts.map(({ network, name, text, previous, own, sample, note, problem }) => {
          const active = !reviewing && editing === network;
          const blank = !text.trim();
          const source = sample ? 'Written for this sample' : own ? 'Edited for this network' : 'Uses your main post';
          const button = `edit-${network}`;
          const finish = () => {
            setEditing(null);
            document.getElementById(button)?.focus();
          };
          return (
            <li key={network} className="min-w-0 py-3 lg:px-6 lg:py-5 lg:first:pl-0 lg:last:pr-0">
              <div className="flex flex-wrap items-center justify-between gap-x-2">
                <h3 className="flex items-center gap-2 text-lead font-semibold"><NetworkIcon network={network} className="size-5" />{name}</h3>
                {!reviewing ? (
                  <button
                    id={button}
                    type="button"
                    aria-expanded={active}
                    aria-label={active ? 'Done' : `Edit ${name} post`}
                    className="inline-flex min-h-11 items-center rounded-sm px-2 text-body font-semibold text-link underline underline-offset-4 hover:text-foreground"
                    onClick={() => {
                      if (active) return finish();
                      setEditing(network);
                      onChoose(network);
                    }}
                  >
                    {active ? 'Done' : 'Edit'}
                  </button>
                ) : !blank ? <CopyDemoPost name={name} text={text} /> : null}
              </div>
              {active ? (
                <textarea
                  autoFocus
                  autoComplete="off"
                  aria-label={`${name} post`}
                  aria-invalid={!!problem}
                  aria-describedby={`note-${network} limit-${network}`}
                  placeholder={`Write your ${name} post…`}
                  dir="auto"
                  spellCheck={false}
                  rows={4}
                  value={text}
                  maxLength={DEMO_TEXT_MAX}
                  onChange={(event) => onChange(network, event.currentTarget.value, true)}
                  onKeyDown={(event) => { if (event.key === 'Escape' && !event.nativeEvent.isComposing) finish(); }}
                  className="block w-full resize-y rounded-xl border border-input-edge p-3 text-base leading-6"
                />
              ) : !blank ? (
                <p dir="auto" className="mt-1 text-lead leading-6 whitespace-pre-wrap [overflow-wrap:anywhere]">{text}</p>
              ) : null}
              {active ? <p id={`limit-${network}`} role="status" className="text-body text-ink-secondary">{demoTextLimitNotice(text)}</p> : null}
              {!reviewing ? (
                <div className="mt-1 flex flex-wrap items-center justify-between gap-x-3 text-body">
                  <span id={`note-${network}`} className={problem ? 'font-medium text-not-posted-foreground' : 'text-ink-secondary'}>
                    {blank && !active ? `Edit to add a ${name} post.` : problem ?? (active ? note.detail : source)}
                  </span>
                  {active && (own || previous !== undefined) ? (
                    <button type="button" className="min-h-11 rounded-sm text-link underline underline-offset-4 hover:text-foreground" onClick={() => {
                      onChange(network, previous ?? null, false);
                    }}>{own ? 'Use main post' : 'Undo reset'}</button>
                  ) : null}
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
      {photoWalk ? (
        <div hidden={reviewing}>
          <DemoVenue posts={posts} onChange={onVenueChange} />
        </div>
      ) : null}
      {!reviewing ? (
        <div className="mt-4 flex flex-wrap items-center gap-3 text-lead font-semibold">
          <span>Friday, Pacific time</span>
          <select
            aria-label="Preview posting time in Pacific time"
            value={time}
            onChange={(event) => onTime(event.target.value)}
            className="h-11 max-w-full rounded-xl border border-input-edge bg-card px-3 text-base"
          >
            {SAMPLE_TIMES.map((value) => <option key={value}>{value}</option>)}
          </select>
        </div>
      ) : null}
      {!reviewing && blocked ? <p className="mt-3 text-body text-not-posted-foreground">Add any missing text and shorten any posts over their limit before reviewing.</p> : null}
      <Button type="button" variant="secondary" size="hero" disabled={!reviewing && blocked} className="mt-4 w-full px-4 transition-colors sm:w-auto" onClick={() => review(!reviewing)}>
        {reviewing ? 'Back to editing' : <>Review schedule <ArrowRight aria-hidden="true" /></>}
      </Button>
    </section>
  );
}

export function CopyDemoPost({ name, text }: { name: string; text: string }) {
  const [result, setResult] = useState<{ copied: boolean; value: string } | null>(null);
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setResult({ copied: true, value: text });
    } catch {
      setResult({ copied: false, value: text });
    }
  }
  return (
    <div>
      <button
        type="button"
        aria-label={`Copy post for ${name}`}
        className="min-h-11 rounded-sm px-2 text-body font-semibold text-link underline underline-offset-4 hover:text-foreground"
        onClick={() => void copy()}
      >
        Copy post
      </button>
      <p role="status" className="text-body text-ink-secondary">
        {result?.value !== text ? null : result.copied ? `${name} post copied.` : 'Select the post text to copy it.'}
      </p>
    </div>
  );
}
