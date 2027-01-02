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
  setupLink?: { href: string; label: string; action?: 'prefill-claude' | 'copy-and-open' | 'install-vscode' | 'install-grok-build'; reuse?: string };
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

/** The client-specific way to start a conversation with the saved Builtiz connection. */
export function draftChatInstruction(assistant?: string): string | undefined {
  if (assistant === 'chatgpt' || assistant === 'gemini') return 'select @Builtiz in a new chat';
  if (assistant === 'mistral-vibe') return 'open Builtiz in “My connectors”, then choose “Try now”';
  return undefined;
}

/** A usable public or local connection address, without embedded credentials. */
export function isMcpAddress(address: string): boolean {
  if (!URL.canParse(address)) return false;
  const url = new URL(address);
  return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password;
}

export type SetupProvider = Pick<PickerChoice, 'id' | 'name' | 'step' | 'setupLink'>;
type SetupAction = { href: string; label: string; prefilled: boolean } &
  ({ copy: false; copyText?: never } | { copy: true; copyText: string });

// Only send the known public endpoint to an external setup dialog. Keep private and
// self-hosted addresses on screen so the person can choose where to paste them.
export function setupAction(provider: SetupProvider | undefined, address: string): SetupAction | null {
  const link = provider?.setupLink;
  if (!provider || !link || !isMcpAddress(address)) return null;
  const fallback = { href: link.href, label: link.label, copy: false as const, prefilled: false };
  if (address !== 'https://app.builtiz.com/mcp') return fallback;
  switch (link.action) {
    case 'prefill-claude': {
      const url = new URL(link.href);
      url.searchParams.set('modal', 'add-custom-connector');
      url.searchParams.set('connectorName', 'Builtiz');
      url.searchParams.set('connectorUrl', address);
      return { ...fallback, href: url.href, label: 'Add to Claude', prefilled: true };
    }
    case 'copy-and-open': {
      const copyText = stepWith(provider.step, address).copy;
      if (!copyText || !isMcpAddress(copyText)) return fallback;
      return { ...fallback, label: `Copy address and open ${provider.name}`, copy: true, copyText };
    }
    case 'install-grok-build': {
      // The vendor still uses the Cursor protocol. Only the canonical public address reaches it.
      const config = encodeURIComponent(btoa(JSON.stringify({ url: address })));
      return { ...fallback, href: `cursor://anysphere.cursor-deeplink/mcp/install?name=builtiz&config=${config}`, label: 'Add to Grok Build', prefilled: true };
    }
    case 'install-vscode': {
      const config = { name: 'builtiz', type: 'http', url: address };
      return { ...fallback, href: 'vscode:mcp/install?' + encodeURIComponent(JSON.stringify(config)), label: 'Add to VS Code', prefilled: true };
    }
    default:
      return fallback;
  }
}

/** Only offer examples for remote HTTP clients. Credentials are negotiated separately. */
export function remoteSettings(address: string) {
  if (!isMcpAddress(address)) return [];
  const url = new URL(address);
  if (url.search || url.hash) return [];
  return [
    { key: 'mcpServers', text: JSON.stringify({ mcpServers: { builtiz: { url: address } } }, null, 2) },
    { key: 'servers', text: JSON.stringify({ servers: { builtiz: { type: 'http', url: address } } }, null, 2) },
    { key: 'context_servers', text: JSON.stringify({ context_servers: { builtiz: { url: address } } }, null, 2) },
    { key: 'mcpServers (httpUrl)', text: JSON.stringify({ mcpServers: { builtiz: { httpUrl: address } } }, null, 2) },
    { key: 'mcp', text: JSON.stringify({ mcp: { builtiz: { type: 'remote', url: address } } }, null, 2) },
    { key: 'mcp.servers', text: JSON.stringify({ mcp: { servers: { builtiz: { type: 'remote', url: address } } } }, null, 2) },
  ];
}
