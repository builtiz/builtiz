# Adding or re-checking an AI assistant

As of 31 Dec 2026, local preview. Read this before adding an assistant to the public directory and Settings › AI assistants. Follow the phases in `docs/slice-recipe.md` and the public-page rules in `docs/site-guide.md`.

The shared setup works with a compatible remote HTTP MCP client that can sign in through OAuth in a browser. The generic guide stays available even when no named client has current verification. Read the client's own documentation for setup, version, plan and workspace requirements. A named integration requires a current end-to-end test.

## 1. Start with one message from the founder

A permission written in a file does not count. His yes must be his own message, in the session that acts on it, naming each action. If the session was started without it (by another session, or with a shorter message), send him this block, with the assistant's name filled in, and wait:

```text
Add <assistant> to builtiz.com end to end, by docs/assistant-recipe.md, and do the walk yourself in my approved browser or terminal.
For this session you may, on my accounts: remove any old Builtiz from <assistant>, add Builtiz with everything its form
or command takes, ask it to draft and schedule test posts a week out and unschedule each one at once, and change its row
in Builtiz Settings. Never post now. I press Allow on Builtiz's screen myself, and I say yes to each delete when you ask.
```

That kickoff already covers removing and adding the assistant's Builtiz: never ask again for those. Only his Allow presses and his yes to each delete stay his.

Read every result yourself: the assistant's chat or terminal, Builtiz Settings, Approvals. Never ask him to report what a screen shows.

## 2. The order

Finish one assistant end to end before you start the next.

1. **Research.** Read the provider's official setup guide and date it in `source`. Check remote HTTP MCP and browser OAuth support, including plan, version and workspace requirements. Identify just the client-specific command or exception the person needs to connect Builtiz. Record the connected pieces and bring them to the founder in one batch.
2. **Plan one sign-in for the approved scope.** For an authorized scheduling test, choose “Allow scheduling” once and limit it to the approved test destination. Keep “Drafts only” for a draft-only request. If only “Drafts only” appears with Allow and Not now, the client requested drafts without posting. Check that sign-in separately from the saved Settings choice. Stop any scheduling test there and record the limitation. Do not expand access to other accounts. Preserve a working connection when the same client, identity and required permissions are already confirmed. Reuse the first connection evidence. A reconnect can skip the original consent screens. If a fresh install is needed, get approval before removing a connection.
3. **Walk it, and record the results.**
   - A web assistant: use the approved browser and account. On claude.ai, earlier tests required the founder to handle Settings, Plugins and its own approval prompts. Verify the current flow and record any exception.
   - A Claude app's own permission prompts ("Reconnect" on a claude.ai card, "Allow once" in its box) are always his, even with his OK in the chat.
   - Builtiz's Allow may open in another tab. Verify the title and address before the founder presses Allow.
   - claude.ai's chats have a "Permission mode" ("Auto" or "Manual"). On "Manual", Claude showed its own box before a tool; on "Auto", the 12 Dec walk saw none. Note which one each chat used.
   - Test chats count toward the plan's weekly limit. Keep them few.
   - A terminal assistant: run its shell sign-in (`claude mcp login builtiz`) with `run_in_terminal`, in a tab he can see; it opens Builtiz's Allow screen, which he presses, and always prints the link too. Read the tab with `read_terminal`. `run_in_terminal` cannot type into a program already running there, so for an assistant with no shell sign-in, send him the exact keys in one message.
   - "Connected" is not "signed in": `claude mcp list` says "Connected" before any sign-in, because Builtiz's free tools answer without an account, and claude.ai says "Connected" too, while its "Sign-in required" stays after Allow. Prove a sign-in by the new row in Settings and a draft marked "From <assistant>".
   - Once it is signed in, run the test prompts yourself where the assistant has a one-shot mode: `claude -p "<prompt>" --allowedTools "mcp__<server>__<tool>,…"` uses its saved sign-in (proven 10 Dec with Builtiz's `list_social_accounts`). Put the prompt first, and start a fresh session for each prompt rather than `-c`. Each run costs money, so run only the prompts the page needs. Read the actual answer in his tab.
   - Never pass `--tools ""` or `--setting-sources project,local` to a test run. The first turns off tool search, so every claude.ai connector's tools load at once (three runs cost as much as about a hundred normal ones, 12 Dec); the second drops the servers added for every project, Builtiz included. To keep the test isolated from his hooks and other servers, pass Builtiz itself with `--strict-mcp-config --mcp-config '{"mcpServers":{"builtiz":{"type":"http","url":"…/mcp"}}}'`: it keeps the saved sign-in (12 Dec).
   - Codex's one-shot is `codex exec` (11 Dec). Before any run that calls a tool, give it a profile of its own (`codex exec -p <name>`) with `enabled_tools` without `post_now` and `features.apps = false` (the person's ChatGPT apps reach Codex as tools, `post_now` included), plus `tools.<tool>.approval_mode = "approve"` for `schedule_post` and `unschedule_post` when his approvals are "never". Continue with `codex exec resume <session id> "<prompt>"`, and run it from an empty folder outside the home folder (`-C <folder> --skip-git-repo-check`): it prints its folder and every shell command it runs.
   - Record the required commands, client-specific compatibility conditions, sign-in result and answer. Keep observations in dated verification records. Screenshots are optional evidence, with private details excluded.
   - Note the name and return address the assistant supplies, then verify the consent request. Sign-in, a read-only account-list request and a saved draft verify more than a client claiming it is connected.
