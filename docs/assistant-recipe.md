# Adding or re-checking an AI assistant

As of 12 Dec 2026. Read this before you add an assistant to builtiz.com/assistants and to Settings › AI assistants, or re-check one. It runs as a slice, in the phases of `docs/slice-recipe.md`; this file adds what is particular to an assistant. ChatGPT's page (#127, #128) is the worked example; Claude Code's (12 Dec) for a terminal assistant, Codex's (12 Dec) for one command that adds Builtiz and signs in, Claude's (12 Dec) for a web assistant that signs in from a chat. The page template is in `docs/site-guide.md` ("AI assistant"), the words in `docs/ui-copy.md`.

Each line below cost a back-and-forth with the founder on 10 Dec. Following it, he does four things: sends the kickoff, answers one batch of decisions, presses Allow on Builtiz's screen, and says yes to each permanent delete. A terminal assistant adds one: once, Screen Recording for Claude in macOS's settings. Claude on the web adds two (12 Dec): Claude in Chrome cannot open claude.ai's Settings or Plugins, so he removes and adds Builtiz there himself, and he presses claude.ai's own prompts. Claude Code and Codex sign in from the shell (`claude mcp login`, `codex mcp login`), so he types nothing inside them.

## 1. Start with one message from the founder

A permission written in a file does not count. His yes must be his own message, in the session that acts on it, naming each action. If the session was started without it (by another session, or with a shorter message), send him this block, with the assistant's name filled in, and wait:

```text
Add <assistant> to builtiz.com end to end, by docs/assistant-recipe.md, and do the walk yourself in my Chrome or Terminal.
For this session you may, on my accounts: remove any old Builtiz from <assistant>, add Builtiz with everything its form
or command takes, ask it to draft and schedule test posts a week out and unschedule each one at once, and change its row
in Builtiz Settings. Never post now. I press Allow on Builtiz's screen myself, and I say yes to each delete when you ask.
```

That kickoff already covers removing and adding the assistant's Builtiz: never ask again for those. Only his Allow presses and his yes to each delete stay his.

Read every result yourself: the assistant's chat or terminal, Builtiz Settings, Approvals. Never ask him to report what a screen shows.

## 2. The order

Finish one assistant end to end before you start the next.

1. **Research.** Read the maker's own setup page today and date it in `source`. Note what the person must give it: a name, an address, an icon, a sign-in setting, a config line. Write the page you would make with no limits first, then cut it to what is true. Bring both, with the connected pieces, to the founder in one batch.
2. **Plan the walk so nothing needs deleting halfway.** Start clean: remove the old Builtiz the assistant's own way (its menu on the web; `claude mcp remove builtiz` and the like in a terminal), with his yes. Then add it once, with everything it takes. A re-add can skip screens a first add shows: ChatGPT reused the sign-in and skipped both its card and Builtiz's Allow, so a re-add never proves the first-add path.
3. **Walk it, and capture as you go.**
   - A web assistant: Claude in Chrome, in his Chrome. On claude.ai it refuses Settings, Customize and Plugins under any permission setting (12 Dec), so removing and adding Builtiz there is his: watch read-only with computer use (Chrome is granted at "read"), or read his screenshots. The chats are yours (claude.ai/new works).
   - A Claude app's own permission prompts ("Reconnect" on a claude.ai card, "Allow once" in its box) are always his, even with his OK in the chat.
   - Builtiz's Allow can open where Claude in Chrome does not see it, even after "Reconnect" in the walk's tab (12 Dec, the first Allow). Ask him to stop at Allow and say so before he presses it, and read its title and address first.
   - claude.ai's chats have a "Permission mode" ("Auto" or "Manual"). On "Manual", Claude showed its own box before a tool; on "Auto", the 12 Dec walk saw none. Note which one each chat used.
   - Test chats count toward the plan's weekly limit. Keep them few.
   - A terminal assistant: run its shell sign-in (`claude mcp login builtiz`) with `run_in_terminal`, in a tab he can see; it opens Builtiz's Allow screen, which he presses, and always prints the link too. Read the tab with `read_terminal`. `run_in_terminal` cannot type into a program already running there, so for an assistant with no shell sign-in, send him the exact keys in one message.
   - "Connected" is not "signed in": `claude mcp list` says "Connected" before any sign-in, because Builtiz's free tools answer without an account, and claude.ai says "Connected" too, while its "Sign-in required" stays after Allow. Prove a sign-in by the new row in Settings and a draft marked "From <assistant>".
   - Once it is signed in, run the test prompts yourself where the assistant has a one-shot mode: `claude -p "<prompt>" --allowedTools "mcp__<server>__<tool>,…"` uses its saved sign-in (proven 10 Dec with Builtiz's `list_social_accounts`). Put the prompt first, and start a fresh session for each prompt rather than `-c`. Each run costs money, so run only the prompts the page needs. Run it in his tab with `run_in_terminal`, so the capture shows the real answer.
   - Never pass `--tools ""` or `--setting-sources project,local` to a test run. The first turns off tool search, so every claude.ai connector's tools load at once (three runs cost as much as about a hundred normal ones, 12 Dec); the second drops the servers added for every project, Builtiz included. To keep his hooks and other servers out of a chat picture, pass Builtiz itself with `--strict-mcp-config --mcp-config '{"mcpServers":{"builtiz":{"type":"http","url":"…/mcp"}}}'`: it keeps the saved sign-in (12 Dec).
   - Codex's one-shot is `codex exec` (11 Dec). Before any run that calls a tool, give it a profile of its own (`codex exec -p <name>`) with `enabled_tools` without `post_now` and `features.apps = false` (the person's ChatGPT apps reach Codex as tools, `post_now` included), plus `tools.<tool>.approval_mode = "approve"` for `schedule_post` and `unschedule_post` when his approvals are "never". Continue with `codex exec resume <session id> "<prompt>"`, and run it from an empty folder outside the home folder (`-C <folder> --skip-git-repo-check`): it prints its folder and every shell command it runs.
   - Check that Screen Recording works before the walk (a test `screencapture` of one window), and take the pictures during the walk, not after it. `screencapture -l <id>` fails on a window on another Space ("could not create image from window"): use computer use's `app_screenshot` or `app_zoom` there.
   - Capture each screen the page will show: the filled form (not submitted), or the command and what it prints, or the config lines; then the first-add screens and the chat.
   - Note the name the assistant gives itself and the address it returns to: the capture job needs both (`allow` and `returnTo` in `lib/site-captures.json`). For an assistant that signs in with a client metadata document (Claude Code), `allow` is that file's `client_name` and `returnTo` the walk's `redirect_uri`. Builtiz's own Allow and Approvals screens come from that job (`allow-{id}` and `approvals-{id}-phone`, `pnpm --filter @builtiz/e2e captures`), never from a walk.
