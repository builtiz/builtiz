# Measurement: questions for Chintan (one batch)

As of 2 Dec 2026. Five questions, asked once. The rest of the slice was approved on 2 Dec ("All as recommended"), and these five cover only what that approval leaves open or what the re-check changed. Each answer becomes its own Register row before code builds on it. Facts and sources: `study.md`.

## 1. Which service watches `/api/status`: Better Stack or Sentry?

**Why it needs you:** the Register says two things. On 20 Nov you chose Better Stack's free plan for the uptime alert. The 2 Dec measurement row says "Sentry for errors and the uptime monitor". Each choice is a vendor account in your name.

**Found:** Sentry's free plan has 1 uptime monitor. It checks every 1 to 30 minutes, treats a 503 as down, and alerts by email through an alert rule. Its uptime results are stored in every region, not only the EU (`study.md`, 3.1 to 3.3). Better Stack's free plan, per the 20 Nov row, has 10 monitors, a check every 3 minutes, email alerts and a status page; that row did not confirm it on Better Stack's own page.

| Option | For | Against | Cost |
|---|---|---|---|
| **A. Sentry's monitor** | One vendor fewer: one account, one contract, one alert inbox. Errors and downtime in one place | 1 monitor only, so a second (the web app, builtiz.com) is pay-as-you-go at $1 a month each. No status page. Results stored outside the EU too | $0 for one monitor |
| B. Better Stack, as decided 20 Nov | 10 monitors and a status page for free | One more vendor account, contract and processor row in the privacy policy | $0 |

**Recommendation: A, Sentry's monitor.** It is one account fewer to sign up, secure and list. One monitor on `/api/status` covers the worker, late posts and the sweeper. What would change it: wanting a public status page before launch, or monitors on more than two addresses. **Confidence 65%.**

## 2. When do app analytics start for accounts that exist today?

**Why it needs you:** the privacy policy promises an email "at least 30 days ahead" of a change that affects a person's data. Anyone with an account today must get that email before their app use is counted. You send or approve every email to users.

**Found:** only accounts created before the new policy need the notice. A person who signs up later reads the new policy at sign-up. Sign-ups are off today, so the accounts that exist are testers'.

| Option | For | Against | Cost |
|---|---|---|---|
| **A. Per-account start.** Accounts created after the new policy are counted from sign-up. Older accounts are counted from 30 days after the notice (`ANALYTICS_FROM`) | Analytics are live the day sign-ups open, whatever date the email goes. Keeps the promise exactly | Testers' first month is missing from the numbers (a handful of accounts) | About 1 hour of code, with a test |
| B. Everyone from one date, 30 days after the email | Simplest rule | Analytics wait 30 days after the email: if it goes on 10 Dec, nothing is counted before 9 Jan, even for new sign-ups | None |
| C. Ask testers to opt in now | Their data sooner | An extra email and screen, for a handful of accounts | About half a day |

**Recommendation: A, and send the email the day the privacy text is final** (the build session drafts it; you approve and send it). What would change it: if the testers are only you and test accounts, the notice can go to them, with no wait in practice. **Confidence 80%.**

## 3. How long may deleted analytics data last?

**Why it needs you:** it changes a public promise. The privacy policy and the deletion reply say deleted data ages out of backups "within 7 days".

**Found:** when Builtiz asks PostHog to delete a person, the person goes within minutes. Their events are deleted only at off-peak times, "weekends on PostHog Cloud", and stay in PostHog's backups for about two weeks after that (`study.md`, 2.5). A deleted person's events can therefore last up to about 3 weeks in PostHog's systems. Sentry would hold no person data (`handover.md`, design choices).

| Option | For | Against | Cost |
|---|---|---|---|
| **A. Say it plainly:** "Usage details at PostHog are deleted within 7 days and gone from PostHog's backups within 30 days." | True, and one sentence | The 7-day promise gains an exception | Copy only |
| B. Send PostHog only the counts that carry no account id | Nothing to delete | Activation, retention and per-account revenue all break, which is most of the six dashboards | Loses the slice's purpose |
| C. Keep "7 days" | No change to the text | Untrue for PostHog's backups | Risk |

**Recommendation: A.** What would change it: a PostHog page stating a shorter backup time. **Confidence 85%.**

## 4. In the app, should the browser send anything besides opted-in recordings?

**Why it needs you:** the 2 Dec row says "autocapture off in the composer, previews, drafts and Calendar", which leaves it on elsewhere in the app. The re-check found that PostHog's autocapture records changes to any `contenteditable` element by default, and the composer is one (`study.md`, 2.7).

| Option | For | Against | Cost |
|---|---|---|---|
| **A. The app's browser sends nothing unless the person turns recording on.** Every count comes from the API and worker | Nothing a person types can leak from the app's page: the canary test has one path to guard. No analytics code loads for most people (speed). No browser storage. Ad blockers do not skew app numbers | No click heatmaps or page paths in the app without recordings. Usage comes from server events | Less code than B |
| B. Autocapture on in the app, off in the four areas | Clicks and paths for free | A new screen that forgets `ph-no-capture` leaks its clicks' text. More events (2 Dec estimate: 3 to 5 times as many browser events). Needs a consent story for in-app tracking without cookies | Ongoing review on every new screen |

**Recommendation: A.** The six dashboards need only server events. What would change it: a question about how people move through screens that recordings cannot answer. **Confidence 85%.**

## 5. Is "Share how I use Builtiz" on or off for a new account?

**Why it needs you:** it sets how the privacy policy justifies app analytics (legitimate interest with a way to object, or consent), and which numbers exist at all.

**Found:** EU and UK guidance treat aggregate statistics with clear notice and a free way to object as allowed without consent. Recordings of one person's session need consent (`study.md`, 5; not legal advice). App events here come from the server, keyed by account, with no cookies and nothing in the browser.

| Option | For | Against | Cost |
|---|---|---|---|
| **A. On by default, off with one switch in Settings** (legitimate interest). Recording stays off until turned on (consent) | Activation and retention cover every account, so the kill points (2 Dec, 5e) can be measured | Some privacy-minded people may dislike being counted until they look | One switch, one sentence in the policy |
| B. Off until the person turns it on | Strictest | Few would turn it on, so the dashboards would not reflect real use and the kill points could not be judged | Same |

**Recommendation: A.** What would change it: a lawyer's advice, or a market where consent is the norm for server-side product analytics. **Confidence 75%.**
