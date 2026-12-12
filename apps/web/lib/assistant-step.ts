/**
 * One step a person takes in an AI assistant, as Settings and the assistant pages show it. Kept apart from
 * lib/site-assistants.ts so the app's code never carries the list of assistants: the Settings page reads the shown
 * ones on the server and hands only those to the browser.
 */

/** What `{address}` stands for in a step. */
export const ADDRESS = '{address}';

/**
 * One step. `{address}` stands for Builtiz's address for assistants, filled in where it is shown. `copy` is what the
 * Copy button copies: a command, a few lines of settings, or the address itself. `download`, when set, is a file in
 * public/brand the step asks for (ChatGPT's icon), linked as "Download {its name}"; /brand answers on every host.
 */
export interface AssistantStep {
  words: string;
  copy: string | null;
  download?: string;
}

/** The words of a step's download link: "Download builtiz-icon.png". */
export function downloadLabel(path: string): string {
  return `Download ${path.slice(path.lastIndexOf('/') + 1)}`;
}

/** What Settings offers for one shown assistant: its one step with Copy, then the rest under "More steps". */
export interface PickerChoice {
  id: string;
  name: string;
  step: AssistantStep;
  more: AssistantStep[];
}

/**
 * Text with Builtiz's address filled in for every `{address}`: the one place the address is swapped in, for Settings'
 * steps (`stepWith`) and the assistant pages' steps (`connectWith` in lib/site-assistant-pages.ts).
 */
export function withAddress(text: string, address: string): string {
  return text.split(ADDRESS).join(address);
}

/** A step with Builtiz's address filled in. */
export function stepWith(step: AssistantStep, address: string): AssistantStep {
  const copy = step.copy === null ? null : withAddress(step.copy, address);
  return step.download ? { words: step.words, copy, download: step.download } : { words: step.words, copy };
}
