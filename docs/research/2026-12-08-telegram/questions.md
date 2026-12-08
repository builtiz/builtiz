# Telegram: questions for the founder (one batch)

As of 8 Dec 2026. Asked once. Decided before this batch (8 Dec, "1B"): Telegram is built before launch on the shared connector base, opens on the site only after its live check passes, and Reddit stays no. Facts and sources are in `study.md`.

## 1. Whose bot posts: Builtiz's one bot, or each person's own?

**Why it needs you:** it sets what a person does to connect, what Builtiz keeps, what runs on the hosted copy, and what happens to everyone if one bot is blocked.

**Found** (`study.md` 1, 3, 5, 6):
- A bot posts in a channel only as an admin with "Post messages". In a channel the post shows as the channel, not as the bot.
- A bot token controls the whole bot, and every call carries it in its address. BotFather's `/token` replaces it at once.
- A bot learns a private channel's id only from its own updates (`my_chat_member`, kept 24 hours), by `getUpdates` or a webhook, never both. Reading with `getUpdates` and no offset takes nothing away from another reader.
- Postiz runs one bot per installation, set by the installer.

**The same under A and B, so not a choice: what a person sees when an answer is lost.** Telegram has no key that makes a second send safe and no way to read a channel or a message back (`study.md` 3). Until the live check shows a bot sees its own posts as updates, a post whose answer was lost shows as unclear ("Check your channel"), as on LinkedIn, and is never sent again by Builtiz. If it does, a follow-up settles it by its words. A lost answer is rare: one short call per post.

| Option | For | Against | Cost |
|---|---|---|---|
| **A. Each person's own bot.** 1: in BotFather, `/newbot`, a name and a username; it answers a token. 2: in the channel, Administrators, add the bot, keep "Post messages". 3: in Builtiz, Connect Telegram, paste the token. 4: pick the channel from the list Builtiz reads from the bot's updates, or type `@channel` for a public one | Fits the paste-and-connect form Bluesky uses: no new kind of sign-in, no webhook, nothing on Render. Who holds the token and made the bot an admin there owns the channel's say, so no extra proof is needed. One person's spam gets only their bot blocked. Self-hosting works the same. In a group, posts show under their own bot's name | 4 steps, the first new to many (about a minute). The list holds only channels the bot joined in the last 24 hours and only for a bot with no webhook elsewhere; otherwise a public channel is typed, and a private one means removing the bot and adding it again, or making a bot only for Builtiz (said on screen). Builtiz keeps one token per account, encrypted like every sign-in; a leak, with the key, would control those bots, each only where it is an admin. Every call carries the token in its address, so the build proves no address, log line, error or report holds it (as Threads' test does) | About 3 to 4 days for the pull request |
| B. Builtiz's one bot. 1: Connect Telegram, sign in on Telegram's own page. 2: add the Builtiz bot to the channel as an admin. 3: Builtiz sees who added it (`my_chat_member`'s `from`) and connects that channel | 3 steps, no BotFather. Builtiz needs only "a bot was added, by whom" (`allowed_updates` narrowed to that), read by the worker without a webhook route. One secret on Render. Self-hosters set one bot, as they set X's and LinkedIn's app values | A new kind of connect (Telegram's sign-in, then wait for the bot to be added), a worker job reading the bot's updates, and Telegram's sign-in addresses set in BotFather. One bot for everyone: if Telegram limits or blocks it after one person's spam, every person's Telegram posts stop, and a leaked token reaches every connected channel at once (one `/token` fixes all). In a group, posts show as Builtiz's bot | About 5 to 6 days; your hands for BotFather, the bot's name and picture, its token on Render, and the sign-in addresses |
| C. A now, B later if connect numbers show BotFather loses people | A's speed now; B's fewer steps only if needed | Two ways to connect to support later | A's cost now |

**Recommendation: A, with C's later step only if data says so.** About 2 days sooner, no new moving part, and one person's misuse never stops everyone. What would change it: if you judge BotFather too much for the builders we want, B, which is cleaner for the person and the better product once Telegram matters. **Confidence 60%.**

## 2. Channels only, or channels and groups?

**Why it needs you:** what the network page and the connect screen promise.

**Found:** the same `sendMessage` posts to both. In a channel the post shows as the channel; in a group it shows as the bot, and a group can turn into a supergroup with a new id (`migrate_to_chat_id`, `study.md` 2, 5).

| Option | For | Against | Cost |
|---|---|---|---|
| **A. Channels and groups** | One more place builders share what they ship (their community group); no extra code beyond following a group's new id | In a group the post shows as a bot, which reads less like the person | A few tests |
| B. Channels only | One clear story: "posts as your channel" | Leaves out communities that live in a group | None |

**Recommendation: A**, with the page saying a group shows the post as your bot. What would change it: wanting the page to say only "posts as your channel". **Confidence 60%.**

## For your approval with the connected pieces (not questions)

- **Plain text.** Builtiz sends the words as written, with no Markdown or HTML, so nothing needs escaping and Telegram makes links, @names and the link preview itself.
- **Counted as Telegram's 4,096,** in UTF-16 units (an emoji counts 2), never lower than Telegram's own count, until the live check says how Telegram counts.
- **No channel picture:** a channel's picture is fetched through an address that holds the bot token, so Builtiz shows the channel's initial instead.
