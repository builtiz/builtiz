# Telegram: facts sheet

As of 8 Dec 2026. Facts only, each with its source and the day it was read; the plan and the questions are in `questions.md`. Read on 8 Dec 2026 from Telegram's own pages: the Bot API reference (https://core.telegram.org/bots/api, version 10.5 of 22 Nov 2026), the bots FAQ (https://core.telegram.org/bots/faq), bot features (https://core.telegram.org/bots/features), Telegram Login (https://core.telegram.org/widgets/login and `/widgets/login-legacy`) and the Bot Developer Terms (https://telegram.org/tos/bot-developers). The reference page is 640 KB and was read in parts: where a method is said to be missing, that means "not found in what was read".

## 1. How a bot posts

- A bot posts with `sendMessage(chat_id, text)`. `chat_id` is a number, or `@username` for a public channel. "On success, the sent Message is returned", with `message_id` ("Unique message identifier inside this chat"), `chat` (with `username` when public) and `date` (`#sendmessage`).
- **Length:** "Text of the message to be sent, 1-4096 characters after entities parsing" (`#sendmessage`). Entity offsets and lengths are counted "in UTF-16 code units" (`#messageentity`). That the 4,096 is UTF-16 code units too is not stated; to be confirmed in the live check.
- **Formatting:** `parse_mode` is `MarkdownV2`, `HTML` or legacy `Markdown`, or `entities` instead. MarkdownV2 needs `_ * [ ] ( ) ~ \` > # + - = | { } . !` escaped everywhere outside entities; HTML needs `<`, `>`, `&` escaped (`#formatting-options`). With neither, the text is sent as written and Telegram itself turns links, @usernames and hashtags into entities.
- **Link preview:** Telegram builds it. `link_preview_options` has `is_disabled`, `url` ("If empty, then the first URL found in the message text will be used"), `prefer_small_media`, `prefer_large_media`, `show_above_text` (`#linkpreviewoptions`).
- **Other options:** `disable_notification` ("Users will receive a notification with no sound"), `protect_content` (no forwarding or saving), `message_thread_id` (forum topics).
- **No idempotency key.** sendMessage takes no key, and the docs name no way to deduplicate a send. The only dedupe the docs name is for updates (`update_id`).

## 2. Answers and limits

- Every answer is JSON with `ok`; a failure has `description` and an `error_code` whose "contents are subject to change in the future", and may have `parameters.retry_after` ("the number of seconds left to wait before the request can be repeated") or `parameters.migrate_to_chat_id` (a group that became a supergroup) (`#making-requests`, `#responseparameters`).
- The words of an error (`Forbidden: bot is not a member of the channel chat`, `Bad Request: chat not found`, `Too Many Requests: retry after N`) are not documented; they are known from libraries and forums only. A connector reads `error_code` and `retry_after` first and the words only as a hint.
- **Limits** (FAQ, "My bot is hitting limits"): "In a single chat, avoid sending more than one message per second"; "In a group, bots are not be able to send more than 20 messages per minute"; a bot cannot "broadcast more than about 30 messages per second" without paid broadcasts. Builtiz posts a few times a day per channel, far under all three.

## 3. Reading back a post (exactly once)

- **No method reads a channel's history or a message by its id.** The full method list (read 8 Dec, every `h4` of the reference) has `getUserPersonalChatMessages` (a person's personal chat only, not a channel) and, for a message by id, only methods that change or copy it: `forwardMessage(s)`, `copyMessage(s)` (each makes a new message), `editMessage*`, `deleteMessage(s)`, `setMessageReaction`, `pinChatMessage`.
- Updates: "All bots, regardless of settings, will receive: … All messages from channels where they are a member" (FAQ, "What messages will my bot get?"). `channel_post` is a "New incoming channel post of any kind" (`#update`). Whether a bot gets a `channel_post` for the posts it sent itself is **not documented** (searched 8 Dec; no source either way). The docs say bots do not get their own reactions or votes in others' polls.
- `getUpdates` with no `offset` returns "updates starting with the earliest unconfirmed update"; an update is confirmed only "as soon as getUpdates is called with an offset higher than its update_id" (`#getupdates`). So reading without an offset takes nothing away from another reader of the same bot. It returns every kind of update, a bot's private chats included, unless `allowed_updates` is given, and that setting stays on the bot.
- Updates come either from `getUpdates` or from a webhook, never both: "You will not be able to receive updates using getUpdates for as long as an outgoing webhook is set up", and they "will not be kept longer than 24 hours" (`#getting-updates`).
- **So:** a send whose answer is lost cannot be checked by its key, and can be checked by its words only if a bot sees its own posts as updates. Until the live check shows that, the honest rule is `check: 'none'`: the post is marked unclear and the person looks at the channel (as LinkedIn past its reads); Builtiz never sends it again on its own.

