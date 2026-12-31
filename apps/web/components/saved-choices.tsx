'use client';

import type { SavedChoice, SocialAccount } from '@builtiz/contracts';
import { Bookmark, X } from 'lucide-react';
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { nowGoesTo } from '../lib/network-rail';
import { currentAccount } from '../lib/current-account';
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
  liveIds,
  loadSavedChoices,
  missingSavedAccounts,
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

/** The account groups panel and choices that search can find. */
export interface SavedChoiceRail {
  saved: ReactNode;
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
  const [naming, setNaming] = useState<{ owner: string | null; ids: string[] } | null>(null);
  const on = ready && store.status === 'ready' && store.owner === currentAccount();
  const namingHere = naming !== null && naming.owner === store.owner;
  const canSave = on && canSaveChoice(chosen, choices) && sameIds(liveIds(chosen, accounts), chosen);
  const canOffer = on && (choices.length > 0 || last.length > 0 || accounts.filter((a) => a.state !== 'disconnected').length > 1);

  const onChoice = useCallback(
    (choice: ShownChoice) => {
      const original = store.choices.find((one) => one.id === choice.id);
      if (!original || store.owner !== currentAccount()) return;
      const ids = liveIds(original.socialAccountIds, accounts);
      if (!ids.length || sameIds(ids, chosen)) return;
      const missing = missingSavedAccounts(original, ids);
      choose(ids, nowGoesTo(lineFor(ids)) + (missing > 0 ? ` ${missing} account${missing === 1 ? ' is' : 's are'} unavailable in this group.` : ''));
    },
    [accounts, choose, chosen, lineFor, store.choices, store.owner],
  );

  const onDelete = useCallback(async (choice: SavedChoice) => {
    const owner = store.owner;
    if (currentAccount() !== owner) return;
    const at = store.choices.findIndex((one) => one.id === choice.id);
    const id = `saved-choice-${choice.id}`;
    try {
      await removeSavedChoice(choice);
    } catch {
      failureToast(NOT_DELETED);
      return;
    }
    if (currentAccount() !== owner) return;
    say(deletedWords(choice), {
      tone: 'done',
      id,
      undo: () => { if (currentAccount() === owner) void restoreSavedChoice(choice, at).catch(() => failureToast(NOT_SAVED)); },
    });
    // The × went with its chip: the keyboard goes to "Save group", which comes back in its place.
    // Else (nothing to save), to the group of chips; failing both, the rail's marks.
    requestAnimationFrame(() => (document.querySelector<HTMLElement>('[data-save-choice]') ?? document.querySelector<HTMLElement>('[data-saved-choice]') ?? document.querySelector<HTMLElement>('[data-marks] [data-mark][tabindex="0"]'))?.focus());
  }, [store.choices, store.owner]);

