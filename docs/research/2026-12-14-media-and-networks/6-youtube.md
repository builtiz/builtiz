# YouTube: facts sheet

As of 13 Dec 2026. Facts only, no recommendations. Each fact names its source, the day it was read and a short quoted line. Everything was read on 13 Dec 2026 from Google's own pages: the YouTube Data API v3 reference and guides (developers.google.com/youtube/v3), the YouTube API terms (developers.google.com/youtube/terms), Google Identity and Google Cloud help on OAuth (developers.google.com/identity, support.google.com/cloud), and YouTube Help (support.google.com/youtube). The developers.google.com pages show a "Last updated" date, given with each. The support.google.com pages show no date; that is said where they are used. A page dated before June 2026 is flagged **(old)**.

Two things the brief expected have changed this year, and the pages read today say so:

- An upload no longer costs about 1,600 units. Since June 2026 `videos.insert` has its own allowance: 100 uploads a day, 1 unit each (section 1).
- Uploads from an unaudited project are no longer locked to private. Google reversed the 28 July 2020 rule on 2 Nov 2026 (section 2).

## 0. What Builtiz already has with Google (repo, read 13 Dec 2026)

- Sign in with Google is in the code. `apps/api/src/sign-in/config.ts` lists `'google'` in `NETWORKS`, and `auth.ts` passes it to the sign-in library only when it is configured. `docs/architecture.md` ("Sign-in") says: "A network is offered only when both of its values are set (`GOOGLE_`, … with `CLIENT_ID` and `CLIENT_SECRET`)", and "What a network gives at sign-in is stored encrypted and is not used to post: posting has its own connections."
- **Not recorded:** no doc in the repo (`docs/`, `README.md`, `apps/web/lib/site-claims.ts`) says whether a Google Cloud OAuth app exists, which scopes it holds, or whether it is verified (searched 13 Dec for "google" near "verif", "consent", "brand", "publish"; no hit). Whether a sign-in app is verified is a fact to check in the Google Cloud console. It cannot be read from the repo.

## 1. Quota

