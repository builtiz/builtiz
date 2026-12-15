# Instagram (slice 7): the brief

As of 14 Dec 2026. Research and brief only. Photos and carousels can be built once images are on the live networks (slice 2) and the temporary address exists (slice 2, session C); Reels after the video base (slice 3). Facts and sources: `docs/research/2026-12-14-media-and-networks/4-instagram.md` (13 Dec) and its "Closed 14 Dec" section (Meta's `.md` pages read 13 to 14 Dec 2026; Meta's developer pages carry no dates). What the three networks share is in `shared.md`. **Unverified** and **inference** as in the other briefs.

## 1. What a person can do when it is done

Connect their Instagram professional account (Business or Creator), add images to a draft, choose Instagram, crop to one shape for the whole post (the editor design's "Crop for Instagram": 1:1, 4:5 or 1.91:1), and schedule. At the time, Builtiz posts the photo or carousel once, with the caption and each image's description (alt text), or fails and says why. With the video base: a Reel from one video. A personal account cannot connect, and Builtiz says how to switch before and after the press.

## 2. Which Instagram sign-in: Meta's pages disagree (settled 14 Dec: Unified Login)

Meta documents three setups (Overview; Closed 14 Dec, 0 and 2). **Re-read by this session on 14 Dec, raw:**
- The Instagram Login migration guide: "**New apps.** Newly created apps can't set up the Instagram API with Instagram Login." (https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-instagram-login/migration-guide)
- Create an Instagram app, step 6: "**API setup with Instagram login** is automatically added to your app." (https://developers.facebook.com/documentation/instagram-platform/create-an-instagram-app)

The two pages describe different ways of making an app ("Other" use case and a Business app, against the use-case flow), and Meta's changelog has no entry for either. Only a new app's dashboard can settle it, which needs the founder's hands (read-only for this research). **Settled 14 Dec:** the new app's Instagram use case reads "API setup with Instagram login is not available for newer apps. Your app uses API setup with Unified login instead." It offers "API setup with Unified login" and "API setup with Facebook login".

| | Instagram Login | Unified Login | Facebook Login |
|---|---|---|---|
| The person logs in with | Instagram | Instagram or Facebook, then picks "a business portfolio, then the Instagram account to share" | Facebook, and a Page linked to the account |
| For Builtiz's app | An Instagram app id and secret | "A Meta app owned by a business portfolio"; the tab "only appears for apps owned by a business portfolio" | A Business app |
| Token | 60 days, renewed by Builtiz | "Whether the access token expires depends on your configuration" (a system-user token "Defaults to never expire") | Page token |
| Images, carousels, Reels | Yes (`graph.instagram.com`) | Yes (`graph.facebook.com`) | Yes |
| Reading a post's caption back | "Available for Instagram API with Facebook Login only" (IG Media reference, `caption`) | Not stated | Yes |
| Deleting a test post by API | No ("This api only supports Instagram API with Facebook login only") | Not stated | Yes |
| Fit for a solo builder | Best: their Instagram password only | Meta warns: "Many clients think of their business as just their Instagram account. Tell them before they start that they'll be asked to select a business portfolio." Meta also says "Every Instagram professional account already has one" | Needs a Page, which most solo builders do not have |

Whether an unverified business portfolio can own the app is **inference**: the app-creation flow offers "An unverified business portfolio", and the Business Verification page lets an app connect to a business "regardless of whether or not the Business has been verified"; verification is tied to Advanced Access, not to Standard Access. Postiz offers two Instagram connections side by side (Facebook Page and "Standalone", Instagram Login with `enable_fb_login=0`); Later and Metricool publish without a Page (claims).

**The build plan, either way:** the connector speaks one host and one token kind per setup; the publish calls are the same Graph calls on both hosts. The brief below names Instagram Login first and says where Unified Login differs. The founder chose Unified Login, on a new app owned by a business portfolio (Register 14 Dec, networks 1; question 2 in `questions.md`).

## 3. Standard Access for the founder's account

Read 14 Dec: Standard Access "lets you test with people who have a role on your app" (Unified Login permissions page). How the account is added:
- **Instagram Login:** App Dashboard › Generate access tokens › "Add an Instagram account. **This account must be public.**" and log in to it (Create an Instagram app, step 7). A private Instagram account cannot be added this way.
- **Unified Login:** "Select **Add account** and invite your Instagram professional account as an **Instagram Tester**", accepted in Instagram on the web under "Settings > Website permissions > Apps and websites > Tester Invites" (Unified Login, get started, step 2). Up to 50.
- The app's admin is the founder, so his own role is in place. Most apps "can have up to 50 testers"; testers must be employees or act for Builtiz by agreement (`4-instagram.md`, 2).
- "Any data generated while an app is in Development mode, such as test posts, can only be seen by role users" (App modes page): whether this hides Instagram posts made in Development mode is **unverified**. Threads' posts from tester mode were public (`docs/connectors.md`). The live check looks from a second, logged-out browser.

A new Meta app, not the Threads app: "Use cases cannot be removed", and whether the Threads and Instagram use cases fit one app is still not stated anywhere (Closed 14 Dec, 10). Meta also says "You can only add one setup per app."

## 4. Publishing, and its clocks

The same two steps as Threads (`docs/connectors.md`, "Threads"), reused:
1. `prepare`: one container per image (`POST /<IG_ID>/media` with `image_url`, `alt_text`, and `is_carousel_item=true` for a carousel), then the carousel's own container (`media_type=CAROUSEL`, `children`, `caption`). A single photo is one container with its caption. The container id is the post's key (as Threads), with the marks of the words as sent.
2. `waitUntilReady`: reads `status_code` until `FINISHED`. Meta: "We recommend querying a container's status once per minute, for no more than 5 minutes"; whether an image container is `FINISHED` at once, and whether each carousel child must be, is **unverified** (live check). The wait reads every 2 seconds for images, as Threads, within the publish wait's own clock.
3. `publish`: `POST /<IG_ID>/media_publish` with `creation_id`. The answer's media id is "Always returned"; `config_issue` and `caption_add_on_attachment_status` are "a signal to reconcile rather than as an error": posted, with the detail kept.

**Media by address:** "We will cURL the image using the URL that you specify so the image must be on a public server" (Media reference): Builtiz's own temporary address (Register 13 Dec, 33), plain ASCII, no query string (whether one is allowed is not stated). Fetch failures have codes: `2207003` too slow, `2207052` could not fetch, `2207004` over 8 MiB.

**What Instagram takes** (Media reference): JPEG only ("Extended JPEG formats such as MPO and JPS are not supported"), 8 MB, 320 to 1440 px wide, aspect "within a 4:5 to 1.91:1 range" (outside it, error `2207009`: refused, not cropped; **inference**). Slice 1 stores a PNG when the image has see-through parts: Instagram's `prepare` sends a JPEG made from it on a white background, made on the worker and kept only while the post sends. The crop (editor design) is applied the same way, because Instagram cuts "all … based on the first image in the carousel, with the default being a 1:1 aspect ratio".

**Carousels:** Meta's publishing guide says up to 20; its error `2207028` says "no more than 10 photos/videos". Builtiz caps Instagram at **10** until the live check proves 20 (the draft holds 10 today anyway; plan.md, slice 1).

**Captions:** "Maximum 2200 characters, 30 hashtags, and 20 @ tags", on the carousel, not its children. How characters are counted is not stated: Builtiz counts the way Threads is counted (an emoji as its UTF-8 bytes, everything else per code point), never lower than Instagram's own count, until the live check shows Instagram's. `alt_text` up to 1,000 characters, images only.

**Posts a day:** Meta's pages say 100 and 50. Builtiz uses **50 in 24 hours per account** (`checksBeforeSchedule`, counting its own posts as X's daily cap does), until `content_publishing_limit` on the founder's account says otherwise (error `2207042` when over).

## 5. Exactly once

The claim stays the only gate. No idempotency key on `/media` or `/media_publish` (re-read 14 Dec). As Threads:
- A lost `media_publish` answer: read the container. `PUBLISHED` means it went out; the post is then found among the account's newest (`GET /<IG_ID>/media?fields=id,timestamp,media_type,permalink`, with `since`) as the newest item of the right kind made at or after the publish, whose child count matches (`GET /<media>/children`). The caption is used too **only where it can be read** (Facebook Login only by Meta's reference; the live check tries it on Instagram Login). Published but not listed yet: check again, never absent; after 10 minutes, posted with the profile as its address (Threads' rule). Not published (`FINISHED`, not `PUBLISHED`): check again for 2 minutes first (a number chosen here, **unverified**), since Meta's publish may still be running when the answer was lost; still not published after that: absent. The live check measures how long a publish takes to show `PUBLISHED`.
- What a second `media_publish` of the same container answers is not documented; Meta's nearest advice (`2207008`, "Try again 1–2 times in the next 30 seconds to 2 minutes") is for an error, not a lost success. Builtiz never publishes a container a second time without reading it first (Threads' rule), and the live check tries a second publish once to learn the answer.
- A container is used again only for the very same words and images, within its 24 hours ("Containers expire after 24 hours", `2207020`).
- Postiz, after a refused publish, takes the newest item on the account as the post when the container reads `PUBLISHED` (a claim, its code). Builtiz adds the kind, time and child count to that match.