## 4. Editing and deleting

- `deleteMessage`: "A message can only be deleted if it was sent less than 48 hours ago"; "Bots granted can_post_messages permissions can delete outgoing messages in channels" (`#deletemessage`). The live check deletes its post this way.
- `editMessageText` returns the edited message. Builtiz edits nothing.

## 5. Who the bot is, and who owns the channel

- **Every call carries the token in its address:** `https://api.telegram.org/bot<token>/METHOD_NAME` (`#making-requests`). A logged address, an error that quotes it, or a file address (`/file/bot<token>/…`, for a channel's picture) leaks the token.
- A bot token looks like `123456:ABC-DEF…`; "it can be used by anyone to control your bot" (features, "BotFather"). BotFather's `/token` makes a new one; the old one stops working. ("If your existing token is compromised or you lost it for some reason, use the /token command to generate a new one", features, "Generating an authentication token", read again 8 Dec 2026.)
- `getMe` answers the bot (since 10.5 a `BotFullInfo`). `getChat` answers the chat. `getChatMember` "is only guaranteed to work for other users if the bot is an administrator in the chat". `ChatMemberAdministrator.can_post_messages`: "True, if the administrator can post messages in the channel …; for channels only" (`#chatmemberadministrator`).
- `my_chat_member`: "The bot's chat member status was updated in a chat", with `from`, the "Performer of the action" (`#chatmemberupdated`). A bot learns a private channel's id this way, from its updates.
- **In a channel, a post shows as the channel**, not as the bot: `Message.from` "may be empty for messages sent to channels"; an author's name shows only as `author_signature` when the channel signs posts. In a group, a bot's message shows under the bot's name.
- Deep links: `t.me/<bot>?start=<payload>` and `t.me/<bot>?startgroup=<payload>` are documented, payload up to 64 of `A-Z a-z 0-9 _ -` (features, "Deep linking"). A link that adds a bot to a channel with rights (`startchannel`, `admin=`) is used by bots in the wild but **not documented** on these pages.
- **Telegram Login** is now OpenID Connect: an ID token with `id`, `name`, `preferred_username`, `picture`, checked against `https://oauth.telegram.org/.well-known/jwks.json`; the return addresses are set in BotFather (`/widgets/login`). The older widget signs its fields with the bot token's SHA-256 as key (`/widgets/login-legacy`).

## 6. Terms for bot developers (https://telegram.org/tos/bot-developers)

- 4.3: no collecting or processing "data beyond what is essential for the operation of your services"; scraping public groups or channels is barred.
- 4.4: "Make sure user data is always encrypted at rest and stored separately from its encryption key" (Builtiz's sign-ins already are, `TOKEN_KEYS`).
- 4.2: delete user data on request and when no longer needed.
- 4.5: "any actions taken by others who authenticate using your credentials will be deemed as taken by you."
- 5.2(b), (f): no unsolicited messages; never work around Telegram's limits.
- Nothing bars one service bot from posting for many people.

## 7. What others do

- Postiz: one bot per installation, its token in `TELEGRAM_TOKEN`; the person adds that bot to their group or channel as an admin (https://docs.postiz.com/providers/telegram, read 8 Dec). Ideas only, no code.

## 8. Not confirmed, for the live check

1. Whether a bot gets `channel_post` updates for its own posts (decides `check: 'none'` or `'words'`).
2. How the 4,096 counts: UTF-16 code units, code points or what people see (send 4,096 UTF-16 units with emoji, then 4,097).
3. The exact words and codes of: a bot removed from the channel, a bot without "Post messages", a channel that does not exist, a revoked token, a 429.
4. Whether leading and trailing spaces and line breaks are kept.
5. That a channel post shows as the channel, with no bot name.
6. Whether `getUpdates` with no offset answers the oldest 100 pending updates (the review recalled so), and whether a second `getUpdates` cuts short another app's long poll on the same bot (also recalled).
7. What `getChat` answers for a group's old id after it became a supergroup (`migrate_to_chat_id`).
