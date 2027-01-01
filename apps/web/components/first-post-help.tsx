'use client';

import { useId, useRef, useState } from 'react';
import { ArrowRight, BriefcaseBusiness, PenLine, UsersRound } from 'lucide-react';
import { DRAFT_TEXT_MAX } from '@builtiz/contracts';
import { FlightArt } from '@/components/flight-art';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { FIRST_POST_GOALS } from '@/lib/first-post-help';
import { cn } from '@/lib/utils';

const ICONS = { creator: PenLine, business: BriefcaseBusiness, clients: UsersRound };
type Goal = typeof FIRST_POST_GOALS[number]['id'];

/** Local first-post guidance. The draft changes only through an explicit use-in-draft action. */
export function FirstPostHelp({ insert, showExamples = false }: { showExamples?: boolean; insert: (text: string) => boolean }) {
  const [open, setOpen] = useState(showExamples);
  const [quiet, setQuiet] = useState(false);
  const [goal, setGoal] = useState<Goal>('creator');
  const [edits, setEdits] = useState<Partial<Record<Goal, string>>>({});
  const [copyStatus, setCopyStatus] = useState('');
  const starter = FIRST_POST_GOALS.find((item) => item.id === goal)!;
  const text = edits[goal] ?? starter.starter;
  const trigger = useRef<HTMLButtonElement>(null);
  const words = useRef<HTMLTextAreaElement>(null);
  const fieldId = useId();
  const groupName = useId();
  const version = useRef(0);
  const returnToDraft = useRef(false);

  async function copy() {
    const request = ++version.current;
    try {
      await navigator.clipboard.writeText(text);
      if (version.current === request) setCopyStatus('Starter copied. Paste it into your draft.');
    } catch {
      if (version.current !== request) return;
      words.current?.focus();
      words.current?.select();
      setCopyStatus('Copy the selected starter text.');
    }
  }

  function changeOpen(next: boolean) {
    version.current += 1;
    setCopyStatus('');
    setOpen(next);
  }

  function closeToDraft() {
    returnToDraft.current = true;
    changeOpen(false);
    setQuiet(true);
  }

  return (
    <section aria-label="First post guidance" className={cn('shrink-0 px-3 pt-3 sm:px-4', quiet && 'pt-1')}>
      <div className={cn('flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 rounded-xl p-3', quiet ? 'bg-transparent py-0' : 'workspace-paper max-sm:p-2')}>
        {!quiet && <FlightArt scene="draft" className="hidden w-20 shrink-0 lg:block" />}
        <div className={cn('min-w-0 flex-1 max-sm:sr-only sm:basis-36', quiet && 'sr-only')}>
          <h2 className="workspace-title text-title max-sm:text-lead">Write your first post</h2>
          {!quiet ? <p className="mt-0.5 text-body text-ink-secondary max-sm:hidden">Start with your own words or edit an example.</p> : null}
        </div>
        <div className={cn('flex min-w-0 flex-wrap items-center gap-1.5', !quiet && 'max-sm:w-full max-sm:justify-between')}>
          <Dialog open={open} onOpenChange={changeOpen}>
            <DialogTrigger asChild>
              <Button ref={trigger} variant={quiet ? 'link' : 'outline'} className="min-h-11 whitespace-normal px-3 font-semibold max-[365px]:px-2 max-[365px]:text-xs">
                {quiet ? 'First post examples' : 'Choose a starting point'} <ArrowRight aria-hidden="true" />
              </Button>
            </DialogTrigger>
            <DialogContent
              className="max-h-[calc(100dvh-2rem)] overflow-y-auto gap-3 p-4 sm:max-w-lg sm:p-6"
              onCloseAutoFocus={(event) => {
                if (!returnToDraft.current) return;
                returnToDraft.current = false;
                const editor = document.querySelector<HTMLElement>('[aria-label="Open draft"] [contenteditable="true"], [aria-label="Open draft"] textarea[placeholder="Write what you want to say."]');
                if (editor) {
                  event.preventDefault();
                  editor.focus();
                }
              }}
            >
              <div className="workspace-paper flex min-w-0 items-center gap-2 rounded-xl p-3 pr-7 sm:p-4 sm:pr-8">
                <div className="min-w-0 flex-1">
                  <DialogTitle className="workspace-title text-title sm:text-promise">Find your first post idea</DialogTitle>
                  <DialogDescription className="mt-1 text-body">Pick an idea and make it your own.</DialogDescription>
                </div>
                <FlightArt scene="draft" className="w-18 shrink-0 sm:w-24" />
              </div>
              <fieldset className="grid grid-cols-3 gap-1.5 sm:gap-2">
                <legend className="sr-only">Choose your goal</legend>
                {FIRST_POST_GOALS.map((option) => {
                  const Icon = ICONS[option.id];
                  return (
                    <label key={option.id} className={cn('flex min-h-16 min-w-0 cursor-pointer flex-col justify-center gap-1.5 rounded-xl border border-input-edge/45 bg-card p-2 sm:p-3', goal === option.id && 'border-foreground bg-scheduled/80')}>
                      <span className="flex flex-wrap items-center gap-1.5">
                        <input
                          type="radio"
                          name={groupName}
                          className="size-4 shrink-0 accent-foreground"
                          checked={goal === option.id}
                          onChange={() => {
                            version.current += 1;
                            setGoal(option.id);
                            setCopyStatus('');
                          }}
                        />
                        <Icon aria-hidden="true" className="size-5 shrink-0 text-scheduled-foreground" />
                      </span>
                      <span className="text-body font-semibold leading-tight">{option.name}</span>
                    </label>
                  );
                })}
              </fieldset>
              <div className="rounded-xl border border-input-edge/30 bg-secondary/40 p-3">
                <label htmlFor={fieldId} className="font-semibold">Your starter text</label>
                <p className="mt-0.5 text-body text-ink-secondary">Fictional example. Replace any details with your own.</p>
                <textarea
                  ref={words}
                  id={fieldId}
                  value={text}
                  maxLength={DRAFT_TEXT_MAX}
                  rows={4}
                  onChange={(event) => {
                    version.current += 1;
                    setCopyStatus('');
                    const next = event.currentTarget.value;
                    setEdits((before) => ({ ...before, [goal]: next }));
                  }}
                  className="mt-2 block w-full min-w-0 resize-y rounded-lg border border-input-edge bg-card p-3 text-base leading-6"
                />
                <details className="mt-3 border-t pt-2">
                  <summary className="min-h-11 cursor-pointer text-body font-semibold text-link [&::marker]:text-ink-secondary">See the same idea on two networks</summary>
                  <p className="text-body text-ink-secondary">These examples stay the same while you edit.</p>
                  <dl className="mt-3 grid gap-2 sm:grid-cols-2">
                    <div className="rounded-lg border bg-card p-3">
                      <dt className="text-body font-semibold">Bluesky</dt>
                      <dd className="mt-1 text-body">{starter.bluesky}</dd>
                    </div>
                    <div className="rounded-lg border bg-card p-3">
                      <dt className="text-body font-semibold">LinkedIn</dt>
                      <dd className="mt-1 text-body">{starter.linkedin}</dd>
                    </div>
                  </dl>
                </details>
              </div>
              <p className="text-body text-ink-secondary">{starter.next} Using the starter saves a draft for you to review.</p>
              <div className="grid grid-cols-2 items-center gap-2">
                <Button type="button" size="hero" disabled={!text.trim()} className="col-span-2 w-full" onClick={() => {
                  if (!insert(text)) {
                    setCopyStatus('Your draft was left unchanged. Copy the starter to use only the parts you want.');
                    return;
                  }
                  closeToDraft();
                }}>Use in draft <ArrowRight aria-hidden="true" /></Button>
                <Button type="button" disabled={!text.trim()} variant="outline" className="min-h-11 min-w-0 whitespace-normal px-2" onClick={() => void copy()}>Copy starter</Button>
                <Button type="button" variant="ghost" className="min-h-11 min-w-0 whitespace-normal px-2" onClick={closeToDraft}>Back to my draft</Button>
              </div>
              <p role="status" className="text-body text-ink-secondary empty:sr-only">{copyStatus}</p>
            </DialogContent>
          </Dialog>
          {!quiet ? (
            <button type="button" className="min-h-11 px-2 text-body font-semibold text-link underline underline-offset-4" onClick={() => {
              trigger.current?.focus();
              setQuiet(true);
            }}>Skip for now</button>
          ) : null}
        </div>
      </div>
    </section>
  );
}