4. **Try it.** Ask the assistant: "Save 2 drafts in Builtiz, one for Builtiz's Bluesky and one for its X. Each says that Builtiz now posts to Telegram channels and Discord channels too." Name Builtiz and say save: on 12 Dec, "Draft a post…" made Claude on the web write the posts in the chat and ask whether to save them. Then schedule one for a week out and unschedule it at once. Change its row in Settings and try again: after a "Drafts only" Allow, the assistant needs a new sign-in before it can schedule (Codex said "Insufficient scope" until then, 11 Dec), so walk both or say which. Check that it is still signed in 20 minutes later.
5. **Build.** Fill the data and draw nothing by hand:
   - `lib/site-assistants.ts`: `lastTested` as the walk's day in UTC (a day ahead of UTC hides the page; 90 days later it hides again, and `pnpm check:copy` warns from day 75), the Settings step (`copy`, and `download` when it takes a file), and a dated comment on what the walk showed. Change `step` and `steps` only where the walk differed.
   - `lib/site-assistant-pages.ts` `connect`: the steps by kind, each with a `see:` line from the walk; `tryIt`; `fixes`, one for each thing that went differently; `chat` when the assistant has one; the pictures, each with its alt and the day it was taken.
   - A step kind that does not exist yet is added to `ConnectStep`, and the build fails until the page draws it. A command to run is `command` (Claude Code's two, 12 Dec; Codex's one, which also signs in), and any step's `prints` quotes the line the terminal prints back: leave out a printed line with a word `docs/ui-copy.md` bars (Codex's "OAuth" line), or add the word to `ASSISTANT_QUOTED_LABELS` when the person must look for it ("Successfully logged in."). A command inside a sentence goes between backticks, so the page and Settings draw it in the terminal's type. Write Builtiz's address as `{address}` in a field, a command or a printed line: `connectWith` fills it in one place.
   - The assistant's test in `lib/site-assistants.test.ts` holds the page and Settings to the same labels and files.
6. **Check it as a person.** Look at 375 and 1280 px, with real clicks: every Copy, every download, every link to the fixes. Then Settings › AI assistants in a local app, signed in as the e2e person (`apps/e2e/tests/person.ts`, a test account on localhost only): pick the assistant in the select.
7. **Run the reviews unasked:** a Fable copy review (`docs/ui-copy.md`), a UX review and a design review, and a code review if code changed. Weigh each finding. Show the founder the page once they are quiet.
8. **Clean up.** Ask once to delete the test drafts. Leave one Builtiz in the assistant and one row for it in Settings. Tell him which test chats stay in his history.
9. **Records:** the Register row, the Task Board card, `docs/PROGRESS.md`, the pull request's body, and each doc the change makes untrue (`docs/site-guide.md`'s "AI assistant" section; `docs/design-system.md` for a new step kind).