Tests: the shared suite; a lost publish settled by the container; a carousel found by its child count when the words repeat; a `config_issue` answer posted with its detail; a stale container never published.

## 6. Sign-in, tokens, removal

- **Instagram Login:** `https://www.instagram.com/oauth/authorize` with `scope=instagram_business_basic,instagram_business_content_publish` (the scope string; `_publishing` appears only as a review-page label, Closed 14 Dec, 8), `enable_fb_login=0` (as Postiz) is weighed in the build against letting a person log in through Facebook. The code becomes a one-hour token, then a 60-day one; the short-lived answer may come wrapped in a `data` array. `GET /me?fields=user_id,username,account_type,profile_picture_url`: `account_type` is `Business` or `Media_Creator`.
- **Personal accounts:** refused. The tile says before Connect: "Instagram lets Builtiz post only to professional accounts (Business or Creator). Switching is free in the Instagram app: Settings › Account type and tools." An account switched back later answers `(#10) … not business or creator`: needs reconnecting, with the same words.
- **Renewal:** as Threads (`renewal: 'builtiz'`): a token at least 24 hours old renews for 60 days; the worker renews after 30 days.
- **Removal:** no revoke endpoint for Instagram Login was found. Disconnect deletes the tokens; the Settings row says where to remove Builtiz in Instagram (Settings › Website permissions › Apps and websites, to confirm on the live account). Meta asks for a "Deauthorize callback URL" and a "Data deletion request URL" in the dashboard; the deletion page (builtiz.com/data-deletion) is the instructions URL, as for Threads, and no callback is built ("Developers need to specify either a data deletion callback instruction URL or a callback URL").
- **Unified Login differs:** the person picks a business portfolio; the token belongs to the portfolio ("It keeps working if that person leaves the business"); the account id comes from `GET /me/assigned_instagram_accounts`; Builtiz stores the client business id with the token for its renewal API.