- **Default allowance.** "Projects that enable the YouTube Data API have a default quota allocation of 100 search.list calls, 100 videos.insert calls, and 10,000 units per day combined for all other endpoints." (Quota costs page, https://developers.google.com/youtube/v3/determine_quota_cost, last updated 2026-12-03; the same sentence is on Getting started, https://developers.google.com/youtube/v3/getting-started, 2026-12-03, and on Quota and Compliance Audits, https://developers.google.com/youtube/v3/guides/quota_and_compliance_audits, 2026-11-23.)
- **Upload cost.** "A call to this method uses the dedicated Video Uploads quota bucket (1 unit per call, with default limits of 100 uploads per day and 100 per minute per project)." (`videos.insert`, https://developers.google.com/youtube/v3/docs/videos/insert, 2026-12-03.) The quota table says the same thing: "100 quota per day. Each call costs 1 quota." Getting started: "A video upload costs `1` unit."
- **Separate buckets.** "The search.list and videos.insert methods have their own quota buckets. Each of these methods has a default daily limit of 100 per day. The quota cost is 1 per call." (Quota costs page.)
- **Reset.** "Daily quotas reset at midnight Pacific Time (PT)." (Quota costs page.)
- **Every call costs something.** "All API requests, including invalid requests, incur a quota cost of at least one point." (Quota costs page.)
- **Costs from the 10,000-unit bucket** (quota table, same page): `thumbnails.set` 50; `playlistItems.list` 1; `playlistItems.insert` 50; `channels.list` 1; `videos.list` 1; `videos.update` 50; `videos.delete` 50; `captions.insert` 400. Getting started: "A write operation that creates, updates, or deletes a resource usually costs `50` units."
- **Per project, not per channel.** The 100 uploads a day are "per project" (`videos.insert` page). So one Builtiz project gets 100 uploads a day across all of its users until YouTube grants more.
- **A channel limit as well.** `uploadLimitExceeded`: "The channel's daily video upload limit has been reached. This is a YouTube platform restriction and is entirely separate from your Google Cloud project's API quota." (Errors, https://developers.google.com/youtube/v3/docs/errors, 2026-12-11.) The size of that channel limit is not stated on the pages read.
- **History** (Revision history, https://developers.google.com/youtube/v3/revision_history, read 13 Dec):
  - 4 Dec 2025: "a change in the quota cost of a video upload from approximately 1600 units to approximately 100 units."
  - 1 Jun 2026: "The YouTube Data API is transitioning to a granular quota system covering smaller sets of methods, starting with videos.insert and search.list."
- **Asking for more.** "If you would like to request additional quota beyond the default allocation, you must first complete an audit to show that your project is in compliance with the YouTube API Services Terms of Service." To begin: "fill out and submit the YouTube API Services - Audit and Quota Extension Form. A member of YouTube's API Services team will contact you as soon as possible." (Quota and Compliance Audits.) The form is at https://support.google.com/youtube/contact/yt_api_form. Getting started calls it the "Quota extension request form".
- **How long the audit takes:** no page read gives a time beyond "as soon as possible".
- **Idle projects.** "YouTube reserves the right to disable or curtail your access to, or use of, specific YouTube API Services if your API Project has been inactive for 90 consecutive days." (Developer Policies, https://developers.google.com/youtube/terms/developer-policies, 2026-11-06.)

## 2. The private-upload lock (reversed) and the audit

- **The rule is gone.** Revision history, 2 Nov 2026: "Videos uploaded through the videos.insert method from unverified API projects are no longer restricted to private viewing mode. This change reverses the policy announced on July 28, 2020, which restricted videos uploaded from unverified API projects created after that date to private viewing mode until the project completed an audit."
- **The audit page says the same.** "Videos uploaded with the videos.insert method from unverified API projects aren't restricted to private viewing mode, so you don't need an audit to upload public or unlisted videos within your default quota." (Quota and Compliance Audits, 2026-11-23.)
- **The `videos` resource says the same.** `status.privacyStatus`: "Videos uploaded from unverified API projects are not restricted to private viewing mode." (https://developers.google.com/youtube/v3/docs/videos, 2026-12-03.)
- **So the audit is now about quota only.** It is needed for more than the default allowance, and for periodic re-audits: "We conduct periodic audits to ensure quality, improve our products and services, and verify your compliance" (Quota and Compliance Audits). A failed audit has an Appeals Form. A project audited "within the last 12 months" asks for more quota on the same form.
- **What the audit form asks for** (Audit and Quota Extension Form, https://support.google.com/youtube/contact/yt_api_form, read 13 Dec, no date):
  - organisation and contacts, with "Independent Developer/Sole Proprietor" as a choice;
  - the business model, how the client makes money, and the target audience;
  - the client's name, its URL, its privacy policy URL and its terms URL;
  - the Google Cloud project number;
  - a use case, with "Video Uploading & Account Management" as a choice;
  - whether users sign in with Google;
  - "Demo Account Credentials (for Review)" with "FULL access to all features", or else "an end-to-end screencast link";
  - screenshots: "Privacy Policy Screenshots (Showing YouTube sections, Google Privacy Policy link, deletion policies, etc.)", "Homepage Screenshot — showing where Privacy Policy link is located with YouTube branding visible", "OAuth Flow Screenshots — … consent screen, scopes, revocation" and "Upload Interface Screenshots".
- **Other lines on the form:**
  - "All requests for additional quota requests must go through a compliance audit."
  - "Your application must comply with our developer policies including demonstrating significant independent value to the YT ecosystem and its users."
  - "Your app name must NOT contain the word 'YouTube' unless you have prior written approval from YouTube."
- **Branding page (old).** The Branding Guidelines (https://developers.google.com/youtube/terms/branding-guidelines) are dated **2025-08-20 (old)**. They were downloaded but not read for rules here. The form asks for "YouTube branding visible" on the homepage screenshot.

## 3. Google OAuth: the upload scope and app verification

- **Scopes for an upload.** `videos.insert` accepts any of `youtube`, `youtubepartner`, `youtube.force-ssl` or `youtube.upload` (`videos.insert` page, "Authorization scopes"). Google's own upload sample uses `https://www.googleapis.com/auth/youtube.upload` ("This OAuth 2.0 access scope grants upload access", Upload a video guide, https://developers.google.com/youtube/v3/guides/uploading_a_video, 2026-11-23). Its consent-screen label is "Manage your YouTube videos" (OAuth 2.0 Scopes, https://developers.google.com/identity/protocols/oauth2/scopes, 2026-09-14).
- **`thumbnails.set`** also accepts `youtube.upload` (https://developers.google.com/youtube/v3/docs/thumbnails/set, 2026-12-03).
- **`youtube.upload` cannot read.** `playlistItems.list`, `channels.list` and `videos.list` each require one of `youtube`, `youtubepartner`, `youtube.readonly` or `youtube.force-ssl` (`channels.list` adds `youtubepartner-channel-audit`). None of them lists `youtube.upload` (each page dated 2026-12-03). A read-back (section 7), or finding the channel's name, needs a second scope such as `youtube.readonly`.
- **Asking only for what is used.** "the developer cannot future-proof the API Client by requesting access to the authorization scope for writing data before the Client actually supports features that require that scope." (Developer Policies.)
- **Is `youtube.upload` sensitive or restricted? Not stated outright on any page read.** Here is what the pages do say:
  - The Restricted Scopes list (https://support.google.com/cloud/answer/13464325, read 13 Dec, no date) names only `dataportability.youtube.*` and `dataportability.myactivity.youtube` among YouTube scopes. **`youtube.upload` is not on it.**
  - The sensitive-scope page gives as an example: "Examples of sensitive scopes include … deleting a YouTube video." (Sensitive scope verification, https://developers.google.com/identity/protocols/oauth2/production-readiness/sensitive-scope-verification, 2026-11-18.)
  - "When you add scopes to your project, scope categories (non-sensitive, sensitive, or restricted) are indicated automatically" in the Cloud console (OAuth App Verification Help Center, https://support.google.com/cloud/answer/13463073, no date).
- **What sensitive and restricted scopes need.** "Apps that request access to scopes categorized as sensitive or restricted must complete Google's OAuth app verification before being granted access." (OAuth App Verification Help Center.)
  - **Brand verification** (Verification requirements, https://support.google.com/cloud/answer/13464321, no date):
    - "The homepage must be hosted on a verified domain you own", and it "can not be only a login page".
    - The privacy policy "should be hosted within the domain that hosts your homepage" and must match the consent screen.
    - Domain ownership is verified "using Google Search Console".
    - Google branding is followed on the sign-in button.
  - **For sensitive or restricted scopes, in addition:**
    - an "App functionality demonstration video" that "Must show the end-to-end flow of your app including the OAuth grant process". The sensitive-scope page says to upload it to YouTube "Unlisted" and show the grant "in English".
    - Limited Use rules for the data.
  - **Restricted scopes only:** "Security Assessment (For restricted scopes only) … an annual security assessment from a Google empanelled group of security assessors." The help centre adds: "Apps requesting restricted scopes data need to complete 're-verification' annually."
- **How long verification takes.** Google's pages give three different answers:
  - "The sensitive scope verification process can take up to 10 days to complete." (Sensitive scope verification page.)
  - The FAQ table (https://support.google.com/cloud/answer/13463817, no date) says "Brand Verification … 2-3 Business days", "Sensitive Scope Verification … 10 Business days" and "Restricted Scope Verification … 6 weeks", with "these estimates are not guaranteed".
  - "Depending on the sensitivity of the data being requested, verification might require several months for the app to complete." (Unverified apps, https://support.google.com/cloud/answer/7454865, no date.)
- **Before verification.**
  - **The warning screen.** An "unverified app" screen shows when "You selected sensitive or restricted scopes … and requested verification, but the verification is not yet complete" (Unverified apps).
  - **The user cap.** For "Apps that present the unverified app screen to users": "100 new users in total, after the app presents the unverified app screen" (same page).
  - **No verification needed** for "Apps in development … unless you decide to launch it to the public", or for "Personal mode apps", where "you are the only user of your app".
  - **Re-verification.** "If you add any new redirect URLs or JavaScript origins, or if you change your product name after verification, you have to go through verification again."
- **Testing mode.** "A Google Cloud Platform project with an OAuth consent screen configured for an external user type and a publishing status of 'Testing' is issued a refresh token expiring in 7 days, unless the only OAuth scopes requested are a subset of name, email address, and user profile". Also: "There is currently a limit of 100 refresh tokens per Google Account per OAuth 2.0 client ID." (Using OAuth 2.0, https://developers.google.com/identity/protocols/oauth2, 2026-11-19.)

## 4. Uploading the file

- **Resumable upload.** Start with `POST https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=PARTS`. The answer's `Location` header is the session URI. Then `PUT` the bytes to it. Success is "an HTTP 201 (Created) response code. The body of the response is the video resource that you created." (Resumable Uploads, https://developers.google.com/youtube/v3/guides/using_resumable_upload_protocol, 2026-12-03.)
- **Which failures can be resumed.** An upload can be resumed when "the connection between your application and the API server is lost", or on "500 … 502 … 503 … 504", "using an exponential backoff strategy". "For an upload that fails permanently, the API response will have a 4xx response code or a 5xx response code other than the preceding ones."
- **Session lifetime.** "each resumable session URI has a finite lifetime and eventually expires." An expired URI "returns a 404 … you will need to start a new resumable upload … from the beginning". The lifetime is not given.
- **Resuming.** Ask the status first (section 7). A `308 Resume Incomplete` answer carries `Range: bytes=0-N`. Send the rest from byte N+1 with `Content-Range: bytes FIRST-LAST/TOTAL`. Overlapping or skipping bytes means "none of the binary content will be uploaded".
- **Chunks.** Sending in chunks is "rarely necessary and is actually discouraged". When used: "The chunk size must be a multiple of 256 KB" (except the last chunk), and "must be the same for each request in the upload sequence". A chunk that is not the last is answered `308`.
- **Direct uploads.** `notImplemented (501)`: "Direct media-upload requests without prior upload session data aren't handled." (Errors, `videos.insert`.)
- **File limits.** `videos.insert`: "Maximum file size: 256 GiB", accepted types "video/*, application/octet-stream". Error `uploadTooLarge (413)`: "exceeds the 256 GiB maximum upload limit".
- **Length** (YouTube Help, no date):
  - "By default, you can upload videos that are up to 15 minutes long. Verified accounts can upload videos longer than 15 minutes." (https://support.google.com/youtube/answer/71673, Android version of the page.)
  - On the same page: "The maximum file size you can upload is 256 GB or 12 hours, whichever is less."
  - Verifying is a phone step: "get a verification code through a text message on a mobile device or an automated voice call" (same page). The Verify page (https://support.google.com/youtube/answer/171664) lists "Upload videos longer than 15 minutes" among what verification unlocks.
- **The API shows the length limit.** `status.longUploadsStatus` on a channel: "indicating whether it can upload videos longer than 15 minutes. … An eligible channel can upload longer videos after the owner verifies their account at youtube.com/verify." (https://developers.google.com/youtube/v3/docs/channels, 2026-12-03.)
- **Thumbnails** (`thumbnails.set`): "Maximum file size: 50 MiB (2 MiB for Movies category videos …)". Accepted types are "image/jpeg, image/png, application/octet-stream". Each call costs 50 units.

## 5. Shorts

- **No separate method.** Shorts are uploaded with the same `videos.insert`. No Shorts endpoint or Shorts field was found in the `videos` resource or the `videos.insert` reference (both 2026-12-03).
- **What makes a Short.** "Select a short-video file: Up to 3 minutes. With a square or vertical aspect ratio." (Upload YouTube Shorts, https://support.google.com/youtube/answer/12779649, no date.)
- **Since 15 Oct 2024.** "Any videos uploaded on or after this date with a square or vertical aspect ratio up to three minutes in length will be categorized as Shorts on YouTube." (Understand three-minute YouTube Shorts, https://support.google.com/youtube/answer/15424877, no date.)
- **Copyright claims.** "Any Short that is over one minute in duration with an active copyright claim of any type, including manual claims, will be blocked globally on YouTube." (Same page.)
- **Resolution.** "You can upload Short videos with a maximum resolution of 1080p." (Get started creating YouTube Shorts, https://support.google.com/youtube/answer/10059070, no date.)
- **Thumbnails for a Short.** Revision history, 3 Nov 2026: "The thumbnails.set method now supports uploading custom thumbnails for YouTube Shorts after video processing is complete." `thumbnails.set`: "call this method only after the video finishes processing (when processingDetails.processingStatus is succeeded)."
- **"#Shorts" in the title:** no line about it was found on any page read (see Not confirmed).

## 6. A video's details (metadata)

From the `videos` resource (https://developers.google.com/youtube/v3/docs/videos, 2026-12-03) unless another page is named.

- **Title.** `snippet.title`: "maximum length of 100 characters and can contain any valid UTF-8 characters except < and >." `invalidTitle`: "an invalid or empty video title (or an invalid fallback filename in the Slug header)".
- **Description.** The `videos` resource says `snippet.description` has a "maximum length of 5,000 characters". **The two pages disagree:** Required Minimum Functionality (https://developers.google.com/youtube/terms/required-minimum-functionality, 2026-12-03) says "YouTube returns an error if the value exceeds 5000 bytes." The resource also says links are clickable only if "the channel must meet platform-level requirements, such as channel verification or having Advanced Features enabled".
- **Tags.** `snippet.tags[]`: "maximum total length of 500 characters … tags longer than 100 characters, single-character ASCII or Latin-1 tags, and duplicates are silently dropped without returning an error."
- **Category.** `snippet.categoryId` is optional on insert: "omitted snippet.categoryId uses the default category" (`videos.insert`). Error `invalidCategoryId`: "Use the videoCategories.list method to retrieve supported categories."
- **Nothing is required.** "No request body properties are required: omitted snippet.title defaults to the Slug HTTP header or 'unknown', omitted snippet.categoryId uses the default category, and omitted status.privacyStatus defaults to public." (`videos.insert`.)
- **Privacy.** `status.privacyStatus` is `public`, `unlisted` or `private`: "if you don't specify a value … defaults to public." Revision history (2 Nov 2026) adds: "Certain uploads might default to private based on creator account settings". Upload YouTube Shorts: "The default video privacy setting for creators aged 13–17 is private."
- **YouTube's own scheduling.** `status.publishAt`: "It can be set only if the video's privacy status is private and the video has never been published. … Scheduling a time in the past publishes the video immediately." Error `invalidPublishAt`: "an invalid scheduled publishing time."
- **Made for kids.**
  - The field: `status.selfDeclaredMadeForKids`: "allows the channel owner to designate the video as child-directed." `status.madeForKids` is "Output only". Error `invalidMadeForKids`: "Use status.selfDeclaredMadeForKids to specify the intended audience."
  - **Not required by the API** ("No request body properties are required", above). Revision history, 15 Oct 2026: these properties "are only updated if specified in the request and are not overridden if omitted."
  - YouTube Help on COPPA (https://support.google.com/youtube/answer/9528076, no date): "it is your legal responsibility to comply with COPPA and/or other applicable laws and designate your content accurately."
- **AI disclosure.** `status.containsSyntheticMedia`: "allows the channel owner to disclose that a video contains realistic Altered or Synthetic (A/S) content (echoed in write responses, not returned by videos.list)". YouTube Help (https://support.google.com/youtube/answer/14328491, no date): "We require creators to disclose AI-generated or altered content that seems realistic." Not every use of AI needs it: "Creators don't need to disclose non-realistic content that's made with AI, or edits to realistic content that are minor."
- **Paid product placement (changed 16 Nov 2026).** "The paidProductPlacementDetails.hasPaidProductPlacement property no longer defaults to false. If you don't specify a value … the video isn't declared as free of paid product placement." (Revision history.)
- **What a client must let the person set** (Required Minimum Functionality, "Uploading videos"): `snippet.title`, `snippet.description` and `status.privacyStatus` are each "Required". "Users must be able to choose whether the uploaded video will be public, private, or unlisted."
  - On posting to several networks: "If API Clients allow users to upload content to multiple platforms, users should be able to select and deselect the platforms to which they want to upload their videos."
  - On field limits, the Developer Policies say: "an API Client must not set a shorter maximum length for that field".

## 7. Exactly once: checking whether an upload landed

- **No idempotency key.** None was found in the `videos.insert` reference, the resumable guide or the errors page (searched 13 Dec for "idempot", "duplicate").
  - The word "duplicate" appears only as a `status.rejectionReason` value, shown when "the uploadStatus property indicates that the upload was rejected" (`videos` resource). The resource does not say what YouTube counts as a duplicate.
- **Asking a session for its state.** "To check the status of an interrupted resumable upload, send an empty PUT request to the upload URL … set the Content-Range header value to bytes */CONTENT_LENGTH". Note the total size here, not `*`. (Resumable Uploads, step 4.1.)
- **What that check answers.** "If the upload already completed, regardless of whether it succeeded or failed, the API will return the same response that it sent when the upload originally completed." Otherwise the answer is `308 Resume Incomplete` with the `Range` already received. So, while the session URI is still alive, a lost reply to the last `PUT` can be recovered with the same `201` and video resource. After the URI expires, the answer is a 404 (section 4).
- **Listing the channel's uploads.**
  - `channels.list` with `mine` returns `contentDetails.relatedPlaylists.uploads`: "The ID of the playlist that contains the channel's uploaded videos." (`channels` resource.)
  - Reading that playlist with `playlistItems.list` costs 1 unit. `search.list` costs 1 call from its own bucket of 100 a day (quota table).
  - Both `channels.list` and `playlistItems.list` need a read scope, not `youtube.upload` (section 3).
- **After the upload.** `status.uploadStatus` and `processingDetails.processingStatus` on the video tell processing from failure or rejection. `processingDetails` is "only available to that video's owner" (Errors, `videos.list`).

## 8. Policies that bear on a scheduler

From the Developer Policies (https://developers.google.com/youtube/terms/developer-policies, 2026-11-06) unless another page is named.

- **Terms link.** "API Clients must display a link to YouTube's Terms of Service (https://www.youtube.com/t/terms), and they must also state in their own terms of use that, by using those API Clients, users are agreeing to be bound by the YouTube Terms of Service."
- **Privacy policy.** "Each API Client must require users to agree to a privacy policy before users can access the API Client's features". The policy must "reference and link to the Google Privacy Policy at http://www.google.com/policies/privacy". It must also explain "that … users can revoke that API Client's access to their data via the Google security settings page at https://security.google.com/settings/security/permissions".
- **Revoking in our own app.**
  - "Every API Client must provide a clearly explained and easy way for users to revoke any authorization consent". When a user revokes there, the client "must programmatically revoke that token right away".
  - What the client holds then: it "must delete all Authorized Data … within 7 calendar days of the revocation".
- **Revoking on Google's page.** All related data is deleted "within 30 calendar days of that revocation". "your API Clients will need to periodically reconfirm that its authorization tokens are still valid and delete API Data associated with users whose authorization tokens cannot be refreshed."
- **Keeping data.** Stored Authorized Data is kept "for no longer than 30 calendar days. After 30 calendar days, the API Client must either delete or refresh the stored data." Statistics are the exception: they may be kept longer, but the client "must still verify every 30 days that its authorization … has not been revoked" and "that the video has not been deleted".
- **Deleting on request.** "Your API Clients that access or use user data must provide a way for a user to request that you delete stored data related to that user … within 7 calendar days." This must make clear "that deleting the data stored by the API Client does not, in any way, affect data stored by YouTube". The same 7 days apply when a user deletes their account.
- **Acting for the person.**
  - "API Clients must clearly identify any actions that they take to insert, share, update, or delete data or content on the authorizing user's behalf. In addition, the user must expressly consent to those actions prior to their actual execution."
  - On privacy settings: "If an API Client supports video uploads, the Client must clearly display an option for the user to choose one of those values."
- **Automation.** Clients "must not automate or trigger views, uploads, comments, likes, dislikes, or other actions without the user's prior specific and express consent".
- **Scheduling.** The word "schedul" does not appear in the Developer Policies or the Terms of Service (searched 13 Dec). No rule names scheduled uploads as such.
- **Notice beside the upload button** (YouTube API Services Terms of Service, section 9.1, https://developers.google.com/youtube/terms/api-services-terms-of-service, 2026-11-06). The screen where the person clicks upload must show:
  - "By clicking 'upload,' you certify that the content you are uploading complies with the YouTube Terms of Service (including the YouTube Community Guidelines) at [URL]. Please be sure not to violate others' copyright or privacy rights."
  - The URL is https://www.youtube.com/t/terms on a computer and http://m.youtube.com/terms on mobile.
- **Whose channel.** "API Client(s) that enable users to upload videos … must provide each user the option to upload the videos to the user's own YouTube channel(s)." (ToS 9.1.)
- **Children.** A client that "targets or directs itself to children" (a "Child-Directed API Client") must not take write-based actions. Uploads from users of "Known Child-Directed API Clients will not be implemented" (Developer Policies, section III.J; ToS 9.1).
- **One project per client.** The Developer Policies refer to "Section III.D.1.c (API Credentials) above which requires exactly one (1) API Project for each API Client". Only this mention of the rule was read, not section III.D.1.c itself.

## Pages that would not load, or were not read

- Every page named above loaded on 13 Dec 2026. Three WebFetch summaries were made early on. Every quote above was taken from the raw page text instead.
- **Not read for content:**
  - Branding Guidelines (downloaded; dated 2025-08-20, **old**).
  - "Complying with the YouTube Developer Policies" guide (https://developers.google.com/youtube/terms/developer-policies-guide, 2026-09-14). Only searched for "audit".
  - The Google API Services User Data Policy.
  - The OAuth Application Rate Limits page.

## Not confirmed

1. **Scope class.** Whether `youtube.upload` is "sensitive" (likely, since it is absent from the restricted list) or "non-sensitive". No page read says so. The Cloud console shows it when the scope is added.
2. **Test users.** The 100-test-user limit for an app in Testing mode. Only the "100 new users" cap after the unverified screen was found. The test-user page was not read.
3. **"#Shorts".** Whether "#Shorts" in the title or description matters. No page read mentions it. A search summary claimed a Help page advises it, but that line was not seen on a Google page.
4. **Audit time.** How long the YouTube audit takes. The only wording found is "as soon as possible".
5. **Session lifetime.** How long a resumable session URI lives ("finite lifetime" only).
6. **Restarted uploads.** Whether a restarted upload (a new session after a 404) uses a second of the 100 daily `videos.insert` calls. The pages say each call costs 1 unit but do not say what counts as a call within one resumable session.
7. **Channel limit.** The size of the per-channel daily upload limit behind `uploadLimitExceeded`.
8. **Description limit.** Whether it is 5,000 characters or 5,000 bytes (the two pages disagree).
9. **Duplicates.** What makes YouTube reject an upload as `duplicate`.
10. **Sign-in app.** Whether Builtiz's Google sign-in app exists in Google Cloud and is verified. The repo does not record it.

## Closed 14 Dec

Read 13 to 14 Dec 2026 from Google's pages (each page's "Last updated" in brackets; support.google.com pages show none). The brief built on these is `docs/research/2026-12-14-yt-tiktok-ig/youtube.md`. Numbers follow the brief's references.

1. **One project per client** (Developer Policies III.D.1.c, 2026-11-06): "you must create exactly one (1) API Project for that API Client". The policies guide (2026-09-14) bans extra projects "to artificially acquire more API quota (aka "sharding")" and allows "a separate API Project for each different use case". A sign-in-only project holds no YouTube API credentials (inference; no page addresses it). For the split: "Revocation removes all OAuth 2.0 scopes previously granted to a project" (OAuth for web server apps, 2026-12-10); a used-up cap can "cause Google sign-in to be disabled" (OAuth verification FAQ, answer/13463817); the demo video "must include all OAuth clients that you assigned to this project" (answer/15549135).
2. **Refresh tokens** (Not confirmed 2): 7-day expiry stated for "Testing" only (Using OAuth 2.0, 2026-11-19; Manage App Audience, answer/15549945). For In production but unverified, no page says: still **not confirmed**. Testing allows "up to 100 test users". The 100-new-user cap "applies over the entire lifetime of the project, and it cannot be reset or changed". Tokens also end when "not used for six months" and past "100 refresh tokens per Google Account per OAuth 2.0 client ID". Personal mode apps "are not subject to the OAuth user cap or 7-day test user token expiration, and do not display the unverified app screen", for "the single Google Account that created the application". Partial consent: "users may not grant your app access to all of them. Your app must verify which scopes were actually granted" (web server page).
3. **Scope class** (Not confirmed 1): neither `youtube.upload` nor `youtube.readonly` is on the restricted list; no public page names them sensitive or not: still **not confirmed** (the Cloud console shows it). `channels.list` with `mine` takes `youtube.readonly` at narrowest, never `youtube.upload` (2026-12-03).
4. **Session start and lifetime** (Not confirmed 5, 6): the start answers "200 (OK)" with a `Location` header and `Content-Length: 0`; the video resource comes with the final 201 (Resumable uploads, 2026-12-03). YouTube says only "finite lifetime"; Drive says "A resumable session URI expires after one week" and Cloud Storage "within a week" (inference only for YouTube). Whether a restarted session costs a second upload: not stated for uploads, but "All API requests, including invalid requests, incur a quota cost of at least one point" (quota page, read by the review 14 Dec), so almost surely yes; the brief now starts a new session only after a 404.
5. **Read-back:** `playlistItems.list` masks only "private videos that aren't accessible to the caller" (inference: the owner sees theirs). `search.list` `forMine` uses the 100-a-day search bucket. How soon a new upload is listed: **not confirmed** (live check).
6. **`status.publishAt`:** "can be set only if the video's privacy status is private and the video has never been published"; settable on insert (revision history, 7 Apr 2014); its effect is "the same as of changing the video's privacyStatus from private to public" (4 Nov 2015). A Community Guidelines strike keeps a scheduled video private (YouTube Help, answer/1270709).
7. **Statuses** (`videos`, 2026-12-03): `uploadStatus` `uploaded`, `processed`, `failed`, `rejected`, `deleted`; `failureReason` `conversion`, `invalidFile`, `emptyFile`, `tooSmall`, `codec`, `uploadAborted`; `rejectionReason` `copyright`, `inappropriate`, `duplicate`, `termsOfUse`, `uploaderAccountSuspended`, `length`, `claim`, `uploaderAccountClosed`, `trademark`, `legal`; `processingStatus` `processing`, `succeeded`, `failed`, `terminated`. What makes a `duplicate` (Not confirmed 9): still not stated.
8. **Revoke:** "https://oauth2.googleapis.com/revoke", access or refresh token.
9. **Shorts** (Not confirmed 3): no API field; "#Shorts" on no Google page fetched. Required Minimum Functionality lists only title, description ("YouTube returns an error if the value exceeds 5000 bytes") and privacy as required, plus "select and deselect the platforms".
10. **Consent:** no page defines consent for an upload set up ahead; the rule is the user's "prior specific and express consent".
11. **Limits** (Not confirmed 7): the channel limit has no number: "Limits may vary by country/region or channel history" (YouTube Help, answer/10383400). No upload error for a too-long video is listed (inference: rejected later with `length`). Custom thumbnails sit in the phone-verified tier (answer/9890437).
12. **Description** (Not confirmed 8): still two answers, 5,000 characters (`videos`; YouTube Help) and 5,000 bytes (Required Minimum Functionality; revision history 13 Mar 2014).

Not loaded: support.google.com/youtube/answer/12740213 (not found; its content was on answer/10383400 and answer/9890437). **Re-read by this session itself, 14 Dec, raw:** III.D.1.c (item 1), "Revocation removes all OAuth 2.0 scopes previously granted to a project" (item 1), the session start's empty answer and the status check's "same response" (item 4 and the brief's section 3). The rest comes from a research agent's raw reads (notes in the session folder).
