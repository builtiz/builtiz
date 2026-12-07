'use client';

import type { SavedChoice, SocialAccount } from '@builtiz/contracts';
import { X } from 'lucide-react';
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { nowGoesTo } from '../lib/network-rail';
import { SavedChoicesProblem } from '../lib/saved-choices-api';
import {
  addSavedChoice,
  canSaveChoice,
  CHOICE_NAME_MAX,
  choiceName,
  choiceSummary,
  currentChoice,
  deletedWords,
  lastPostIds,
  NOT_DELETED,
  NOT_SAVED,
  removeSavedChoice,
  restoreSavedChoice,
  sameAsLastPostWords,
  sameIds,
  savedAsWords,
  shownChoices,
  showsLastPost,
  useSavedChoices,
  type ShownChoice,
} from '../lib/saved-choices-store';
import { failureToast, say } from '../lib/toasts';

/** What the rail takes from saved choices: the chips under the count, the link beside All and None, and what search finds. */
export interface SavedChoiceRail {
  saved: ReactNode;
  saveAction: ReactNode;
  choices: ShownChoice[];
  onChoice: (choice: ShownChoice) => void;
}

/**
 * Saved choices in the rail ("Posting to"): a chip per saved choice, and "Last post", each choosing its accounts
 * in one press, with Undo; "Save this choice" names what is chosen now; "Delete saved choice" while a saved
 * choice is what is chosen, with Undo. The rules are plain code (lib/saved-choices-store.ts).
 */
