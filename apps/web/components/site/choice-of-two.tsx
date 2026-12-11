import { Check } from 'lucide-react';
import type { ReactNode } from 'react';

/**
 * A choice between two, as two radio buttons drawn as one control (docs/design-system.md, "Public pages"): the
 * pricing page's Monthly or Yearly. Real radios in a `fieldset`, so the arrow keys move and choose, and it works
 * before any code loads. The first is chosen when the page arrives.
 *
 * What depends on the choice is drawn twice in the server's HTML and shown by CSS alone (`Either`): an ancestor with
 * the class `group/choice` holds both this control and those words. Nothing is fetched and nothing moves, as long as
 * the two forms take the same room.
 */
export function ChoiceOfTwo({ name, legend, first, second }: { name: string; legend: string; first: ChoiceOption; second: ChoiceOption }) {
  return (
    <fieldset className="m-0 inline-flex min-w-0 gap-1 rounded-xl border-0 bg-accent p-1">
      <legend className="sr-only">{legend}</legend>
      <Option name={name} option={first} chosen />
      <Option name={name} option={second} className="choice-second" />
    </fieldset>
  );
}

export interface ChoiceOption {
  value: string;
  label: string;
  /** Quieter words after the label, read as part of it: "2 months free". */
  hint?: string | null;
}

function Option({ name, option, chosen = false, className = '' }: { name: string; option: ChoiceOption; chosen?: boolean; className?: string }) {
  return (
    <label className="relative inline-flex h-11 cursor-pointer items-center gap-2 rounded-lg px-4 text-lead font-semibold whitespace-nowrap text-ink-secondary ring-ring ring-offset-2 ring-offset-background hover:text-foreground has-checked:bg-card has-checked:text-foreground has-checked:shadow-card has-focus-visible:ring-2 max-[359px]:gap-1.5 max-[359px]:px-2 [&:has(:checked)>svg]:visible">
      <input type="radio" name={name} value={option.value} defaultChecked={chosen} className={`absolute inset-0 m-0 size-full cursor-pointer opacity-0 ${className}`} />
      {/* The tick keeps its room in both options, so choosing moves nothing. */}
      <Check aria-hidden="true" className="invisible size-4" strokeWidth={2.5} />
      {option.label}
      {option.hint ? <span className="text-body font-normal">{option.hint}</span> : null}
    </label>
  );
}

/** Shown while the first option is chosen. Inline, so it never changes how its line is laid out. */
const WHEN_FIRST = 'group-has-[.choice-second:checked]/choice:hidden';
/** Shown while the second option is chosen. */
const WHEN_SECOND = 'hidden group-has-[.choice-second:checked]/choice:inline';

/** Words that depend on a `ChoiceOfTwo` in the same `group/choice`: both in the HTML, one shown. */
export function Either({ first, second }: { first: ReactNode; second: ReactNode }) {
  return (
    <>
      <span className={WHEN_FIRST}>{first}</span>
      <span className={WHEN_SECOND}>{second}</span>
    </>
  );
}
