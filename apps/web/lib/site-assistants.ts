/** Single registry for the public guides and Settings. Only named shortcuts expire.
 * The general setup works independently of the test dates. See docs/assistant-recipe.md.
 */
import { ADDRESS, type AssistantStep, type PickerChoice } from './assistant-step';

export { ADDRESS, stepWith, type AssistantStep, type PickerChoice } from './assistant-step';

/** Where an assistant's step comes from: its maker's own page, and the day it was read. */
export interface StepSource {
  url: string;
  readOn: string;
}

export interface Assistant {
  /** Its address under /assistants, lowercase with hyphens. */
  id: string;
  /** Its name as its maker writes it, confirmed on the maker's site the day it is tested. */
  name: string;
  /** The day its steps were last tested on the real assistant, as `YYYY-MM-DD`, or null: UNTESTED. */
  lastTested: string | null;
  /** The first step, with Copy: it holds Builtiz's address. Settings and the page show it, then the rest of `steps`. */
  step: AssistantStep;
  /** The steps after the first, in order, as the page shows them. */
  steps: AssistantStep[];
  source: StepSource;
  setupLink?: PickerChoice['setupLink'];
  /** The input format and any short, verified exception to the shared setup. */
  method?: 'command' | 'lines';
  checkHint?: string;
  recovery?: string;
}

/** How long a test stays good: past this, the assistant is hidden again until tested again. */
export const TEST_GOOD_DAYS = 90;

/** When a test is due again: from this day on `pnpm check:copy` warns, so there are 15 days to test before the page is hidden. */
export const TEST_DUE_DAYS = 75;

/**
 * The first six, decided 2 Dec 2026, in that order, then the four added on 8 Dec 2026, then the three added on 14 Dec
 * 2026 (Register 14 Dec, assistants 1 and 2: Muse Code, Grok Bot and Grok). Every step was read from its maker's
 * documentation on 8 Dec 2026 (Codex's again on 11 Dec, Claude Code's and Claude's on 12 Dec, Antigravity's and the three
 * new ones' on 14 Dec). Claude, Claude Code, Codex and ChatGPT were tested by the founder on 9 Dec 2026 against the hosted
 * copy (Register 9 Dec, 15 and 21), ChatGPT again on 10 Dec, Codex on 11 Dec and Claude Code and Claude on 12 Dec, and
 * their steps follow those tests. A null test date keeps a guide out of all public surfaces and Settings.
 */