## 7. Data, in plain words

| Table or column | Holds |
|---|---|
| `draft_network_details`, Instagram's shape | `post_kind` (`post`, later `reel`), from the editor design |
| `draft_media_choices.aspect` and `draft_media_crops` (editor design) | The one shape for the post and each image's place in it; built here, the first network that crops |
| `posts.network_details`, `posts.media_aspect`, `post_media.crop_*` | Copied at approval |
| `social_account_secrets` | The token, its end, the Instagram user id, `account_type`; for Unified Login the client business id |

Routes: none new for the person. The temporary-address route from slice 2, session C serves Instagram's fetches.

## 8. Stress cases

- A personal account at connect, or switched back later: refused or needs reconnecting, in words.
- A private Instagram account for the founder's tester step: Meta asks for a public one (Instagram Login).
- An image outside 4:5 to 1.91:1: the crop makes it fit before Schedule; an uncropped one is never sent.
- A transparent PNG: sent as JPEG on white.
- 11 images: Instagram takes 10 here (left-out list: "Instagram takes up to 10 images. Choose which.").
- A carousel of one image: posted as a single photo.
- The 51st post in 24 hours: refused at Schedule with the time it frees up.
- Words only: left out, "Instagram needs an image or video." with Add one.
- Caption with 31 hashtags or 21 @names: left out with "Shorten"; counted in the composer.
- A Page that needs Page Publishing Authorization or two-factor (Facebook Login): Meta's rule, not known to apply to Instagram Login; the error is read as `account_cannot_post` with Meta's advice in plain words.
- Collaborators, location, first comment, Stories, product tags: later (collaborators are "Facebook Login for Business only" on the Overview, against "up to 3" on the media reference; Buffer and Later offer them).

## 9. Connected pieces (for the founder to approve)

1. **Privacy page:** the Meta lines shared with Threads, with Instagram's own: what Builtiz keeps (Instagram user id, username, picture, account type, the token, posts it sent). **Deletion page:** Instagram's line.
2. **`site-networks.ts` and `/networks`:** "built and opens soon", saying only Business and Creator accounts connect; live after Meta's review. `site-claims.ts`, `README.md`, `PRODUCT.md` once live.
3. **MCP tools:** `preview_post` counts Instagram's caption, hashtags and @names; `create_draft` may set `post_kind`.
4. **Self-host guide, `.env.example`, `render.yaml`:** `INSTAGRAM_APP_ID`, `INSTAGRAM_APP_SECRET` (or the Meta app's values for Unified Login and its `config_id`), `INSTAGRAM_OFFERED`, `INSTAGRAM_ACCOUNTS`.
5. **Platform steps for the founder** (prompts in the session notes): a new Meta app; look at which Instagram setups it offers and report (this settles section 2); add the brand Instagram account (public) under Standard Access; the return address; later Business Verification and App Review (question 1, answered 14 Dec, in stages).

## 10. Live checks

No sandbox; the founder's account under Standard Access. `instagram-live-check`, each post after his yes, each deleted by hand (Instagram Login cannot delete by API):
1. Reads only: the token's permissions, `account_type`, `content_publishing_limit?fields=config,quota_usage` (50 or 100).
2. `--post`: one photo with alt text; times the container to `FINISHED`; lists `/media` at once and every 5 seconds until it shows; reads its `caption` (readable on Instagram Login? with `@`?).
3. `--carousel 11`: expects `2207028` or a post (10 or 20); then a 2-image carousel, timing each child.
4. `--second-publish`: publishes the same container again, to learn the answer.
5. `--caption-count`: a caption of emoji at the limit, to learn Instagram's count.
6. `--logged-out`: is a post made in Development mode visible to a logged-out visitor?

## 11. Days

4 working days, as plan.md says, for photos and carousels: connector on the Threads code and stand-in 1.5, crop and JPEG on the worker 1, the Instagram tab and counts 0.5, live check and reviews 1. Reels add about 1 day after the video base (a `REELS` container by `video_url`, cover by `thumb_offset` or `cover_url`, `share_to_feed`). Unified Login, if the founder's answer needs it, adds about half a day (the portfolio step and its token API).
