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

/** What Settings offers for one shown assistant: its one step with Copy, then any follow-up commands. */
export interface PickerChoice {
  id: string;
  name: string;
  step: AssistantStep;
  more: AssistantStep[];
  /** The assistant vendor’s own connection documentation. */
  sourceUrl?: string;
  /** The provider’s own setup screen, when it has a direct link. */
  setupLink?: { href: string; label: string };
  checkHint?: string;
}

/**
 * Text with Builtiz's address filled in for every `{address}`: the one place the address is swapped in, for Settings'
 * steps and the assistant pages through `stepWith`.
 */
export function withAddress(text: string, address: string): string {
  return text.split(ADDRESS).join(address);
}

/** A step with Builtiz's address filled in. */
export function stepWith(step: AssistantStep, address: string): AssistantStep {
  const copy = step.copy === null ? null : withAddress(step.copy, address);
  return step.download ? { words: step.words, copy, download: step.download } : { words: step.words, copy };
}

/** Shared by the public setup and Settings, even without a verified client. */
export const MCP_REQUIREMENTS = 'Your assistant must support adding a remote connection and signing in through a browser.';
export const MCP_ALLOW = 'Sign in to Builtiz, review the accounts and permissions, then choose Allow.';
export const MCP_SAVED_ACCESS = 'Reading saved templates and account groups is off by default. Choosing Allow again turns this access off. You can turn it on in Settings under AI assistants.';
export const MCP_REDISCOVER = 'If you’re missing tools you expect, start a new chat first.';
export const MCP_CHECK = 'Which social accounts do I have connected to Builtiz?';
export const MCP_RESULT = 'You’re connected if your assistant lists your accounts or says you haven’t connected any yet.';

/** A usable public or local connection address, without embedded credentials. */
export function isMcpAddress(address: string): boolean {
  if (!URL.canParse(address)) return false;
  const url = new URL(address);
  return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password;
}