export function useSavedChoiceRail({
  accounts,
  chosen,
  ready,
  choose,
  lineFor,
}: {
  accounts: readonly SocialAccount[];
  /** The chosen account ids. */
  chosen: readonly string[];
  /** The social accounts are read: before that nothing here shows. */
  ready: boolean;
  /** Chooses these accounts, with one Undo and this message. */
  choose: (ids: string[], message: string) => void;
  /** The count line these ids would show. */
  lineFor: (ids: readonly string[]) => string;
}): SavedChoiceRail {
  const store = useSavedChoices();
  const choices = useMemo(() => shownChoices(store.choices, accounts), [store.choices, accounts]);
  const last = useMemo(() => lastPostIds(store.last, accounts), [store.last, accounts]);
  const current = currentChoice(choices, chosen);
  const [naming, setNaming] = useState(false);
  const on = ready && store.status === 'ready';

  const onChoice = useCallback(
    (choice: ShownChoice) => {
      if (sameIds(choice.ids, chosen)) return;
      choose([...choice.ids], nowGoesTo(lineFor(choice.ids)));
    },
    [choose, chosen, lineFor],
  );

  const onDelete = useCallback(async (choice: SavedChoice) => {
    const at = store.choices.findIndex((one) => one.id === choice.id);
    const id = `saved-choice-${choice.id}`;
    try {
      await removeSavedChoice(choice);
    } catch {
      failureToast(NOT_DELETED);
      return;
    }
    say(deletedWords(choice.name), {
      tone: 'done',
      id,
      undo: () => void restoreSavedChoice(choice, at).catch(() => failureToast(NOT_SAVED)),
    });
    // The × went with its chip: the keyboard goes to "Save this choice", which comes back in its place.
    // Else (nothing to save), to the group of chips; failing both, the rail's marks.
    requestAnimationFrame(() => (document.querySelector<HTMLElement>('[data-save-choice]') ?? document.querySelector<HTMLElement>('[data-saved-choice]') ?? document.querySelector<HTMLElement>('[data-marks] [data-mark][tabindex="0"]'))?.focus());
  }, [store.choices]);

  const showLast = on && showsLastPost(last, choices);
  const full = current ? store.choices.find((one) => one.id === current.id) : undefined;
  const saved = !on ? null : naming ? (
    <NameField
      onCancel={() => {
        setNaming(false);
        requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-save-choice]')?.focus());
      }}
      onSave={async (name) => {
        const made = await addSavedChoice(name, chosen);
        setNaming(false);
        const message = savedAsWords(made.name);
        say(message, { tone: 'worked', undo: () => void removeSavedChoice(made).catch(() => failureToast(NOT_DELETED)) });
        requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-saved-choice="${made.id}"]`)?.focus());
      }}
    />
  ) : choices.length > 0 || showLast ? (
    <div role="group" aria-label="Saved choices" className="flex flex-wrap items-center gap-1.5">
      {showLast ? (
        <Chip pressed={sameIds(last, chosen)} label="Last post" title={`The same as your last post · ${choiceSummary(last, accounts)}`} onPress={() => !sameIds(last, chosen) && choose(last, sameAsLastPostWords(lineFor(last)))} />
      ) : null}
      {choices.map((choice) => (
        <Chip
          key={choice.id}
          id={choice.id}
          pressed={current?.id === choice.id}
          label={choice.name}
          title={`${choice.name} · Saved choice · ${choiceSummary(choice.ids, accounts)}`}
          onPress={() => onChoice(choice)}
          // Delete sits on the chip it deletes, once that chip is chosen, never in the place of "Save this choice".
          onDelete={current?.id === choice.id && full ? () => void onDelete(full) : undefined}
        />
      ))}
    </div>
  ) : null;

  const saveAction = !on || naming || full ? null : canSaveChoice(chosen, choices) ? (
    <Button variant="link" size="sm" className="h-7 px-0 text-xs pointer-coarse:h-11" title="Name these accounts. One press chooses them again." data-save-choice onClick={() => setNaming(true)}>
      Save this choice
    </Button>
  ) : null;

  return { saved, saveAction, choices: on ? choices : [], onChoice };
}

/** One saved choice: a round chip, dark while it is exactly what is chosen; then with a × that deletes it (with Undo). */
function Chip({ id, pressed, label, title, onPress, onDelete }: { id?: string; pressed: boolean; label: string; title: string; onPress: () => void; onDelete?: (() => void) | undefined }) {
  const chip = (
    <Button
      variant="secondary"
      size="sm"
      aria-pressed={pressed}
      title={title}
      data-saved-choice={id}
      onClick={onPress}
      className="h-7 max-w-full rounded-full px-2.5 font-medium aria-pressed:bg-foreground aria-pressed:text-card pointer-coarse:h-11"
    >
      <span className="truncate">{label}</span>
    </Button>
  );
  if (!onDelete) return chip;
  return (
    <span className="flex max-w-full items-center rounded-full bg-foreground [&>button:first-child]:pr-1.5">
      {chip}
      <button
        type="button"
        aria-label={`Delete saved choice: ${label}`}
        title="Delete saved choice"
        onClick={onDelete}
        className="mr-0.5 flex size-6 flex-none items-center justify-center rounded-full text-card/70 outline-none hover:bg-card/20 hover:text-card focus-visible:ring-2 focus-visible:ring-card pointer-coarse:size-11"
      >
        <X aria-hidden="true" className="size-3" />
      </button>
    </span>
  );
}

/** "Save this choice": its label, a name, then Save choice. Enter saves, Escape closes. A problem is read with the field. */
function NameField({ onSave, onCancel }: { onSave: (name: string) => Promise<void>; onCancel: () => void }) {
  const field = useRef<HTMLInputElement>(null);
  const fieldId = useId();
  const problemId = useId();
  const [empty, setEmpty] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => field.current?.focus(), []);
  const save = async () => {
    if (busy) return;
    const typed = choiceName(field.current?.value ?? '');
    if ('problem' in typed) {
      setEmpty(true);
      setProblem(null);
      field.current?.focus();
      return;
    }
    setBusy(true);
    setProblem(null);
    try {
      await onSave(typed.name);
    } catch (error) {
      setProblem(error instanceof SavedChoicesProblem && error.sentence ? error.sentence : NOT_SAVED);
      setBusy(false);
      field.current?.focus();
    }
  };
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={fieldId} className="text-xs font-medium text-ink-secondary">
        Name this choice
      </label>
      <div className="flex items-center gap-2">
        <Input
          ref={field}
          id={fieldId}
          type="text"
          maxLength={CHOICE_NAME_MAX}
          autoComplete="off"
          aria-invalid={empty || problem !== null}
          aria-describedby={empty || problem !== null ? problemId : undefined}
          onChange={() => setEmpty(false)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              void save();
            }
            if (event.key === 'Escape') {
              event.preventDefault();
              event.stopPropagation();
              onCancel();
            }
          }}
          className="h-7 min-w-0 flex-1 px-2.5 pointer-coarse:h-11"
        />
        <Button variant="secondary" size="sm" className="pointer-coarse:h-11" aria-busy={busy} onClick={() => void save()}>
          Save choice
        </Button>
        <Button variant="ghost" size="icon-sm" aria-label="Close" title="Close" className="pointer-coarse:size-11" onClick={onCancel}>
          <X aria-hidden="true" />
        </Button>
      </div>
      <p id={problemId} role="alert" className="text-xs text-not-posted-foreground empty:hidden">
        {empty ? 'Type a name first.' : (problem ?? '')}
      </p>
    </div>
  );
}