### Using the shared connection guide

Claude, Claude Code, ChatGPT and Codex share one template. To add a verified guide, spread `...connectionGuide('Open a new chat and send this message.', { setup: 'Web' })` into its `connect` data in `apps/web/lib/site-assistant-pages.ts`. Choose the setup surface the guide actually covers (Web, Terminal, Editor or Desktop). Replace the introductory sentence with the client’s actual instructions, including any required tool mention. This supplies the shared read-only question in place of the old draft prompt.

Keep `command`, `path`, `press` and `allow` steps in the order observed. The template renders both permission labels from Builtiz. Keep the allow step’s own text short and include any client-specific return step. Optional form pictures belong beside the relevant fields. The examples use the shared calendar and network copy. A release example uses that assistant’s own attributed Approvals capture when available.

Add a case to `site-assistant-guide.test.ts`. Keep test dates and observations in verification records. Check that neither the visible guide nor its help or captions expose those notes. Check both registration states, the copied address, an empty account list, phone widths and keyboard navigation. The template, screenshots and account-list check do not replace a real client verification or change its date.

## 3. Pictures

A chat, a terminal or a screen drawn in HTML is never shown as if real (`docs/design-system.md`). Each picture is a real capture, with the day of the walk.

One rule for every assistant's page (Register 12 Dec, 6):

1. Anything typed is text with Copy: a command, an address, a message to send. No picture of a terminal.
2. A click in the assistant's own app gets a picture only where one line of words cannot say it.
3. Builtiz's own screens (Allow, Approvals) are each a real capture, from the capture job.
4. One chat picture per page, taken during the walk. It is never retaken on its own, only with the next walk.

- **The browser:** Claude in Chrome's `zoom` with `save_to_disk` gives about 1.2 M pixels. Hide the assistant's header, message box and fades for the capture, and say so in the code comment. Join tall pieces at an empty row with ffmpeg `vstack`.
- **A terminal:** `screencapture -l <window id>` of the Terminal window, cropped to the command and what it prints. It works only once he gives Claude Screen Recording in macOS's settings (his one toggle; ask in the decisions batch); without it, `screencapture` prints "could not create image from display". No user name, folder path or other window in the frame. A chat goes on the page at 34rem, so take it about 64 columns wide: a 104-column take drew its words at 8 px (12 Dec). A step may instead quote the printed line in its `prints:`, with no picture, as Claude Code's and Codex's do (Register 12 Dec); Codex's walk took none, as Screen Recording was still off.
- **Mark the fields:** a box round each field to fill, in Builtiz's orange (`drawbox=…:color=0xFF4F00@1:t=5`).
- **Save:** lossless webp (`cwebp -lossless -z 9`) in `apps/web/site-pictures/assistants/`.
- **Read every word in the picture against `docs/ui-copy.md`.** An assistant's own draft can carry a word the site keeps off; it did twice on 10 Dec. Retake with a clearer ask, or crop, rather than edit the picture.
- **No personal details:** no names, email addresses or other people's accounts. The samples are about Builtiz itself, from Builtiz's own accounts.
- **See how the assistant shows Builtiz in a chat.** ChatGPT showed a broken picture until Builtiz was added with its icon.

## 4. Safety

- For a test schedule, show the exact text, account names and time. After confirmation, pass only those accounts in `socialAccountIds`, even when the draft has the same selection. If the tool list still describes that field as optional, refresh it.
- Add files in Builtiz. Read the draft again before showing the person what will go out. Do not send attachments as extra tool fields.

- Never ask an assistant to post now. Schedule test posts a week out, and unschedule each one at once. A test schedule still counts toward the 10 a day after it is unscheduled.
- Before any one-shot run, list the assistant's tools by name, and stop if `post_now` is among them.
- Never type a password of his. A sign-in that asks for one goes to him.
- A permanent delete (an app in the assistant, the test drafts) needs his yes at that moment, even though the kickoff names it. Ask once for each, naming what goes and that it can't be undone.

## 5. Done means

- The page and Settings say the same thing, and the test holds them to the same labels and files.
- `pnpm typecheck`, `pnpm build`, `pnpm test`, `pnpm check:copy` and `pnpm check:captures` pass.
- The reviews are quiet, and the founder has seen the page once.
- The test drafts are gone, and the records are current.
