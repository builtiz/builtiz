'use client';

import { useEffect, useState } from 'react';
import type { Answer } from '@/lib/assistants';
import { say } from '@/lib/toasts';
import { cn } from '@/lib/utils';

const UNREACHABLE = "Builtiz couldn't do this right now. Nothing was changed. Try again in 1 minute.";

/**
 * One setting that saves the moment it is pressed: a label, a hint under it, and a switch. A save that fails puts
 * the switch back and says nothing was changed; a saved one says what Builtiz does now.
 */
export function SettingSwitch<T>({
  id,
  label,
  hint,
  on,
  save,
  onOf,
  savedLine,
  onSaved,
}: {
  id: string;
  label: string;
  hint: string;
  on: boolean;
  save: (next: boolean) => Promise<Answer<T>>;
  /** The saved setting, read from the answer. */
  onOf: (value: T) => boolean;
  savedLine: (on: boolean) => string;
  onSaved?: (on: boolean) => void;
}) {
  const [shown, setShown] = useState(on);
  const [waiting, setWaiting] = useState(false);
  useEffect(() => setShown(on), [on]);
  const toggle = async () => {
    if (waiting) return;
    const next = !shown;
    setShown(next);
    setWaiting(true);
    const answer = await save(next);
    setWaiting(false);
    if (answer.kind === 'ok') {
      const saved = onOf(answer.value);
      onSaved?.(saved);
      setShown(saved);
      say(savedLine(saved), { tone: 'worked' });
      return;
    }
    setShown(!next);
    if (answer.kind !== 'signed_out') say(answer.kind === 'refused' ? answer.message : UNREACHABLE, { tone: 'failed' });
  };
  return (
    <div className="flex min-w-0 items-start justify-between gap-4">
      <div className="flex min-w-0 flex-col gap-0.5">
        {/* A label, so pressing the words presses the switch too. */}
        <label id={`${id}-label`} htmlFor={id} className="cursor-pointer text-body font-semibold">
          {label}
        </label>
        <span id={`${id}-hint`} className="text-body text-muted-foreground">
          {hint}
        </span>
      </div>
      {/* A switch, not a box: it saves at once. It refuses a second press while it saves, keeping the keyboard's place. */}
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={shown}
        aria-labelledby={`${id}-label`}
        aria-describedby={`${id}-hint`}
        aria-disabled={waiting || undefined}
        onClick={() => void toggle()}
        className={cn(
          'relative mt-0.5 inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 aria-disabled:cursor-wait aria-disabled:opacity-60 pointer-coarse:after:absolute pointer-coarse:after:-inset-3 forced-colors:border forced-colors:border-[ButtonText]',
          shown ? 'bg-foreground' : 'bg-input-edge',
        )}
      >
        <span className={cn('pointer-events-none block size-4 rounded-full bg-card shadow-sm transition-transform forced-colors:bg-[ButtonText]', shown ? 'translate-x-[18px] forced-colors:bg-[Highlight]' : 'translate-x-0.5')} />
      </button>
    </div>
  );
}
