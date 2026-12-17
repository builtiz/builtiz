/**
 * The AI assistants Builtiz names, from one list: the public site (docs/site-guide.md, "AI assistants"; the list page
 * picked 7 Dec 2026, Register 7 Dec 5) and the app's Settings, which shows an assistant's one step (Register 7 Dec 6).
 * An assistant is shown only once its steps were tested on the real assistant against the hosted copy, within the
 * last 90 days (decided 2 Dec 2026). Until then nothing names it: `/assistants` and its page answer the site's
 * not-found, and Settings keeps "Paste this address into your AI assistant".
 *
 * To show one: test its steps on the real assistant, fix any step the test showed wrong, and set `lastTested` to that day, in UTC (days are counted in UTC; a day ahead of it hides
 * the assistant). That one line draws its row, its page, its footer link and sitemap lines (lib/site-map.ts) and its step in Settings.
 * The site's pages and sitemap are redrawn on the first visit more than a day after their last drawing (ISR,
 * `revalidate` in app/(site)/layout.tsx and the sitemap), so a lapsed test is hidden from the visit after that redraw;
 * Settings reads the list on the server for each visit, so it hides there at once.
 *
 * Each step is the assistant's own: its labels quoted exactly and its commands as its maker writes them, read from its
 * maker's documentation on the day in `source.readOn`, then corrected by the test on the real assistant: a label or a
 * step the test showed wrong is fixed, and one the test never saw is cut. A step is UNTESTED until `lastTested` is set.
 *
 * Only the server reads this file (Settings gets the shown steps from its page), and it holds only what the step needs; a page's other words are in
 * lib/site-assistant-pages.ts.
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
 * their steps follow those tests. The other nine are UNTESTED.
 */
