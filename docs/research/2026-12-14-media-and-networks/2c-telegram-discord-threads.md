# Images on Telegram, Discord and Threads: the gaps the plan left (slice 2, session C)

As of 14 Dec 2026. Facts only where quoted; each choice says it is Builtiz's. Read with `2-images-per-network.md` (sections 5 to 7), which this note does not repeat.

## Telegram

Read 14 Dec 2026 from the Bot API reference (`core.telegram.org/bots/api`, version 10.5).

- **An album cannot hold a GIF.** `sendMediaGroup` takes "Array of InputMediaAudio, InputMediaDocument, InputMediaLivePhoto, InputMediaPhoto and InputMediaVideo", 2 to 10 items. `InputMediaAnimation` is not among them. A GIF goes alone with `sendAnimation` ("animation files of up to 50 MB"). Builtiz's rule: `gif: 'alone'`, as X's.
- **Files go in the same call.** An item's `media` is `attach://<name>`, with the file as a part of a `multipart/form-data` body. So, as the plan says, the bytes travel in the create, after the arm.
- **One image** is `sendPhoto` (one message), **2 to 10** are `sendMediaGroup` (one call, answered with every message it sent). The album's caption: `sendMediaGroup` has none of its own; each item has a `caption`. Which item's caption Telegram shows for the album is not stated; Builtiz puts the words on the first item only, as Telegram's own apps send an album with one caption.
- **Shape:** "The photo's width and height must not exceed 10000 in total. Width and height ratio must be at most 20." Builtiz stores no side over 4,096 px, so the sum holds; a ratio over 20 (a 4,096 × 200 strip) is refused before the send, in words, since Telegram would refuse it after the arm.
- **Size:** "10 MB max size for photos" by upload. Telegram makes its own smaller copy of every photo it shows, so Builtiz fits each image to 5,000,000 bytes (Builtiz's choice, for the clocks below), never above Telegram's own.
- **No alt text** on any media type: the description is kept in Builtiz and not sent (`descriptionMax: null`).
- **The caption is 0 to 1,024 characters**, counted as Telegram's text is (UTF-16 units). Empty is allowed: a post of images only has no caption.
- **No total size per request** is stated.
- **A lost reply** is still the person's to settle: no method reads a channel's posts.
- **The album's address and id:** Builtiz keeps the first message's id (`<chat>:<message>`) and links to it; `t.me/<chat>/<id>` opens the album. The live check sends the same body `prepare` builds and deletes each message id Telegram answers.

## Discord

Read 14 Dec 2026 from `discord/discord-api-docs` (`developers/reference.mdx`, "Uploading Files"; `developers/resources/webhook.mdx`, "Execute Webhook").

- **Files and words in one multipart call:** `files[n]` parts and a `payload_json` part with "JSON encoded body of non-file params"; each file is named in `attachments` by the id `n`, with `filename` and `description` (alt text, at most 1,024 characters).
- **Words are optional with files:** "you must provide a value for at least one of `content`, `embeds`, `components`, `file`, or `poll`."
- **Size:** "The file upload size limit applies to each file in a request. The default limit is `20 MiB`". A total per request is not stated. Builtiz fits each image to 5,000,000 bytes (its choice, for the clocks and the worker's memory below), as on Telegram.
- **Count:** at most 10 attachments a message (error 30015).
- **GIF:** any file is attached as it is, and Discord's app plays a GIF: `gif: 'any'`.
- **Errors for a file:** 40005 "Request entity too large", 50045 "File uploaded exceeds the maximum size", 50046 "Invalid file uploaded", 50123 "The provided file type is invalid". After the arm a size answer (413, 40005, 50045) fails the post as an image too large, never as words too long; 50046 and 50123 fail it as refused.

## The clocks (measured in this pull request)

Telegram and Discord upload nothing in `prepare`: the engine reads and fits the files (`imagesToSend`, on the images' 150-second clock), and the bytes go in the one send, whose clock is 20 seconds plus one per 2,000,000 bytes (ten at the 5,000,000-byte cap: 45 seconds). 150 + 45 is inside the job's 300.

Measured 14 Dec 2026 on a laptop (Apple silicon), ten stored images of the worst kind (4,096 × 3,072, noise, 8,318,273 bytes each): fitting all ten to Telegram's 5,000,000 bytes took 5.8 seconds (4,777,259 bytes each), to 8,000,000 (a first cap tried for Discord) 2.5 seconds (6,328,289 each). A send of ten 5 MB photos to the stand-in on the same machine took 0.2 seconds; a send over a real network is not measured. The test process held 634 MB at its peak; the multipart body is now built in `prepare`, by hand into one buffer (Node's `FormData` copied each file twice more), and the images are not kept beside it, and the HTTP client sends the bytes without a copy, so a post of ten images at the cap holds about 50 MB while it sends (twice that for a moment in `prepare`). The worker is a 512 MB Render `starter` running up to 10 posts at once: ten such posts at the same moment would not fit. Not measured on the worker; a shared limit on image bytes in flight is the follow-up (all networks, the engine's lane).

## Threads

Filled in with the Threads pull request.
