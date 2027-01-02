/** Single registry for the public guides and Settings. Only named shortcuts expire.
 * The general setup works independently of the test dates. See docs/assistant-recipe.md.
 */
import { ADDRESS, type AssistantStep, type PickerChoice } from './assistant-step';

export { ADDRESS, stepWith, type AssistantStep, type PickerChoice } from './assistant-step';

/** Use the same sign-in challenge for initial setup and recovery. */
export const SIGN_IN_ADDRESS = `${ADDRESS}?auth=required`;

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
    lastTested: '2027-01-02',
    method: 'command',
    step: { words: 'Choose an AI that can use tools. In a trusted project, run `opencode mcp list` first. If you see `builtiz`, skip this command. Adding it again can replace its address across projects.', copy: `opencode mcp add builtiz --url "${SIGN_IN_ADDRESS}"` },
    steps: [{ words: 'Check the address in `opencode mcp list` against the one above. If the address differs, stop and check your project and profile settings. If it matches, run this even if OpenCode already says connected. Review access in your browser.', copy: 'opencode mcp auth builtiz' }],
    checkHint: 'Open a new chat in OpenCode and ask this question. When you later ask OpenCode to save a draft, look for "From OpenCode" in Approvals.',
    recovery: 'Run `opencode mcp list`, then `opencode mcp auth list`. If Builtiz still needs sign-in, check the address in your active settings file and run `opencode mcp auth builtiz` again.',
    source: { url: 'https://opencode.ai/docs/mcp-servers/', readOn: '2027-01-02' },
  },
  {
    id: 'perplexity',
    name: 'Perplexity',
    lastTested: null,
    step: {
      words: 'Open Plugins in the sidebar. Choose "Add custom", then "Add MCP connector" and "Remote". Name it Builtiz and paste this address. Use a personal connection. If your workspace restricts custom connections, check with its owner.',
      copy: ADDRESS,
    },
    steps: [{ words: 'Under "Advanced", choose "OAuth" and "Streamable HTTP". Read the notice, tick the box and select "Add as plugin". Choose "Connect" on the plugin page if asked. Sign in to Builtiz and review access.', copy: null }],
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
    step: { words: 'In the current Grok Build desktop app, open the Agents Window for your project. Use .cursor/mcp.json for this project. Add the "builtiz" entry under "mcpServers". Keep any existing entries. Save the file and restart Grok Build.', copy: `{ "mcpServers": { "builtiz": { "url": "${ADDRESS}" } } }` },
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
      words: 'Open a local project in the Microsoft VS Code desktop app with Copilot enabled. Select Copilot. Open the Command Palette and run "MCP: Add Server". Choose "HTTP (HTTP or Server-Sent Events)", paste this address and name it builtiz. Choose "Global", then "Copilot Global" to use it across your workspaces.',
      copy: ADDRESS,
    },
    steps: [{ words: 'Review any server trust prompt. When Copilot asks you to sign in to Builtiz, follow the prompt, choose what it may do, and press Allow.', copy: null }],
    source: { url: 'https://code.visualstudio.com/docs/agent-customization/mcp-servers', readOn: '2026-12-31' },
  },
  {
    id: 'antigravity',
    name: 'Google Antigravity',
    // https://antigravity.google/docs/cli/gcli-migration/
    lastTested: null,
    method: 'command',
    step: {
      words: 'Install the Antigravity CLI and make sure agy runs in your terminal. Run this command to add Builtiz for all projects.',
      copy: `agy mcp add --type http builtiz ${ADDRESS}`,
    },
    steps: [
      { words: 'Open the Antigravity CLI with agy and sign in to your Google account. Type /mcp, select Builtiz and choose "Authenticate".', copy: null },
      { words: 'Sign in to Builtiz in your browser and choose what to allow. If prompted, paste the browser code into your Antigravity prompt.', copy: null },
    ],
    recovery: 'In the Antigravity app, open Plugins, then Installed. Under MCP Servers, choose Authenticate next to Builtiz. If MCP Servers is hidden, switch to the Software Engineering layout.',
    source: { url: 'https://antigravity.google/docs/mcp/', readOn: '2026-12-31' },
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
    lastTested: '2027-01-01',
    setupLink: { href: 'https://gemini.google.com/apps', label: 'Open Gemini', action: 'copy-and-open' },
    step: {
      words: 'You need a personal Google account with History on. You must be 18 or older and in the US. Open Gemini in English on a computer. In Settings, choose "Connected Apps". If you don’t see it, open "Personal Intelligence" first.',
      copy: ADDRESS,
    },
    steps: [
      { words: 'Under "Custom apps", add a custom app. If you see "Connectors", choose "Create custom app". Paste the address, review the warning and choose "Next". Builtiz may call this connection Google.', copy: null },
    ],
    checkHint: 'Return to Gemini, save the custom app and choose "Connect". Type @, select Builtiz and ask this question. Later, review each action before choosing "Allow once". Find drafts marked "From Google" in Approvals. Canceling can require a separate approval. Check Scheduled in Builtiz to confirm the post is gone.',
    recovery: 'If Builtiz is missing from the chat, open Connected Apps in Gemini and check that Builtiz is on.',
    source: { url: 'https://support.google.com/gemini/answer/17209137', readOn: '2027-01-01' },
  },
  {
    id: 'zed',
    name: 'Zed',
    // UNTESTED.
    lastTested: null,
    step: {
      words: 'In the Zed editor, open Settings, then AI, then MCP Servers. Press "Add Server", then "Add Remote Server", and paste this address.',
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
    // The custom flow is documented. Browser sign-in and tool access need a real test.
    lastTested: null,
    step: { words: 'Open "grok.com/connectors" in a personal account. Choose "New Connector", then "Custom". Paste the Builtiz address below.', copy: ADDRESS },
    steps: [{ words: 'Follow the sign-in prompt. Check that Builtiz opens and review the permissions. If your team manages connections, check with your workspace owner first.', copy: null }],
    source: { url: 'https://docs.grok.com/grok/connectors', readOn: '2026-12-31' },
  },
  {
    id: 'mistral-vibe',
    name: 'Mistral Vibe',
    lastTested: '2027-01-02',
    setupLink: { href: 'https://chat.mistral.ai/connections', label: 'Open Mistral Vibe', action: 'copy-and-open' },
    step: {
      words: 'You need permission to manage the organization. On Free, Pro and Max, the account owner has this by default. Open "Connectors" in the Vibe Work sidebar. Choose "New connector", then "Add custom connector".',
      copy: SIGN_IN_ADDRESS,
    },
    steps: [
      { words: 'Paste the address in "Server" and check the title is Builtiz. Wait for Vibe to check the address. If you see "No Authentication" and can’t select "OAuth2.1", stop. Vibe may list tools without access to your Builtiz account.', copy: null },
      { words: 'With "OAuth2.1" selected, choose "Add connector". Builtiz may call this connection mistral-mcp-client. Check that the return address belongs to Mistral before allowing access.', copy: null },
    ],
    checkHint: 'Select Builtiz in "My connectors" and choose "Try now". Ask this question and look for your social accounts or an empty list. If the connection expires, choose "Connect" again. When you later ask Vibe to save a draft, look for "From mistral-mcp-client" in Approvals.',
    recovery: 'If the request expires, open Builtiz in "My connectors" and choose "Connect" again. Don’t paste credentials into the chat or a custom header.',
    source: { url: 'https://docs.mistral.ai/vibe/work/web/connectors/mcp-connectors', readOn: '2027-01-01' },
  },
  {
    id: 'notion',
    name: 'Notion Custom Agents',
    lastTested: null,
    // The Custom Agent reuses the credentials of whoever established the connection, including for other users.
    step: {
      words: 'Use a private Custom Agent on a Business or Enterprise plan with manual runs. Ask your workspace owner to enable custom MCP connections if needed. Open Settings, then "Tools & access". Choose "Add connection", then "Custom MCP server". Name it Builtiz and paste this address.',
      copy: ADDRESS,
    },
    steps: [
      { words: 'Choose "Connect", then sign in to Builtiz when asked. Review and approve the permissions.', copy: null },
      { words: 'Keep the agent private and run it manually. Anyone who can use a shared agent may use the connected account. Review the tools and keep "Always ask" on.', copy: null },
    ],
    checkHint: 'Ask this question in a manual chat with your private Custom Agent.',
    source: { url: 'https://www.notion.com/help/mcp-connections-for-custom-agents', readOn: '2026-12-31' },
  },
  {
    id: 'figma',
    name: 'Figma Make',
    lastTested: null,
    step: {
      words: 'Use a Professional, eligible Education, Organization or Enterprise plan and a file you can edit. From the Figma Make chat, open "Connectors", then "Manage". Under "Created by you", choose "Create", name it Builtiz and paste this address.',
      copy: ADDRESS,
    },
    steps: [
      { words: 'Choose "Create", then "Connect". Use the default sign-in method and review access to Builtiz.', copy: null },
      { words: 'Keep the connection personal. In "Manage", enable only the tools you need and select "Ask to run". Tools that can change data start disabled.', copy: null },
    ],
    checkHint: 'In a Figma Make chat, select the Builtiz connection and ask this question.',
    source: { url: 'https://help.figma.com/hc/en-us/articles/38147204302743-Create-and-use-custom-MCP-connectors-in-the-Figma-agent-and-Figma-Make', readOn: '2026-12-31' },
  },
  {
    id: 'replit',
    name: 'Replit Agent',
    lastTested: null,
    step: {
      words: 'Open Settings, then "Integrations", then "Manage integrations". Choose "Add custom". Select "Add personal MCP server" if available. Name it Builtiz and paste this address as the Base URL.',
      copy: ADDRESS,
    },
    steps: [
      { words: 'Choose "OAuth". If your workspace requires a workspace connection, use individual account sign-in and limit who can use it. Choose "Finish" and sign in to Builtiz when asked.', copy: null },
    ],
    checkHint: 'Open Replit Agent and ask this question.',
    recovery: 'Ask the workspace owner about custom MCP availability if the Add custom option is missing.',
    source: { url: 'https://docs.replit.com/build/connect-via-mcp', readOn: '2026-12-31' },
  },
  {
    id: 'qwen-code',
    name: 'Qwen Code',
    lastTested: null,
    method: 'command',
    step: {
      words: 'Run this command from your local terminal in a project you trust. It adds Builtiz to Qwen Code for that project.',
      copy: `qwen mcp add --scope project --transport http builtiz ${ADDRESS}`,
    },
    steps: [
      { words: 'Open Qwen Code in the same project. Sign in to Qwen Code or use your existing AI connection.', copy: null },
      { words: 'If Qwen asks for approval, review its address and approve it in the prompt. You can also run this command from the project folder and restart Qwen Code.', copy: 'qwen mcp approve builtiz' },
      { words: 'Open /mcp to manage connections and sign in to Builtiz when asked.', copy: '/mcp' },
    ],
    checkHint: 'In Qwen Code, ask this question.',
    recovery: 'If the connection is missing, check your workspace trust, sandbox settings and plan.',
    source: { url: 'https://qwenlm.github.io/qwen-code-docs/en/users/features/mcp/', readOn: '2026-12-31' },
  },
  {
    id: 'kimi-code',
    name: 'Kimi Code CLI',
    lastTested: null,
    method: 'lines',
    step: {
      words: 'In a project you trust, open .kimi-code/mcp.json at the root of your repository. Add builtiz to the existing mcpServers and save the file.',
      copy: `{ "mcpServers": { "builtiz": { "url": "${ADDRESS}" } } }`,
    },
    steps: [
      { words: 'Open Kimi Code CLI in the same project and sign in to Kimi Code. Then type this to sign in to Builtiz in your browser and review the permissions.', copy: '/mcp-config login builtiz' },
    ],
    checkHint: 'Ask this question in Kimi Code CLI.',
    recovery: 'Type /mcp in Kimi Code CLI to check the connection.',
    source: { url: 'https://moonshotai.github.io/kimi-code/en/customization/mcp', readOn: '2026-12-31' },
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
  lead: 'Use your own AI assistant to draft posts for each network. No extra AI fees from Builtiz.',
} as const;