export const ASSISTANTS: readonly Assistant[] = [
  {
    id: 'claude',
    name: 'Claude',
    // Tested 9 and 10 Dec 2026 on claude.ai. Walked again on 12 Dec 2026 (UTC) on claude.ai on the web, on the Ultra
    // plan (Register 12 Dec, 9): connectors are now added from "Plugins", then "Add" and "Add custom connector";
    // after "Continue" the form shows "Server URL", the name Builtiz gives, and "Sign-in method" on "No sign-in"
    // ("Detected"), because Builtiz's free tools answer without an account. Under "No sign-in" there is no "Sign in when
    // needed" any more. "OAuth" brings claude.ai's warning that Builtiz didn't ask for sign-in and an "Add anyway"
    // button; with "Sign in when needed" turned on in "Other options", the warning goes and the button says "Add". The
    // click that turns it on was seen on 13 Dec (UTC), when the founder opened the form again and cancelled it: "…" at
    // the right of "Other options" opens a "Sign in when needed" tick box. claude.ai's warning says tools that need an
    // account need it.
    // Nothing signs in at Add: the first account question fails, and claude.ai shows the card "Authorization required"
    // with "Reconnect", which opens Builtiz's Allow; Claude does not ask again by itself. It then drafted, scheduled and
    // unscheduled at once. After "Drafts only" at Allow and scheduling allowed in Settings, claude.ai showed "Allow
    // additional access to continue", and "Reconnect" on it with a second Allow let it schedule. Still signed in 20
    // minutes after Allow, so it renews Builtiz's 15-minute key itself. The sign-in choice is in the first step, because
    // Settings shows only that one unfolded.
    lastTested: '2026-12-12',
    step: {
      words:
        'In Claude, open Plugins, press "Add", then "Add custom connector", and paste this address. Press "Continue". Under "Sign-in method", choose "OAuth". In "Other options", press "…", tick "Sign in when needed", and press "Add".',
      copy: ADDRESS,
    },
    steps: [
      { words: 'Open a new chat and ask Claude to list your social accounts in Builtiz. Claude shows a card, "Authorization required". Press "Reconnect" on it.', copy: null },
      { words: 'Builtiz opens. If you\'re signed out, sign in first. Choose what Claude may do, and press Allow. Then ask Claude again.', copy: null },
    ],
    source: { url: 'https://support.claude.com/en/articles/11175166-getting-started-with-custom-connectors-using-remote-mcp', readOn: '2026-12-12' },
  },
  {
    id: 'claude-code',
    name: 'Claude Code',
    // Tested 9 Dec 2026 on Claude Code 2.1.339 and 2.1.340: the command, then /mcp, builtiz and "Authenticate".
    // Walked again on 11 and 12 Dec 2026 on 2.1.345 and 2.1.346 (Register 12 Dec, 1 to 4): `claude mcp login builtiz`
    // signs in from the shell, so nobody types inside Claude Code; it prints the link too. Claude Code has no app of its
    // own in Builtiz: its client id is a metadata document whose name is "Claude Code", so Allow and Settings say
    // "Claude Code · an app on this computer". With `--scope user`, Builtiz is added for every project: in another
    // folder Claude Code no longer used the Builtiz from Claude on the web, and its drafts said "From Claude Code".
    // It drafted, scheduled and unscheduled at once; "Drafts only" refused to schedule; after Drafts only at Allow,
    // scheduling allowed in Settings took a second sign-in ("needs additional permissions"). Still signed in 20
    // minutes after Allow, so it renews Builtiz's 15-minute key itself.
    lastTested: '2026-12-12',
    step: { words: 'In your terminal, outside Claude Code, run this command. It adds Builtiz to Claude Code for all your projects.', copy: `claude mcp add --transport http --scope user builtiz ${ADDRESS}` },
    steps: [
      { words: 'Then run this command to sign in. Builtiz opens in your browser.', copy: 'claude mcp login builtiz' },
      { words: 'Sign in to Builtiz, choose what Claude Code may do, and press Allow. Then return to your terminal, which says Builtiz\'s tools are available.', copy: null },
    ],
    source: { url: 'https://code.claude.com/docs/en/mcp', readOn: '2026-12-12' },
  },
  {
    id: 'codex',
    name: 'Codex',
    // Tested 9 Dec 2026 with the settings lines and `codex mcp login builtiz`. Codex 0.144.1 failed after Allow (it
    // drops the `iss` Builtiz returns, openai/codex#31573, fixed in 0.147.0), and 0.175.0 signed in, so the first step
    // asks for 0.147 or later. Settings shows only the first step unfolded, and it must hold the address, so the version
    // check is in its words.
    // Walked again on 11 Dec 2026 (UTC) on codex-cli 0.175.0 (Register 12 Dec, 1 to 4): `codex mcp add builtiz --url`
    // writes the same two lines to ~/.codex/config.toml and signs in at once, opening Builtiz in the browser, so one
    // command does both. Codex signs in with a client metadata document named "Codex" (every Codex is one client to
    // Builtiz), so Allow and Settings say "Codex · an app on this computer", one row. It drafted, scheduled and
    // unscheduled at once. "Drafts only" made it save the time on the draft and send the person to Approvals; after
    // Drafts only at Allow, scheduling allowed in Settings took `codex mcp login builtiz` and a new Allow ("Insufficient
    // scope" before it). With approval_policy = "never", Codex refused schedule_post rather than ask. Still signed in
    // 20 minutes after Allow, so it renews Builtiz's 15-minute key itself. On 12 Dec, Codex signed in with the ChatGPT
    // account that added Builtiz used ChatGPT's Builtiz with no setup, and its draft said "From ChatGPT" (Register 12
    // Dec, 3).
    lastTested: '2026-12-11',
    step: { words: 'You need Codex 0.147 or later, so first run `codex --version` and update an older Codex. Then run this command in your terminal. It adds Builtiz to Codex and opens Builtiz in your browser.', copy: `codex mcp add builtiz --url ${ADDRESS}` },
    steps: [{ words: 'If you\'re signed out of Builtiz, sign in first. Choose what Codex may do, and press Allow. Your terminal then prints "Successfully logged in." under the command.', copy: null }],
    source: { url: 'https://learn.chatgpt.com/docs/extend/mcp?surface=cli', readOn: '2026-12-11' },
  },
  {
    // Cursor's new name: its site said "Cursor is now Grok Build" on 8 Dec 2026.
    id: 'grok-build',
    name: 'Grok Build',
    // Grok CLI 2.0.21 read .cursor/mcp.json in an isolated project and home directory on 16 Dec.
    // This guide targets the desktop Agents Window. Sign-in and drafts there are still untested.
    lastTested: null,
    step: { words: 'In the Grok Build Agents Window, use .cursor/mcp.json for this project. Add the builtiz entry under "mcpServers". Keep any existing entries.', copy: `{ "mcpServers": { "builtiz": { "url": "${ADDRESS}" } } }` },
    steps: [{ words: 'Grok Build opens Builtiz to sign in. Sign in, choose what Grok Build may do, and press Allow.', copy: null }],
    source: { url: 'https://docs.grok.com/build/agents-window/mcp', readOn: '2026-12-16' },
  },
  {
    id: 'vs-code',
    name: 'VS Code',
    // UNTESTED.
    lastTested: null,
    step: {
      words: 'Select Copilot in VS Code. Open the Command Palette and run "MCP: Add Server". Choose "HTTP (HTTP or Server-Sent Events)", paste this address and name it builtiz. Choose "Global", then "Copilot Global" to use it across your workspaces.',
      copy: ADDRESS,
    },
    steps: [{ words: 'VS Code asks you to sign in to Builtiz. Sign in, choose what VS Code may do, and press Allow.', copy: null }],
    source: { url: 'https://code.visualstudio.com/docs/agent-customization/mcp-servers', readOn: '2026-12-16' },
  },
  {
    id: 'antigravity',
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
      words: 'In ~/.gemini/config/mcp_config.json, the file that lists your servers for Antigravity, add builtiz to "mcpServers" as below. Save the file.',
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
    // Tested 9 Dec 2026 on the web, on the founder's Plus plan: it drafted and scheduled. Its help page (read 8 Dec 2026)
    // says full MCP is for Business and Enterprise/Edu and Pro reads only; the test wins, so the page says only what
    // passed (Register 9 Dec, 15). The test showed "Add" with a menu (its page says "+"), "OAuth" under
    // "Authentication" already chosen, then a "Continue to Builtiz" card before Builtiz opens. ChatGPT then shows its
    // own "Allow ChatGPT to use Builtiz?" box before it schedules (not before it unschedules).
    // Re-checked 10 Dec 2026, Plus, after the API's sign-in changes (#124): a first add still shows the card, and
    // Builtiz's Allow with "Schedule after you confirm in the chat" let it draft, schedule and unschedule at once. A
    // Builtiz plugin removed earlier keeps its name ("An app with this name already exists"; "Install plugin" on the old
    // one skips the card); a Disconnect in Builtiz, or posting turned on for a Drafts-only connection, gives "Your
    // Builtiz connection has expired" and Reconnect, then Allow again. Also 10 Dec: ChatGPT takes an app's icon only
    // when it is added (PNG, at most 10 KB); added without one, a chat shows a broken picture beside Builtiz.
    lastTested: '2026-12-10',
    step: {
      words: 'First, download Builtiz\'s icon below. In ChatGPT on the web, open Plugins, press "Add", then "Add custom MCP server". Under "Icon", choose that file. Name it Builtiz, and under "Connection" paste the address below in "Server URL".',
      copy: ADDRESS,
      download: '/brand/builtiz-icon.png',
    },
    steps: [
      { words: 'Keep "OAuth" under "Authentication". Tick "I understand and want to continue", and press "Create as a plugin".', copy: null },
      { words: 'ChatGPT shows a card for Builtiz. Press "Continue to Builtiz".', copy: null },
      { words: 'Builtiz opens. Sign in, choose what ChatGPT may do, and press Allow.', copy: null },
    ],
    source: { url: 'https://help.openai.com/en/articles/12584461-developer-mode-and-mcp-connectors', readOn: '2026-12-08' },
  },
  {
    // Windsurf's new name ("Devin Desktop is the new name for Windsurf", devin.ai/desktop, 8 Dec 2026).
    id: 'devin-desktop',
    name: 'Devin Desktop',
    // UNTESTED. UNCONFIRMED (read 8 Dec 2026): that a new server shows "Needs authentication"; its page says so of a
    // server whose sign-in expired. Re-read 8 Dec 2026: its Desktop page names ~/.config/devin/mcp_config.json for the user's servers, and
    // its CLI page, which the Desktop page points to for the format, adds a remote server by "url" (not "serverUrl").
    lastTested: null,
    step: { words: 'In ~/.config/devin/mcp_config.json, the file that lists your servers for Devin Desktop, add builtiz to "mcpServers" as below.', copy: `{ "mcpServers": { "builtiz": { "url": "${ADDRESS}" } } }` },
    steps: [
      { words: 'In the Agents window, open Customize, then "MCPs". Builtiz shows "Needs authentication": press "Authenticate".', copy: null },
      { words: 'Builtiz opens. Sign in, choose what Devin Desktop may do, and press Allow.', copy: null },
    ],
    source: { url: 'https://docs.devin.ai/desktop/cascade/mcp', readOn: '2026-12-08' },
  },
  {
    id: 'gemini-cli',
    name: 'Gemini CLI',
    // Gemini CLI 0.74.0 accepted a project config in a trusted folder on 16 Dec. Sign-in and drafts remain untested.
    // Consumer sign-in ended on 18 Jun, including Pro and Ultra. See developers.google.com/gemini-code-assist/docs/deprecations/code-assist-individuals.
    lastTested: null,
    step: { words: 'In a project you trust, run this command in your terminal. It adds Builtiz to this project.', copy: `gemini mcp add --transport http builtiz ${ADDRESS}` },
    steps: [
      { words: 'In Gemini CLI, type this to sign in to Builtiz in your browser.', copy: '/mcp auth builtiz' },
      { words: 'Builtiz opens. Sign in, choose what Gemini CLI may do, and press Allow.', copy: null },
    ],
    source: { url: 'https://geminicli.com/docs/tools/mcp-server/', readOn: '2026-12-08' },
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
    source: { url: 'https://zed.dev/docs/ai/mcp', readOn: '2026-12-08' },
  },
  // Added on 14 Dec 2026 (Register 14 Dec, assistants 1 and 2).
  {
    id: 'muse-code',
    name: 'Muse Code',
    // UNTESTED. Meta's coding agent for the terminal, read 14 Dec 2026 (dev.meta.ai/docs/muse-code, /configuration,
    // /extending and /changelog to 1.4.25): servers in the "mcp_servers" block of ~/.config/muse/settings.json, which
    // must keep "schema_version": 1; a web server as "transport": "streamable_http" with its "url"; `muse mcp login`
    // signs in with OAuth 2.1 and registers itself (since 1.1.1). WAITS FOR THE WALK: the settings lines are put
    // together from the keys Meta documents (its only example is a server on the computer); `muse mcp add` exists
    // since 1.4.15, but its flags are not documented, so the step edits the file until the walk reads `--help`.
    lastTested: null,
    step: {
      words: 'In ~/.config/muse/settings.json, the file that lists your servers for Muse Code, add builtiz to "mcp_servers" as below. A new file needs the "schema_version" line too.',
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

// Shared by the homepage and footer. Only pick from the caller's current public list.
// If a guide expires, the next available guide can take its place.
const featuredIds = ['claude', 'claude-code', 'codex', 'chatgpt'];
export function featuredAssistants<T>(available: readonly T[], idOf: (one: T) => string): T[] {
  const remaining = new Map(available.map((one) => [idOf(one), one]));
  const picks: T[] = [];
  for (const id of featuredIds) {
    const one = remaining.get(id);
    if (one !== undefined) picks.push(one);
    remaining.delete(id);
  }
  return [...picks, ...remaining.values()].slice(0, 4);
}

/** An assistant's own page. */
export function assistantHref(assistant: Pick<Assistant, 'id'>): `/assistants/${string}` {
  return `${ASSISTANTS_HREF}/${assistant.id}`;
}

/**
 * What Settings offers under "Which assistant do you use?" (Register 7 Dec 6): the assistants shown on `day`, each
 * with its one step with Copy and the rest under "More steps". Read on the server, by the server's clock in UTC, so
 * the browser gets only these, with `{address}` left for it to fill. Empty while none is tested, and then Settings
 * asks nothing and keeps "Paste this address into your AI assistant". An untested assistant's step is never returned.
 */
export function pickerChoices(day: Date, all: readonly Assistant[] = ASSISTANTS): PickerChoice[] {
  return shownAssistants(day, all).map((one) => ({ id: one.id, name: one.name, step: one.step, more: one.steps }));
}

/**
 * The list page's words, said only once an assistant is shown. The answer says what the terms say: Builtiz tells every
 * assistant to wait for the yes in the chat but cannot see the chat, and explains the difference
 * between the two permission choices.
 */
export const ASSISTANTS_WORDS = {
  title: 'Draft and schedule posts with your AI assistant',
  lead: 'Use your existing AI subscription to tailor one update for each network. No extra AI fees from Builtiz.',
  example: {
    signup: 'New here? Choose Create account when you connect.',
    intro: 'You need a Builtiz account to save drafts. No social account needed.',
    allow: 'Choose "Drafts only" before you press Allow.',
    existing: 'Already connected? To turn off scheduling, open Settings, then AI assistants. Choose Change, Drafts only and Save changes.',
    send: 'Open “See what to ask your assistant” and copy the message into your chat.',
  },
  asks: {
    q: 'Can my assistant post for me?',
    a: 'With “Drafts only”, it can’t schedule or post. If you turn on scheduling, your assistant can post to the accounts you choose. It should ask first, but Builtiz can’t see your chat.',
  },
} as const;