  const showLast = on && showsLastPost(last, choices);
  const full = current ? store.choices.find((one) => one.id === current.id) : undefined;
  const saved = ready && store.status === 'failed' && store.owner === currentAccount() ? (
    <div className="flex items-center gap-2 rounded-lg bg-muted px-2.5 py-1 text-xs text-ink-secondary">
      <p className="flex-1">Account groups could not load.</p>
      <Button variant="link" size="sm" className="px-0 pointer-coarse:h-11" onClick={loadSavedChoices}>Try again</Button>
    </div>
  ) : !on ? null : namingHere ? (
    <NameField
      onCancel={() => {
        setNaming(null);
        requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-save-choice]')?.focus());
      }}
      onSave={async (name) => {
        if (naming.owner !== currentAccount() || !sameIds(naming.ids, chosen) || !canSave) {
          throw new SavedChoicesProblem(409, 'The selected accounts changed. Close this and save the current group.');
        }
        const owner = naming.owner;
        const made = await addSavedChoice(name, naming.ids);
        setNaming(null);
        if (currentAccount() !== owner) return;
        const message = savedAsWords(made.name);
        say(message, { tone: 'worked', undo: () => { if (currentAccount() === owner) void removeSavedChoice(made).catch(() => failureToast(NOT_DELETED)); } });
        requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-saved-choice="${made.id}"]`)?.focus());
      }}
    />
  ) : canOffer ? (
    <div role="group" aria-label="Account groups" className="flex flex-col gap-1.5 rounded-xl border border-border bg-muted/50 p-2.5">
      <div className="flex items-center justify-between gap-2">
        <p className="flex items-center gap-1.5 text-xs font-semibold text-ink-secondary"><Bookmark aria-hidden="true" className="size-3.5" /> Account groups</p>
        {canSave ? (
          <Button variant="link" size="sm" className="h-7 px-0 text-xs pointer-coarse:h-11" data-save-choice onClick={() => setNaming({ owner: store.owner, ids: [...chosen] })}>
            Save group
          </Button>
        ) : null}
      </div>
      {choices.length === 0 && !showLast ? (
        <p className="text-xs text-ink-secondary">{canSave ? 'Save these accounts to use together again.' : 'Select two or more accounts to reuse them together.'}</p>
      ) : null}
      <div className="flex flex-wrap items-center gap-1.5 empty:hidden">
        {showLast ? (
          <Chip detail={`${last.length} ${last.length === 1 ? 'account' : 'accounts'}`} pressed={sameIds(last, chosen)} label="Last post" title={`The same as your last post · ${choiceSummary(last, accounts)}`} onPress={() => !sameIds(last, chosen) && choose(last, sameAsLastPostWords(lineFor(last)))} />
        ) : null}
        {choices.map((choice) => {
          const original = store.choices.find(one => one.id === choice.id);
          const missing = original ? missingSavedAccounts(original, choice.ids) : 0;
          return (
            <Chip
              key={choice.id}
              id={choice.id}
              pressed={current?.id === choice.id}
              label={choice.name}
              detail={missing > 0 ? `${choice.ids.length} of ${choice.ids.length + missing} available` : `${choice.ids.length} ${choice.ids.length === 1 ? 'account' : 'accounts'}`}
              title={`${choice.name} · ${choiceSummary(choice.ids, accounts)}${missing > 0 ? ` · ${missing} unavailable` : ''}`}
              onPress={() => onChoice(choice)}
              onDelete={current?.id === choice.id && full ? () => void onDelete(full) : undefined}
            />
          );
        })}
      </div>
    </div>
  ) : null;

  return { saved, choices: on ? choices : [], onChoice };
}

/** One saved choice: a round chip, dark while it is exactly what is chosen; then with a × that deletes it (with Undo). */
function Chip({ id, pressed, label, detail, title, onPress, onDelete }: { id?: string; pressed: boolean; label: string; detail?: string; title: string; onPress: () => void; onDelete?: (() => void) | undefined }) {
  const chip = (
    <Button
      variant="secondary"
      size="sm"
      aria-pressed={pressed}
      title={title}
      data-saved-choice={id}
      onClick={onPress}
      className="h-7 min-w-0 max-w-full rounded-full px-2.5 font-medium aria-pressed:bg-foreground aria-pressed:text-card pointer-coarse:h-11"
    >
      <span className="truncate">{label}</span>
      {detail && <span className="shrink-0 text-[11px] opacity-80">{detail}</span>}
    </Button>
  );
  if (!onDelete) return chip;
  return (
    <span className="flex max-w-full items-center rounded-full bg-foreground [&>button:first-child]:pr-1.5">
      {chip}
      <button
        type="button"
        aria-label={`Delete account group: ${label}`}
        title="Delete account group"
        onClick={onDelete}
        className="mr-0.5 flex size-6 flex-none items-center justify-center rounded-full text-card/70 focus-visible:outline-card hover:bg-card/20 hover:text-card pointer-coarse:size-11"
      >
        <X aria-hidden="true" className="size-3" />
      </button>
    </span>
  );
}

/** "Save this choice": its label, a name, then Save group. Enter saves, Escape closes. A problem is read with the field. */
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
        Name this group
      </label>
      <div className="flex items-center gap-2">
        <Input
          ref={field}
          id={fieldId}
          type="text"
          maxLength={CHOICE_NAME_MAX}
          autoComplete="off"
          disabled={busy}
          placeholder="e.g. Launch"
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
              if (!busy) onCancel();
            }
          }}
          className="h-7 min-w-0 flex-1 px-2.5 pointer-coarse:h-11"
        />
        <Button variant="secondary" size="sm" className="pointer-coarse:h-11" aria-busy={busy} disabled={busy} onClick={() => void save()}>
          Save group
        </Button>
        <Button variant="ghost" size="icon-sm" aria-label="Close" title="Close" className="pointer-coarse:size-11" onClick={onCancel} disabled={busy}>
          <X aria-hidden="true" />
        </Button>
      </div>
      <p id={problemId} role="alert" className="text-xs text-not-posted-foreground empty:hidden">
        {empty ? 'Type a name first.' : (problem ?? '')}
      </p>
    </div>
  );
}