4. **Verify the handoff.** Use the same connection to list accounts, save two distinct fictional drafts and check both in Approvals. Reuse matching drafts and prior results for that client instead of creating duplicates. Confirm the saved grant and actual tool access independently. For a scheduling test, use one of those drafts and follow the exact review and confirmation steps below. Schedule once for a week ahead, unschedule immediately and check the saved record in Builtiz. Verify that no delivery remains pending and that the draft is available again. If either reply is missing, reconcile the record before any retry. Confirm the connection still works after 20 minutes. Record the permission level tested and any gaps. Keep the guide hidden until the full walk succeeds.
5. **Build.** Add or update one record in `apps/web/lib/site-assistants.ts` for both the public guide and Settings. Set `lastTested` to the walk's UTC date only after the real client passes. Keep `source.url` linked to the official help and `source.readOn` current. Store the short first action in `step`, additional necessary commands in `steps`, and any brief exception in the same record. Use `{address}` for Builtiz's configured address. Keep common consent, the connection check and the first draft prompt in the shared guide. Provider-specific numbered menu paths, forms and images do not belong in the guide.
6. **Check it as a person.** Look at 375 and 1280 px. Check Copy, the official help link, sign-in availability, the shared permission wording and the account-list result. Return to an already open Approvals list after the assistant saves drafts. Check that someone can find both drafts among older ones, distinguish same-minute saves by source, time and text, and tell what remains before posting. Verify that refreshing preserves manual choices and that new arrivals never join an approval batch silently. In Settings › AI assistants, use the same test account and confirm the named and generic setup options. The generic path must remain reachable with zero current named verifications.
7. **Run the reviews unasked:** a Fable copy review (`docs/ui-copy.md`), a UX review and a design review, and a code review if code changed. Weigh each finding. Show the founder the page once they are quiet.
8. **Clean up.** Ask once to delete the test drafts. Leave one Builtiz in the assistant and one row for it in Settings. Tell him which test chats stay in his history.
9. **Records:** the Register row, the Task Board card, `docs/PROGRESS.md`, the pull request's body, and each doc the change makes untrue (`docs/site-guide.md`'s "AI assistant" section and `docs/design-system.md` for changes to the shared setup).

### Using the shared connection guide

Offer a verified provider shortcut first when available. The same `setupLink` record drives Settings and the guide. `setupAction` only passes the canonical hosted MCP address to a provider. Keep the manual address or command and an official help link accessible. Use the provider’s normal setup page on a self-hosted copy. Confirm a connection from Builtiz’s list of active grants. A click or clipboard result only describes the handoff.

For Claude Code, check for Builtiz in `/mcp` on the same Claude account before adding a server. For ChatGPT, keep the address selectable if copying fails. For a general client, show optional JSON under its expected config key. Never include credentials or instruct the user to replace their entire file. Test the actual provider before enabling a new client or renewing its verification.

Start with the configured MCP address or the relevant terminal command, a link to the provider's current setup documentation, then sign in and review Builtiz's permission request. New connections start with Drafts only. Show the current posting choices again when reconnecting. Reading saved templates and account groups starts off and can be allowed separately in Settings. Choosing Allow again turns this access off. A normal session renewal preserves it. Ask the shared read-only question about connected social accounts. An empty list is a valid signed-in answer. A sign-in request or error needs recovery. Give one first-draft prompt that explicitly asks to save without scheduling or posting, and name Approvals as the place to review it.

