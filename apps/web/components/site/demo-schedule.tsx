import { useContext, useId, useLayoutEffect, useRef, useState } from 'react';
import { AlertCircle, ArrowRight, CalendarClock } from 'lucide-react';
import { NetworkIcon } from '@/components/network-mark';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { DemoHeader } from './demo-destinations';
import { DemoVenue } from './demo-venue';
import { SampleResults } from './sample-results';
import { DEMO_TEXT_MAX, demoTextLimitNotice, type DemoVersion } from '@/lib/site-demo';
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
  onChange: (network: Network, text: DemoVersion | null, typed: boolean) => void;
  photoWalk: boolean;
  onVenueChange: (changes: readonly DemoVenueChange[], direction: 'apply' | 'undo') => void;
  initialEdit?: Network | null;
  reviewTarget?: { network: Network } | null;
  onReviewTargetHandled?: () => void;
  accountLabels?: Partial<Record<Network, string>>;
};

export function DemoSchedule({ onClose, posts, time, onTime, reviewing, onReview, onChoose, onChange, photoWalk, onVenueChange, initialEdit, reviewTarget, onReviewTargetHandled, accountLabels }: Props) {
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
  useLayoutEffect(() => {
    if (reviewing || !reviewTarget) return;
    const target = document.getElementById(`review-${reviewTarget.network}`);
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: 'start' });
    onReviewTargetHandled?.();
  }, [reviewing, reviewTarget, onReviewTargetHandled]);
  const textProblem = posts.some((post) => post.problem);
  const needsReview = posts.some((post) => post.needsReview);
  const blocked = textProblem || needsReview;
  function review(next: boolean) {
    if (next && blocked) return;
    setEditing(null);
    focusTitle.current = true;
    onReview(next);
  }
  return (
    <section id="demo-schedule" aria-labelledby="schedule-title" className="col-span-full min-w-0 rounded-panel bg-card px-4 py-5 shadow-card ring-1 ring-input-edge/30 sm:p-8">
      <div className="flex flex-wrap items-center justify-between gap-x-2">
        <h2 id="schedule-title" ref={title} tabIndex={-1} className="scroll-mt-3 text-step font-bold sm:text-statement">
          {reviewing ? 'Your posts' : 'Schedule preview'}
        </h2>
        <button type="button" onClick={onClose} className="min-h-11 rounded-sm px-2 text-body font-semibold text-link underline underline-offset-4">Close preview</button>
      </div>
      <p className="mt-1 text-lead text-ink-secondary">
        {reviewing ? 'Preview only. Nothing was scheduled.' : 'Edit each version and choose a time. Nothing will be sent.'}
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-input-edge/30 bg-secondary/60 px-3 py-2.5 sm:justify-between sm:px-4">
        <div className="flex flex-wrap items-center gap-2">
          <CalendarClock aria-hidden="true" className="size-5 shrink-0 text-scheduled-foreground" />
          <div>
            <p className="text-body font-semibold">Sample send time</p>
            {reviewing ? (
              <p className="text-lead font-semibold">{`Friday at ${time} Pacific time.`}</p>
            ) : <p className="text-body text-ink-secondary">Friday, Pacific time</p>}
          </div>
          {!reviewing ? (
            <select
              aria-label="Preview posting time in Pacific time"
              value={time}
              onChange={(event) => onTime(event.target.value)}
              className="h-11 max-w-full rounded-xl border border-input-edge bg-card px-3 text-base"
            >
              {SAMPLE_TIMES.map((value) => <option key={value}>{value}</option>)}
            </select>
          ) : null}
        </div>
        <p className="text-body text-ink-secondary">One update to {posts.length} accounts counts as {posts.length} posts.</p>
      </div>
      {reviewing && posts[0] && posts[1] ? <SampleResults key={posts[0].network + posts[1].network} first={posts[0]} second={posts[1]} accountLabels={accountLabels} /> : null}
      <ul className="mt-4 grid gap-3 lg:grid-cols-2">
        {posts.map(({ network, name, text, previous, own, sample, note, problem, needsReview, audience }) => {
          const active = !reviewing && editing === network;
          const blank = !text.trim();
          const source = needsReview ? 'Main post changed' : sample ? 'Written for this sample' : own ? 'Edited for this network' : 'Uses your main post';
          const button = `edit-${network}`;
          const finish = () => {
            setEditing(null);
            document.getElementById(button)?.focus();
          };
          return (
            <li key={network} className={cn('min-w-0 rounded-xl border border-input-edge/30 bg-card p-3 sm:p-4', needsReview && 'border-needs-you-mark/60 bg-needs-you/25')}>
              <div className="flex flex-wrap items-center justify-between gap-x-2">
                <div className="flex min-w-0 flex-1 items-center gap-2">
                  <NetworkIcon network={network} className="size-6 shrink-0" />
                  <div className="min-w-0">
                    <h3 className="text-lead font-semibold">{name}</h3>
                    {accountLabels?.[network] || audience ? (
                      <p className="text-body text-ink-secondary [overflow-wrap:anywhere]">{accountLabels?.[network] ?? audience}</p>
                    ) : null}
                  </div>
                </div>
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
                  aria-describedby={`note-${network} limit-${network}${needsReview ? ` review-${network}` : ''}`}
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
                  {active && !needsReview && (own || previous !== undefined) ? (
                    <button type="button" className="min-h-11 rounded-sm text-link underline underline-offset-4 hover:text-foreground" onClick={() => {
                      onChange(network, own ? null : previous ?? null, false);
                    }}>{own ? 'Use main post' : 'Undo reset'}</button>
                  ) : null}
                </div>
              ) : null}
              {!reviewing && needsReview ? (
                <div className="mt-3 rounded-xl border border-needs-you-mark/60 bg-needs-you p-3 text-needs-you-foreground">
                  <p id={`review-${network}`} tabIndex={-1} className="flex scroll-mt-3 items-start gap-2 rounded-sm text-body font-semibold">
                    <AlertCircle aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
                    Your main post changed. Check the details in your {name} version.
                  </p>
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <Button type="button" variant="outline" className="min-h-11" onClick={() => {
                      document.getElementById(button)?.focus();
                      onChange(network, text, false);
                    }}>Keep my version</Button>
                    <Button type="button" variant="outline" className="min-h-11" onClick={() => {
                      document.getElementById(button)?.focus();
                      setEditing(network);
                      onChoose(network);
                      onChange(network, null, false);
                    }}>Use main post</Button>
                  </div>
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
      {!reviewing && textProblem ? <p className="mt-3 text-body text-not-posted-foreground">Add any missing text and shorten any posts over their limit before reviewing.</p> : null}
      {!reviewing && needsReview ? <p role="status" className="mt-3 text-body text-not-posted-foreground">Check the edited versions before reviewing this schedule.</p> : null}
      <Button type="button" variant={reviewing ? "secondary" : "default"} data-main={reviewing || blocked ? undefined : ""} size="hero" disabled={!reviewing && blocked} className="mt-4 w-full px-4 transition-colors sm:w-auto" onClick={() => review(!reviewing)}>
        {reviewing ? 'Back to editing' : <>Review schedule <ArrowRight aria-hidden="true" /></>}
      </Button>
    </section>
  );
}

type CopyProps = { name: string; text: string };

export function CopyDemoPost(props: CopyProps) {
  // Keep the draft mounted, but discard pending copies on every switch away from the editor.
  const header = useContext(DemoHeader);
  return header?.writing === false ? null : <CopyControl {...props} />;
}

function CopyControl({ name, text }: CopyProps) {
  const [result, setResult] = useState<{ copied: boolean; value: string } | null>(null);
  // Editing the post clears its previous copy result, even if the old words are later restored.
  if (result && result.value !== text) setResult(null);
  const request = useRef(0);
  const button = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const titleId = useId();
  const hintId = useId();

  // A delayed clipboard response for an old version or a closed preview must not open a dialog.
  useLayoutEffect(() => () => { request.current += 1; }, [text]);
  const failed = result?.value === text && !result.copied;
  useLayoutEffect(() => {
    if (!failed) return;
    const viewer = dialog.current;
    if (!viewer) return;
    viewer.showModal();
    field.current?.focus();
    field.current?.select();
    return () => { if (viewer.open) viewer.close(); };
  }, [failed]);

  async function copy() {
    const id = ++request.current;
    let copied = true;
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      copied = false;
    }
    if (id === request.current) setResult({ copied, value: text });
  }
  function close() {
    dialog.current?.close();
    setResult(null);
    button.current?.focus({ preventScroll: true });
  }
  return (
    <div>
      <button
        ref={button}
        type="button"
        aria-label={`Copy post for ${name}`}
        className="min-h-11 rounded-sm px-2 text-body font-semibold text-link underline underline-offset-4 hover:text-foreground"
        onClick={() => void copy()}
      >
        Copy post
      </button>
      <p role="status" className="text-body text-ink-secondary">
        {result?.value === text && result.copied ? `${name} post copied.` : null}
      </p>
      {failed ? (
        <dialog
          ref={dialog}
          aria-labelledby={titleId}
          aria-describedby={hintId}
          className="fixed inset-0 m-auto w-[calc(100%-2rem)] max-h-[calc(100dvh-2rem)] max-w-card overflow-auto rounded-panel bg-card p-4 text-foreground shadow-lift backdrop:bg-foreground/60"
          onCancel={(event) => {
            event.preventDefault();
            close();
          }}
        >
          <h2 id={titleId} className="text-title font-semibold">Copy {name} post</h2>
          <p id={hintId} className="mt-2 text-body text-ink-secondary">Builtiz couldn’t copy this post. Copy the selected text.</p>
          <textarea
            ref={field}
            aria-label={`Full ${name} post`}
            readOnly
            value={text}
            dir="auto"
            rows={6}
            className="mt-3 block w-full min-w-0 max-h-[50dvh] resize-y rounded-xl border border-input-edge p-3 text-base leading-6"
          />
          <Button type="button" variant="secondary" className="mt-3 w-full" onClick={close}>Close copy</Button>
        </dialog>
      ) : null}
    </div>
  );
}
