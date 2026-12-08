/**
 * One step a person takes in an AI assistant, as Settings and the assistant pages show it. Kept apart from
 * lib/site-assistants.ts so the app's code never carries the list of assistants: the Settings page reads the shown
 * ones on the server and hands only those to the browser.
 */

/** What `{address}` stands for in a step. */
export const ADDRESS = '{address}';

/**
 * One step. `{address}` stands for Builtiz's address for assistants, filled in where it is shown. `copy` is what the
 * Copy button copies: a command, a few lines of settings, or the address itself.
 */
export interface AssistantStep {
  words: string;
  copy: string | null;
}

/** What Settings offers for one shown assistant: its one step with Copy, then the rest under "More steps". */
export interface PickerChoice {
  id: string;
  name: string;
  step: AssistantStep;
  more: AssistantStep[];
}

/** A step with Builtiz's address filled in. */
export function stepWith(step: AssistantStep, address: string): AssistantStep {
  return { words: step.words, copy: step.copy === null ? null : step.copy.split(ADDRESS).join(address) };
}