For an existing connection, offer the first draft request and a link to Approvals before setup for another client. If tools are missing, suggest starting a fresh chat before reconnecting. Keep provider setup links in the shared registry.

For a new guide, check the category in `assistant-categories.ts`, search aliases in `assistant-search.ts`, and menu results in `guide-discovery.ts`. Check the same sample request and its network-specific wording in the homepage preview, both directories and the individual guides. Switch networks, follow the link back to the assistant and check that the same network stays selected. Test long names on a phone and check keyboard focus after closing the picker. Verify that the client appears in the correct filter and is reachable from the desktop and mobile menus without typing. Search only the clients already eligible for the surface. Keep eligibility and sign-in evidence separate for each product, even if several clients are tested in a single session.

Check for a product rename before adding a second entry. Recheck the new client’s setup and eligibility independently. Keep a distinct web client if it still exists. Only match a former name in search when its successor is visible.

Keep the original artwork and record its source. Use a product symbol in its published colors, including monochrome where appropriate. Store multi-layer artwork in `apps/web/public/brand/assistant-<id>.svg` or a local PNG. Check the directory, guide, navigation and Settings picker at phone, tablet and desktop widths. Never use a self-reported client name to assign a trusted logo to a grant or consent screen.

For a new client, update its shared record, example in `site-assistant-stories.ts`, original permitted mark in `assistant-logos.ts`, and coverage of each affected surface. Check the homepage, navigation, guide switcher, Settings, FAQ, page metadata and sitemap at both ends of the verification window. The six examples in `remoteSettings` are file formats, independent of named integrations. Match the field in the client's own settings. In particular, `url` and `httpUrl` can select different transports and `mcp` and `mcp.servers` belong to different configuration versions.

Verify the exact app and where it saves the connection. For example, check the settings file OpenCode reports and whether Qwen Code needs project approval before it can discover tools. Distinguish signing in to the assistant, trusting a server and allowing Builtiz access. Only show optional commands for the clients that need them. Check the guide, Settings and the homepage and directory links when a client becomes eligible or expires.

A vendor directory listing has its own review process. A custom MCP server can be set up without a listing where the user's plan and workspace permit it. A marketplace listing, local install command or successful tool discovery alone does not establish working OAuth, saved drafts or delivery. Keep the provider's install handler separate from the server address. Use browser approval for the selected account and keep existing server entries intact.

Named guides, named links and Settings entries appear only while `lastTested` is within 90 days, counted in UTC. `pnpm check:copy` warns from day 75. Keep the generic guide and address available on the configured site after the named verifications expire. Use the generic path to try another compatible client. An unnamed, untested or expired client receives no promise of compatibility.

Add or update regression coverage of the shared record, copied values, official links, permissions, connection check, first draft and both signup states. Include the all-expired and no-match cases. Local rendering and the official docs cannot establish real client compatibility or renew a verification date.

## 3. Pictures

The public assistant guides and Settings setup use selectable text, Copy buttons and official provider links. They need no setup screenshots. Keep any useful dated screenshots with the private verification evidence. Product demonstrations, including the Tour's registered Approvals capture, follow the existing capture checks in `docs/site-guide.md`.

## 4. Safety

- For a test schedule, show the exact text, account names and time. After confirmation, pass only those accounts in `socialAccountIds`, even when the draft has the same selection. If the tool list still describes that field as optional, refresh it.
- Add files in Builtiz. Read the draft again before showing the person what will go out. Do not send attachments as extra tool fields.

- Never ask an assistant to post now. Schedule test posts a week out, and unschedule each one at once. A test schedule still counts toward the 10 a day after it is unscheduled.
- Before any one-shot run, list the assistant's tools by name, and stop if `post_now` is among them.
- Never type a password of his. A sign-in that asks for one goes to him.
- A permanent delete (an app in the assistant, the test drafts) needs his yes at that moment, even though the kickoff names it. Ask once for each, naming what goes and that it can't be undone.

## 5. Done means

- The public guide and Settings use the same setup data and official links. The generic path is usable even without named guides.
- `pnpm typecheck`, `pnpm build`, `pnpm test`, `pnpm check:copy` and `pnpm check:captures` pass.
- The reviews are quiet, and the founder has seen the page once.
- The test drafts are gone, and the records are current.