export const ASSISTANTS: readonly Assistant[] = [
  {
    id: 'claude',
    name: 'Claude',
    lastTested: '2026-12-12',
    checkHint: 'If Claude asks for authorization, choose “Reconnect”, approve access and ask again.',
    recovery: 'On a Team or Enterprise plan, ask your owner to enable access first.',
    setupLink: { href: 'https://claude.ai/customize/connectors', label: 'Open Claude Connectors', action: 'prefill-claude' },
    step: { words: 'Choose "Add custom connector" and name it Builtiz. Paste this address. Select "OAuth", then choose "Sign in when needed" from the three-dot menu under Other options.', copy: ADDRESS },
    steps: [],
    source: { url: 'https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp', readOn: '2026-12-31' },
  },
  {
    id: 'claude-code',
    name: 'Claude Code',
    lastTested: '2026-12-12',
    method: 'command',
    setupLink: {
      href: 'https://claude.ai/customize/connectors', label: 'Open Claude Connectors', action: 'prefill-claude',
      reuse: 'Already connected in Claude? Sign in to Claude Code with the same Claude account and check /mcp for Builtiz. If it’s there, skip setup. Otherwise, you can add it in Claude for both apps.',
    },
    checkHint: 'Start Claude Code and send this question.',
    recovery: 'Use `/mcp` in Claude Code to check the connection. If asked to sign in again, run `claude mcp login builtiz`.',
    step: { words: 'Run this command in your terminal to add Builtiz for all your projects.', copy: `claude mcp add --transport http --scope user builtiz ${ADDRESS}` },
    steps: [{ words: 'Then run this command to sign in.', copy: 'claude mcp login builtiz' }],
    source: { url: 'https://code.claude.com/docs/en/mcp', readOn: '2026-12-31' },
  },
  {
    id: 'codex',
    name: 'Codex',
    lastTested: '2026-12-11',
    method: 'command',
    checkHint: 'Open Codex and send this question.',
    recovery: 'If Codex asks you to sign in again, run `codex mcp login builtiz`.',
    step: { words: 'Use Codex 0.147 or later. Run this command in your terminal to add Builtiz and sign in.', copy: `codex mcp add builtiz --url ${ADDRESS}` },
    steps: [],
    source: { url: 'https://learn.chatgpt.com/docs/extend/mcp?surface=cli', readOn: '2026-12-31' },
  },
  {
    id: 'opencode',
    name: 'OpenCode',
    lastTested: null,
    method: 'command',
    step: { words: 'Run this command to add Builtiz. Check where OpenCode saves the settings. Some versions share them across projects.', copy: `opencode mcp add builtiz --url ${ADDRESS}` },
    steps: [{ words: 'Run this command to sign in to Builtiz in your browser.', copy: 'opencode mcp auth builtiz' }],
    checkHint: 'Open a new chat in OpenCode and ask this question.',
    source: { url: 'https://opencode.ai/docs/mcp-servers/', readOn: '2026-12-31' },
  },
  {
    id: 'perplexity',
    name: 'Perplexity',
    lastTested: null,
    step: {
      words: 'For a personal connection, choose "Add custom", then "Add MCP connector". Name it Builtiz and paste this address. Availability depends on your plan and workspace settings.',
      copy: ADDRESS,
    },
    steps: [{ words: 'Under "Advanced", choose "OAuth" and "Streamable HTTP". Select "Add as plugin" and sign in when asked.', copy: null }],
    checkHint: 'Open a new conversation with the Builtiz plugin enabled and ask this question.',
    source: { url: 'https://www.perplexity.ai/help-center/en/articles/13915507-adding-custom-remote-connectors', readOn: '2026-12-31' },
  },
  {
    // Cursor's new name: its site said "Cursor is now Grok Build" on 8 Dec 2026.
    id: 'grok-build',
    name: 'Grok Build',
    setupLink: { href: 'https://docs.grok.com/build/agents-window/mcp/install-links', label: 'Grok Build setup', action: 'install-grok-build' },
    method: 'lines',
    // On 17 Dec, Grok's Terminal UI 2.0.21 read both .cursor/mcp.json files and preferred the project entry.
    // This guide targets the desktop Agents Window. Sign-in and drafts there are still untested.
    lastTested: null,
    step: { words: 'In the Grok Build Agents Window, use .cursor/mcp.json for this project. Add the "builtiz" entry under "mcpServers". Keep any existing entries. Save the file and restart Grok Build.', copy: `{ "mcpServers": { "builtiz": { "url": "${ADDRESS}" } } }` },
    steps: [{ words: 'Open Customize, then "MCPs", and find builtiz. If prompted to sign in to Builtiz, follow the prompt, choose what Grok Build may do, and press Allow.', copy: null }],
    source: { url: 'https://docs.grok.com/build/agents-window/mcp', readOn: '2026-12-31' },
  },
  {
    id: 'vs-code',
    name: 'VS Code',
    // The install link is only exposed after the full client test. Keep lastTested null until then.
    setupLink: { href: 'https://code.visualstudio.com/api/extension-guides/ai/mcp', label: 'VS Code setup', action: 'install-vscode' },
    // VS Code 1.151.0's bundled desktop CLI wrote editor-managed settings on 17 Dec. Copilot Global sign-in is untested.
    lastTested: null,
    step: {
      words: 'Open a local project folder in VS Code and select Copilot. Open the Command Palette and run "MCP: Add Server". Choose "HTTP (HTTP or Server-Sent Events)", paste this address and name it builtiz. Choose "Global", then "Copilot Global" to use it across your workspaces.',
      copy: ADDRESS,
    },
    steps: [{ words: 'When Copilot asks you to sign in to Builtiz, follow the prompt, choose what it may do, and press Allow.', copy: null }],
    source: { url: 'https://code.visualstudio.com/docs/agent-customization/mcp-servers', readOn: '2026-12-31' },
  },
  {
    id: 'antigravity',
    method: 'lines',
    name: 'Antigravity',
    // UNTESTED. Re-read 14 Dec 2026 (antigravity.google/docs/mcp; Register 14 Dec, assistants 3: the page walks the
    // Antigravity app, 2.0). The app, the editor and the agy command line share ~/.gemini/config/mcp_config.json (the
    // 8 Dec steps named the editor's "View raw config" and an older file), and each signs in on its own. It signs in by
    // itself to a server with dynamic registration or a client metadata document, returning to
    // https://antigravity.google/oauth-callback, and the person pastes the code back. WAITS FOR THE WALK (read 14 Dec
    // 2026 through a summary of the page, not word for word): "Customizations", "Installed", "MCP Servers",
    // "Authenticate", "Copy to Clipboard", "Enter authorization code", "Submit".
    lastTested: null,
    step: {
      words: 'In ~/.gemini/config/mcp_config.json, the file that lists your servers for Antigravity, add "builtiz" to "mcpServers" as below. Save the file.',
      copy: `{ "mcpServers": { "builtiz": { "serverUrl": "${ADDRESS}" } } }`,
    },
    steps: [
      { words: 'In the Antigravity app, open "Customizations", then "Installed". Under "MCP Servers", press "Authenticate" beside builtiz.', copy: null },
      { words: 'Builtiz opens in your browser. Sign in, choose what Antigravity may do, and press Allow.', copy: null },
      { words: 'Copy the code your browser shows next. Paste it into "Enter authorization code" in Antigravity, and press "Submit".', copy: null },
    ],
    source: { url: 'https://antigravity.google/docs/mcp', readOn: '2026-12-14' },
  },
  // Added on 8 Dec 2026.
  {
    id: 'chatgpt',
    name: 'ChatGPT',
    lastTested: '2026-12-10',
    checkHint: 'Select @Builtiz in a new chat. If asked, choose “Continue to Builtiz”.',
    recovery: 'If you can’t add a server, check your plan and workspace permissions. If the sign-in request expired, start again from ChatGPT.',
    setupLink: { href: 'https://chatgpt.com/plugins', label: 'Open ChatGPT Plugins', action: 'copy-and-open' },
    step: { words: 'In a web browser, add a custom MCP server named Builtiz. Paste this address and choose "OAuth". Create and install the plugin.', copy: ADDRESS },
    steps: [],
    source: { url: 'https://developers.openai.com/api/docs/guides/custom-mcp-server', readOn: '2026-12-31' },
  },
  {
    // Windsurf's new name ("Devin Desktop is the new name for Windsurf", devin.ai/desktop, 8 Dec 2026).
    id: 'devin-desktop',
    method: 'lines',
    name: 'Devin Desktop',
    // UNTESTED. UNCONFIRMED (read 8 Dec 2026): that a new server shows "Needs authentication"; its page says so of a
    // server whose sign-in expired. Re-read 8 Dec 2026: its Desktop page names ~/.config/devin/mcp_config.json for the user's servers, and
    // its CLI page, which the Desktop page points to for the format, adds a remote server by "url" (not "serverUrl").
    lastTested: null,
    step: { words: 'In ~/.config/devin/mcp_config.json, the file that lists your servers for Devin Desktop, add "builtiz" to "mcpServers" as below.', copy: `{ "mcpServers": { "builtiz": { "url": "${ADDRESS}" } } }` },
    steps: [
      { words: 'In the Agents window, open Customize, then "MCPs". Builtiz shows "Needs authentication": press "Authenticate".', copy: null },
      { words: 'Builtiz opens. Sign in, choose what Devin Desktop may do, and press Allow.', copy: null },
    ],
    source: { url: 'https://docs.devin.ai/desktop/cascade/mcp', readOn: '2026-12-08' },
  },
  {
    id: 'gemini',
    name: 'Gemini',
    lastTested: null,
    step: {
      words: 'On a computer, open Gemini in English. Under Settings, choose "Connected Apps", then "Custom apps". Paste this address. Google currently requires a personal account with History on and a user aged 18 or older in the US.',
      copy: ADDRESS,
    },
    steps: [{ words: 'If you already added an app, choose "Add a custom app" first. Look under "Personal Intelligence" if you can’t find "Connected Apps".', copy: null }],
    checkHint: 'After setup on the web, try the question in Gemini on your computer or phone.',
    source: { url: 'https://support.google.com/gemini/answer/17209137', readOn: '2026-12-31' },
  },
  {
    id: 'gemini-cli',
    method: 'command',
    name: 'Gemini CLI',
    // Gemini CLI 0.74.0 accepted a project config in a trusted folder on 16 Dec. Sign-in and drafts remain untested.
    // Consumer sign-in ended on 18 Jun, including Pro and Ultra. See developers.google.com/gemini-code-assist/docs/deprecations/code-assist-individuals.
    lastTested: null,
    step: { words: 'Check that your organization or plan includes Gemini CLI. Run this command in a project you trust.', copy: `gemini mcp add --transport http builtiz ${ADDRESS}` },
    steps: [
      { words: 'In Gemini CLI, type this to sign in to Builtiz in your browser.', copy: '/mcp auth builtiz' },
      { words: 'Builtiz opens. Sign in, choose what Gemini CLI may do, and press Allow.', copy: null },
    ],
    source: { url: 'https://geminicli.com/docs/tools/mcp-server/', readOn: '2026-12-31' },
  },
  {
    id: 'zed',
    name: 'Zed',
    // UNTESTED.
    lastTested: null,
    step: {
      words: 'In Zed, open Settings, then AI, then MCP Servers. Press "Add Server", then "Add Remote Server", and paste this address.',
      copy: ADDRESS,
    },
    steps: [{ words: 'Zed asks you to sign in. Sign in to Builtiz, choose what Zed may do, and press Allow.', copy: null }],
    source: { url: 'https://zed.dev/docs/ai/mcp', readOn: '2026-12-31' },
  },
  // Added on 14 Dec 2026 (Register 14 Dec, assistants 1 and 2).
  {
    id: 'muse-code',
    method: 'lines',
    name: 'Muse Code',
    // UNTESTED. Meta's coding agent for the terminal, read 14 Dec 2026 (dev.meta.ai/docs/muse-code, /configuration,
    // /extending and /changelog to 1.4.25): servers in the "mcp_servers" block of ~/.config/muse/settings.json, which
    // must keep "schema_version": 1; a web server as "transport": "streamable_http" with its "url"; `muse mcp login`
    // signs in with OAuth 2.1 and registers itself (since 1.1.1). WAITS FOR THE WALK: the settings lines are put
    // together from the keys Meta documents (its only example is a server on the computer); `muse mcp add` exists
    // since 1.4.15, but its flags are not documented, so the step edits the file until the walk reads `--help`.
    lastTested: null,
    step: {
      words: 'In ~/.config/muse/settings.json, the file that lists your servers for Muse Code, add "builtiz" to "mcp_servers" as below. A new file needs the "schema_version" line too.',
      copy: `{ "schema_version": 1, "mcp_servers": { "builtiz": { "transport": "streamable_http", "url": "${ADDRESS}" } } }`,
    },
    steps: [
      { words: 'In your terminal, run this command. Builtiz opens in your browser: sign in, choose what Muse Code may do, and press Allow.', copy: 'muse mcp login builtiz' },
    ],
    source: { url: 'https://dev.meta.ai/docs/muse-code/extending', readOn: '2026-12-14' },
  },
  {
    id: 'grok-bot',
    name: 'Grok Bot',
    // UNTESTED. xAI's agent with a computer in the cloud, read 14 Dec 2026 (docs.grok.com/grok-bot/computer-and-apps,
    // "Connect an app", and docs.grok.com/grok-bot/mcp): a custom connector is added in the desktop app; it signs in with
    // OAuth 2.1, by dynamic registration or a client metadata document. On the Premium, Super and Ultra plans
    // (docs.grok.com/x-subscription/grok-bot). WAITS FOR THE WALK: "Connect apps", "Add a custom connector", "Name",
    // "Remote HTTPS", "Server URL", "Add plugin", and whether its sign-in opens Builtiz by itself.
    lastTested: null,
    step: {
      words: 'In the Grok Bot desktop app, open "Connect apps" and choose "Add a custom connector" at the bottom. Type Builtiz as its "Name", choose "Remote HTTPS", paste this address as the "Server URL", and press "Add plugin".',
      copy: ADDRESS,
    },
    steps: [{ words: 'Grok Bot opens Builtiz to sign in. Sign in, choose what Grok Bot may do, and press Allow.', copy: null }],
    source: { url: 'https://docs.grok.com/grok-bot/computer-and-apps', readOn: '2026-12-14' },
  },
  {
    id: 'grok',
    name: 'Grok',
    // UNTESTED. xAI's chat, read 14 Dec 2026 (docs.grok.com/grok/connectors): "Go to grok.com/connectors. Click New
    // Connector, then select Custom. Enter the MCP server URL and complete any required authentication." For all Grok
    // users, on the web and the phone apps (grok.com/news/grok-connectors, 6 May 2026). WAITS FOR THE WALK: the form's
    // other fields and how it signs in are not documented.
    lastTested: null,
    step: { words: 'Go to "grok.com/connectors". Press "New Connector", choose "Custom", and paste this address.', copy: ADDRESS },
    steps: [{ words: 'Grok opens Builtiz to sign in. Sign in, choose what Grok may do, and press Allow.', copy: null }],
    source: { url: 'https://docs.grok.com/grok/connectors', readOn: '2026-12-14' },
  },
];

