# Measurement: questions for the founder (one batch)

As of 2 Dec 2026. Five questions, asked once. The rest of the slice was approved on 2 Dec ("All as recommended"); these cover only what that approval leaves open or what the research changed. Each answer becomes its own Register row before code builds on it. Facts and sources are in `study.md`; which part waits on which answer is in `handover.md`, section 3.

## 1. Sentry: may the build add its server SDKs, and does Sentry also watch `/api/status`?

**Why it needs you:** the 19 Nov approval names "Sentry for Next.js" only, and a new dependency is yours to approve. The uptime monitor is named twice in the records: Better Stack on 20 Nov, and Sentry in the 2 Dec row. Part 1 waits on this answer.

**Found:**
- `@sentry/nestjs` (API) and `@sentry/node` (worker), 11.23.0, are MIT (npm registry, 2 Dec), from the same repository as `@sentry/nextjs` (https://github.com/getsentry/sentry-javascript). `posthog-node` 6.3.0 (MIT, https://github.com/PostHog/posthog-js) is in the same position for PostHog.
- Sentry's free plan has 1 uptime monitor. It checks every 1 to 30 minutes, treats a 503 as down, opens an issue after 3 failures in a row, and emails through an alert rule (https://docs.sentry.io/product/uptime-monitoring/, https://sentry.io/pricing/). At a 1-minute check, an alert comes about 3 minutes after posting stops. Uptime results are stored in every region (https://docs.sentry.io/organization/data-storage-location/).
- Better Stack's free plan, as recorded on 20 Nov, offers 10 monitors, a check every 3 minutes, email alerts and a status page. Its pricing page was not re-read today.

| Option | For | Against | Cost |
|---|---|---|---|
| **A. Approve the three SDKs; Sentry watches `/api/status`** | One vendor fewer for the uptime check, with errors and outages in one place. The SDKs are the vendors' own, MIT | 1 free monitor; a second is $1 a month. No status page. Uptime results are also stored outside the EU | $0 |
| B. Approve the SDKs; Better Stack watches, as decided 20 Nov | 10 monitors and a status page | One more vendor account and processor | $0 |
| C. No server SDKs: errors from the web app only | No new dependency | API and worker errors, where posting fails, go unseen | Not recommended |

**Recommendation: A.** One monitor on `/api/status` covers the worker, late posts and the sweeper. What would change it: wanting a public status page before launch. **Confidence 70%.**

## 2. Accounts that exist today: counted from when?

**Why it needs you:** the privacy policy promises an email "at least 30 days ahead" of a change that affects a person's data (`apps/web/app/(site)/site/privacy/page.tsx`, the "Changes" section). The 2 Dec row asks for that notice before app analytics start. You approve and send every email to users. Part 3 waits on this answer.

**Found:** a person who signs up after the new policy reads it at sign-up, so only accounts that exist today are affected. Sign-ups are off, so those are testers' accounts. Sentry is a new service for them too. Errors from the API and worker carry no person data. Errors from a tester's browser reach Sentry with the browser's details, and with its address unless Sentry's "prevent storing IP addresses" is on.

| Option | For | Against | Cost |
|---|---|---|---|
| **A. Existing accounts start with "Share how I use Builtiz" off; the notice tells them it exists and how to turn it on. Sentry in the app's browser starts 30 days after the notice; on the API and worker it starts at once** | No tester's data changes, so analytics can start the day the slice is live, with no 30-day wait. Keeps the promise exactly. No date setting in the code | Testers are not counted unless they turn it on | The notice is still one email to draft and approve |
| B. Everyone counted, 30 days after the notice | Testers counted | Nothing in the app is counted until 30 days after the email | None in code |

**Recommendation: A.** Send the notice when the privacy text is final; the build session drafts it. What would change it: if every existing account is yours or a test account, the notice can be skipped. **Confidence 80%.**

## 3. What does the policy promise about deleted analytics data?

**Why it needs you:** it changes a public promise. Today the policy and the deletion reply say backups age out "within 7 days". Part 4's words wait on this answer.

**Found** (https://posthog.com/docs/privacy/data-storage.md):
- PostHog deletes a person "usually within a few minutes". Their events go "during non-peak usage times (weekends on PostHog Cloud)", and stay in PostHog's backups "until those backups expire": about two weeks for events and about 12 months for "app data". The page does not say which of the two holds person records.
- Our deletion runs within 7 days of a request. The worst case for events is therefore about 7 + 7 + 14 = **28 days** from the request.
- Person properties are kept minimal (plan, sign-up date, sign-in method, counts), with no email, name or handle. If person records fall under the 12 months, what stays in backups is an account id and those few facts.

| Option | For | Against | Cost |
|---|---|---|---|
| **A. A plain line for PostHog:** "Usage details at PostHog are deleted with your account. Copies in PostHog's backups expire within 30 days." The build asks PostHog where person records are backed up first; if 12 months, the line says so for the "few account facts" | True and specific | Adds one exception to the 7-day promise | Copy, plus one support question to PostHog |
| B. Keep "7 days" | No change | Untrue for PostHog's backups | Risk |
| C. Send no person properties at all | Less held in backups | Dashboards lose plan and sign-in method splits | Small |

**Recommendation: A.** What would change it: PostHog confirming person records follow the two-week backups (then the line is simpler). **Confidence 75%.**

## 4. Opt-in session recording: now, or after sign-ups open?

**Why it needs you:** the 2 Dec row includes "replays only when a person opts in, with all text masked" in this slice.

**Found:**
- PostHog masks general text only with `maskTextSelector` (https://posthog.com/docs/session-replay/privacy.md). The review reports that attributes stay unmasked; this is not checked yet.
- The drafts list puts a draft's title in an `aria-label` (`write-frame.tsx`), so a draft's title could reach a recording unless the whole app is blocked by default. Snapshots are tied to the person only when the recorder starts with the account id. Sign-out needs its own handling.
- Each of these is buildable, but recording is the largest privacy surface in the slice. Today it would serve a handful of testers.
- Separately, PostHog's autocapture records changes to any `contenteditable` element by default, and the composer is one (https://posthog.com/docs/product-analytics/autocapture.md). This plan therefore loads no PostHog code in the app at all, which is stricter than the row's "off in four areas".

| Option | For | Against | Cost |
|---|---|---|---|
| **A. After sign-ups open,** with the design kept in `handover.md`, section 5 | This slice ships about 1 day sooner, with no browser analytics code in the app. Recording arrives when there are people whose sessions teach something | No recordings from testers | Saves about 1 day now |
| B. Now, with the whole app blocked by default and an allowlist | Recordings from day one | About 1 more day, plus a review round on masking, for a few testers | About 1 day |

**Recommendation: A.** What would change it: a tester problem that only a recording would explain. **Confidence 80%.**

## 5. "Share how I use Builtiz": on or off for new accounts?

**Why it needs you:** it decides how the privacy policy describes app analytics, and whether most accounts are counted at all. The site's counting already rests on "legitimate interest, and you can object" (#59).

**Found:**
- App events come from the server, keyed by account, with no cookies and nothing in the browser.
- Off by default means the numbers cover only those who turn it on, which would leave activation and retention too thin to judge.

| Option | For | Against | Cost |
|---|---|---|---|
| **A. On for new accounts; one switch turns it off and deletes what PostHog holds** | Every account counted; one clear way out; the same footing as the site | Some people may prefer to be asked first | One switch and one policy line |
| B. Off until the person turns it on | Strictest | Too few counted to judge activation or retention | Same |

**Recommendation: A.** What would change it: legal advice that asks for a yes first. **Confidence 75%.**
