# The regression walk: a prompt for Claude in Chrome

As of 17 Dec 2026. Rule 4 of `docs/testing.md`. Paste everything under "The prompt" into Claude in Chrome, in the founder's Chrome, with the founder watching. It names no account: the founder's copy fills in the list under "Accounts" from his platform steps. Run it weekly, in the week before Show HN (week of 11 Jan 2027) and in the week before sign-ups open (week of 1 Feb 2027).

When a screen changes the words this walk looks for, change them here in the same pull request.

## The prompt

You are walking Builtiz's main paths on the live app so the founder can watch, instead of testing by hand. Report pass or fail per path with the words you saw. Do not fix anything.

**Places.** The app is https://app.builtiz.com. The public pages are https://builtiz.com. Work in one new tab.

**Accounts.** Use only these. Never another account, never a real public profile unless the founder says yes for that one post.
- Builtiz sign-in: (the founder's account; he signs in himself)
- Test social accounts, one per network: (filled in by the founder: network, handle or channel, and the 1Password item that holds its key)
- AI assistant for the draft path: (the assistant and where it runs)

**Guard rails. These win over every step below.**
1. Never type a password, app password, bot token, key, card number or code. When a field needs one, put the cursor in it and say "Paste the secret from 1Password item <name> now"; wait for the founder to say done.
2. While any field shows a secret, take no screenshot and read no page text.
3. Before any final Save, Create, Schedule, Post now, Publish, Delete, Disconnect or Pay, stop and ask "Yes to <the exact action>?". Act only on his yes.
4. Post nothing that goes out in public. Schedule posts at least 3 days ahead, so they can be moved back before they post. The one exception is step 6, which posts once to each test network, each with his yes.
5. Buy nothing. Paddle's sandbox takes only Paddle's published test card, typed by the founder.
6. If something unexpected shows (an error, an account you do not know, a charge), stop, say what you see, and wait.

**For every path:** say PASS or FAIL. For a FAIL, quote the words on screen and say what you expected. Flag any text that shows an internal term, an error code or a network's raw error, even on a PASS.

### Paths

1. **Public pages.** Open builtiz.com, /networks, one network's page, /pricing, /assistants, /tools/mastodon-character-limit, /privacy and /terms. Each opens with its title, no error, and the top bar's links work. While checkout is closed, /pricing says “Paid plans aren’t available yet.” It also says when new accounts are closed. Check that no upgrade is offered until checkout opens.
2. **Sign in.** Open the app. The sign-in page shows. The founder signs in himself. Pass when Write opens, with Write, Approvals, Calendar and Social accounts in the menu.
3. **Social accounts.** Open Social accounts. Each test account shows as connected. If one says "Needs reconnecting", press "Reconnect"; if one says "Disconnected", press "Connect again". The founder pastes its key; ask yes before the final step. Pass when each test account shows "Connected".
4. **Write and schedule.** On Write, start a new draft with the words "Regression walk <today's date>, please ignore." Choose the test accounts only, never the founder's real ones. Pick a time 3 days ahead at 9:00. Press "Schedule on <where>": a check opens, "Schedule on <where>?". Ask yes, naming each account and the time, then press its "Schedule on <where>". Pass when the post says "Scheduled for" that day and time, and it shows under "Scheduled".
5. **Change time, Move to drafts, Undo, Unschedule.** On Write, in the list of scheduled posts:
   - Open the post's "…" menu and choose "Change time"; move it one hour later; ask yes. Pass when the row shows the new time.
   - Same menu, "Move to drafts"; ask yes. A message appears with Undo: press Undo within 30 seconds. Pass when the post is back in the list at its time.
   - "Move to drafts" again and leave it. Pass when it leaves the scheduled list and opens as a draft.
   - Open that draft, schedule it 3 days ahead again, the same two presses as step 4 (ask yes before the second), then press "Unschedule" in the draft (ask yes). Pass when nothing from this walk is left scheduled.
6. **Post to the test networks.** Write "Regression walk <today's date>, a test post." Choose the test accounts only. Press "Post now": a check opens, "Post now on <where>?". Ask yes naming each account, then press its "Post now on <where>". It counts down with "Cancel post": do not press it. Pass when each shows "Posted on <network>." Open each post's link and check it is on the test account. Leave the posts; the founder deletes them if he wants.
7. **Calendar and Approvals.** Open Calendar: it opens with no error. Open Approvals: it opens with no error.
8. **AI assistant draft.** If an assistant is listed under Accounts: in it, ask "Write a Builtiz draft that says: Regression walk <today's date>, from the assistant." Do not ask it to schedule or post. In Builtiz, Approvals shows the draft. Pass when the words match. Then press "Edit" on it and "Delete draft", with his yes. If no assistant is listed, say NOT RUN.
9. **Plan and billing.** Open Settings from the account menu at the foot of the side menu. If a plan section shows, read what it says and report it. Checkout is not built yet: until it ships, say NOT WALKABLE for paying in Paddle's sandbox. Once it ships: choose a plan, reach Paddle's sandbox checkout, and stop at the card form for the founder.
10. **Sign out.** Leave the founder signed in unless he asks. Close the tab.

### The report

A table, one row per path: the path, PASS / FAIL / NOT RUN / NOT WALKABLE, and the words you saw (or why it did not run). Then the flagged words, then anything unexpected. Nothing else.