/** The address of the list. */
export const ASSISTANTS_HREF = '/assistants';

const DAY_MS = 86_400_000;

/** Whole days from an assistant's test to `day`, by the calendar in UTC (day 0 is the test day), or null when it is untested. */
export function testAge(assistant: Pick<Assistant, 'lastTested'>, day: Date): number | null {
  if (!assistant.lastTested) return null;
  const tested = Date.parse(`${assistant.lastTested}T00:00:00Z`);
  // A day that does not exist (2026-02-31) is refused, not read as another day.
  if (Number.isNaN(tested) || new Date(tested).toISOString().slice(0, 10) !== assistant.lastTested) return null;
  const today = Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate());
  return (today - tested) / DAY_MS;
}

/** Whether an assistant is shown on `day`: tested within the last 90 days, never in the future. */
export function isShown(assistant: Pick<Assistant, 'lastTested'>, day: Date): boolean {
  const age = testAge(assistant, day);
  // Day 0 is the test day, so `< 90` keeps it for 90 days: tested 8 Dec, shown through 7 Mar.
  return age !== null && age >= 0 && age < TEST_GOOD_DAYS;
}

/** Whether an assistant's test is due again on `day`: 75 days or more since it, shown or already hidden. */
export function testDue(assistant: Pick<Assistant, 'lastTested'>, day: Date): boolean {
  const age = testAge(assistant, day);
  return age !== null && age >= TEST_DUE_DAYS;
}

/** The assistants shown on `day`. */
export function shownAssistants(day: Date = new Date(), all: readonly Assistant[] = ASSISTANTS): Assistant[] {
  return all.filter((one) => isShown(one, day));
}

/** An assistant's own page. */
export function assistantHref(assistant: Pick<Assistant, 'id'>): `/assistants/${string}` {
  return `${ASSISTANTS_HREF}/${assistant.id}`;
}

/** Send only current, public records to the Settings client. */
export function pickerChoices(day: Date, all: readonly Assistant[] = ASSISTANTS): PickerChoice[] {
  return shownAssistants(day, all).map((one) => ({ id: one.id, name: one.name, sourceUrl: one.source.url, ...(one.setupLink ? { setupLink: one.setupLink } : {}), ...(one.checkHint ? { checkHint: one.checkHint } : {}), step: one.step, more: one.steps }));
}

export const ASSISTANTS_WORDS = {
  title: 'Connect your AI assistant',
  lead: 'Use your existing AI subscription to draft posts for each network. No extra AI fees from Builtiz.',
} as const;
