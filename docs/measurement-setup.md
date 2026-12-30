# Measurement: turning on the keys

As of 13 Dec 2026; steps 4 and 9 as of 30 Dec. The code for analytics (PostHog) and error reports (Sentry) is merged, and its keys are set on the hosted copy: PostHog counts from the API, the worker and the site, and Sentry reports errors from the API and the worker; the web app's reports (`NEXT_PUBLIC_SENTRY_DSN`, step 3) wait 30 days after the notice email. Without the keys below nothing is counted or reported (`docs/architecture.md`, "Analytics" and "Error reports"). This file is for the person who runs the hosted copy. It holds:

1. One prompt for Claude in Chrome, which drives the browser through the nine steps. Each step can also be followed by hand.
2. The notice email to people who already have an account, as a draft. Nobody sends it but the owner.
3. What to run after each account deletion.
4. Why Builtiz's own visits to the site are counted.

The order matters:

- Steps 1, 2 and 4 can be done at once.
- Step 5 comes before the notice email: the email tells people to turn "Share how I use Builtiz" on, and Settings shows that switch only once all three PostHog keys are on the API.
- Step 3 waits 30 days after the email is sent.

## 1. The prompt for Claude in Chrome

Paste everything in the box into Claude in Chrome. Replace `<api host>` with the API's address on Render before pasting.

```text
You are helping me turn on analytics (PostHog) and error reports (Sentry) for Builtiz's hosted copy.
Work in my browser, one step at a time, and report after each step what you saw.

Guard rails, for every step:
- Never type a secret. When a key, token or address must go in a field, place the cursor there and ask me
  to paste it from 1Password.
- While a field or a page shows a secret, take no screenshot and read no page text.
- Before any final Save, Create, Add or Delete, stop and ask for my "yes".
- Set each value in Production only. Never in Preview, a branch deploy or a test environment.
- If a page looks different from what a step says, stop and describe it. Do not guess.

Step 1. Sentry's region and IP addresses.
  a. Open sentry.io and sign in. Check that the organisation for Builtiz is in the EU region: its address
     starts with de.sentry.io, or its settings say "Data Storage Location: EU" (Germany).
     If it is in the US region, stop and tell me: we then create a new organisation in the EU region and
     a project in it, because an organisation's region cannot be changed.
  b. In the organisation's settings, under Security & Privacy, turn on "Prevent storing of IP addresses".
     Ask for my "yes" before saving.
  c. Check how long Sentry keeps events: 90 days or less. The privacy policy says reports of what broke are
     kept up to 90 days. If the plan keeps them longer, stop and tell me.
  d. Report: the region, the IP setting's state, the retention, and the project names (not the keys).
  Why: the privacy policy says Sentry is in the European Union (Germany), that Builtiz asks Sentry not to
  keep IP addresses, and that reports are kept up to 90 days.

Step 2. SENTRY_DSN on the API and the worker.
  (render.yaml lists SENTRY_DSN and the three POSTHOG_ keys with sync: false: the names are in the repo, the
  values only in the dashboard.)
  a. In Sentry, open the project for the server (API and worker) and its "Client Keys (DSN)" page.
     I copy the DSN myself.
  b. Open dashboard.render.com. Add the environment variable SENTRY_DSN to BOTH the API service and the
     worker, in the same sitting, so neither reports without the other. Place the cursor; I paste.
     Ask for my "yes" before each Save. Saving restarts the service.
  c. When each has restarted, open its Logs and look at the start once. Report which of these you see:
     - "[errors] reporting errors from the api to Sentry" (the API) or
       "[errors] reporting errors from the worker to Sentry" (the worker): reports are on.
     - "[errors] SENTRY_DSN is set but Sentry cannot read it, so no errors are reported. Check the value,
       or unset it.": the DSN was pasted wrong. Reports stay off; the service still starts. Tell me, and
       we paste it again.

Step 3. NEXT_PUBLIC_SENTRY_DSN on the web app. ONLY when one of these is true:
  - 30 days have passed since the notice email (section 2 of docs/measurement-setup.md) was sent, or
  - I confirm in this chat that every existing account is mine or a test account.
  If neither, skip this step and tell me so.
  a. In Sentry, open the project for the browser (or the same project, if there is one) and copy its DSN.
  b. Open vercel.com, the Builtiz project, Settings > Environment Variables. Add NEXT_PUBLIC_SENTRY_DSN for
     the Production environment only. Untick Preview and Development. Place the cursor; I paste.
     Ask for my "yes" before saving.
  c. Redeploy Production (the value is read at build). Ask for my "yes" before redeploying.
  d. Before we rely on it: once one real error from the app has reached Sentry, open that event and report
     which fields Sentry filled from the request itself (browser, operating system, device, location).
     The privacy policy says Sentry sees which browser you use; tell me if it shows more than that.

Step 4. Verify publishing alerts.
  a. After deployment, check GET https://<api host>/api/status/publishing directly. Require HTTP 200
     and postingService.mode active. Use the API host. The web app does not proxy this path.
     Keep /api/status for deployment checks and /api/readyz for host readiness.
  b. Done 29 Dec 2026: Sentry's uptime monitor watches the publishing path every minute and emails after
     three failed checks in a row. A planned pause of posting fails it too. To check it again, read the
     monitor and its recipients; ask for approval before saving a change.
  c. Use an isolated test target to verify failure, delivery to the responder, acknowledgement
     and recovery. Never pause live publishing to test an alert. During planned maintenance
     track the expected pause and the deadline to resume. Continue checking other failures.
  Note: Sentry keeps uptime check results in the US and the EU, whatever the organisation's region
  (docs.sentry.io/organization/data-storage-location, "Data Stored in All Locations"). Its uptime docs
  say a check passes, fails or is unknown, and fails when the answer takes longer than its timeout;
  they do not list what else a result holds.

Step 5. The PostHog keys, all three together on the API and on the worker.
  a. Open eu.posthog.com and sign in. Check that the project for Builtiz's app is in the EU Cloud
     (the address is eu.posthog.com). Report its project ID (a number; not secret).
  b. Project settings, before any key is set:
     - Data retention: 1 year.
     - "Discard client IP data": on.
     - Session replay: off.
     - Cookieless server hash mode: on.
     Ask for my "yes" before each save.
  c. Create a personal API key with only the scope person:write, limited to this one project. I copy it
     into 1Password myself.
  d. Open dashboard.render.com, the API service. Add three environment variables in one save:
     POSTHOG_KEY (the project key, phc_...), POSTHOG_PERSONAL_API_KEY (the personal key) and
     POSTHOG_PROJECT_ID (the number). Place the cursor in each; I paste. Ask for my "yes" before saving.
  e. Open the worker. Add the same three, with the same values, in one save. Place the cursor in each; I
     paste. Ask for my "yes" before saving. (Neither service counts anything unless all three are set.)
  f. After both restart, read the API's and the worker's start logs once. Report every line that starts with
     "[analytics]". Both logs must be clean: one that says POSTHOG_KEY is set without another key means that
     service counts nothing, and the worker's "the API has not said it can delete at PostHog" means the API lacks a
     key (the worker then counts nothing). The worker should say "the API can delete at PostHog" within a minute.
  g. Sign in to app.builtiz.com and open Settings. Report whether a "Privacy" section shows
     "Share how I use Builtiz". It shows only when all three keys are set on the API.
  h. Open vercel.com, the Builtiz project, Settings > Environment Variables. Check that
     NEXT_PUBLIC_POSTHOG_KEY (the same project key) is set for Production only; it counts visits to the
     public pages. If it is missing, add it (Production only; I paste), ask for my "yes", and redeploy
     Production, since the value is read at build.

Step 6. The six dashboards.
  Build them in the PostHog project from the tile list in docs/architecture.md, section "Dashboards"
  (in the Builtiz repository, on the dev branch): acquisition, activation, retention, posting health,
  AI assistants, revenue. One dashboard each, one insight per tile, named as the tile is.
  First add a cohort or filter "internal is not true" and use it on every tile built on app events
  (the site's tiles carry no person, so the filter does not apply to them; filter each of them on
  $host = builtiz.com instead). Then, on my own and test accounts' persons, set the person property
  internal = true (I will name the accounts). A person appears in PostHog only after its account sends an
  event, so this waits until each such account has "Share how I use Builtiz" on and has done something.
  An app tile whose event PostHog has never received cannot be picked yet: report which, and skip it.
  Builtiz's own visits to builtiz.com are counted like anyone's (decided 13 Dec 2026): nothing to set up,
  and the site tiles read a little high by them. Do not add a filter by IP address: PostHog cannot apply
  one to these events (section 4 says why). A browser that sends Global Privacy Control or Do Not Track
  still sends nothing, so use one for a long test run you want kept out.
  The "Where visits come from" tile counts unique visitors, never pageviews: the referrer rides on every
  pageview of a visit.
  Use the exact public labels in `CAMPAIGN_LABELS` in `apps/web/lib/site-analytics.ts` for tagged links.
  For example, use `utm_source=github&utm_medium=referral&utm_campaign=profile-kit` for a Profile Kit
  link on GitHub. Add new public labels before sharing links. Unrecognized tags are dropped individually.
  The visit still counts.
  A visitor can submit the launch form directly without clicking the navigation bar. The bar click
  event `site_launch_clicked` cannot tell you how many visitors tried to submit the form. The browser
  records `site_launch_joined` when it sees a successful save, including a repeat for the same address.
  Neither event counts failed submissions. Do not divide successes by bar clicks to report conversion.
  For list size, count retained rows in `early_access_signups` separately. Keep addresses out of
  analytics and campaign tags. A repeat keeps the original consent text. Check that text before
  contacting anyone. Use `account_created` for observed account creation.
  The revenue tiles name events that are not built yet: create the dashboard with a text card saying
  "Not built yet: comes with billing", and no insights.
  Report each dashboard's name and how many tiles it has.

Step 7. The deletion runbook: nothing to click. Remind me of it once, as written in
  docs/measurement-setup.md, section 3.

Step 8. PostHog's backup copies.
  The question to PostHog about how long deleted data stays in its backups is drafted in the body of
  pull request #72 in the Builtiz repository. Open privacy@builtiz.com's mail and start a new email to
  PostHog's privacy contact with that text. Do not send it: I read it and press Send myself.

Step 9. Sentry's alert on billing's alarms. Done 29 and 30 Dec 2026, in three rules; kept here to check them again.
  - "Email limits and billing alarms (every time)": the server project, every event, route is email-cap or
    starts with billing-, no wait between emails.
  - "Posting and worker errors (repeats, at most hourly)": the server project, every event from the worker
    but the two above, or route is analytics-sweep, token-keys or mail-service, once an hour for each issue.
  - "Same error over 25 times in an hour (at most twice a day)": the server and the web project.
  The older rule (a new issue, or one that comes back) stays, so an alarm's first event sends two emails.
  A new alarm's route needs a line in one of these rules, or only its first event is emailed.
  Still to do: e, once a billing alarm has reached Sentry, and the same question for MailNotSent's codes.
  An alert with the code MAIL_NO_ANSWER may be about an email that did go out, with only the answer lost.
  Look at the email's state at the mail service before sending it again.
  Each billing alarm reaches Sentry as an error of type BillingAlarm with a tag "route" that starts with
  "billing-": billing-key, billing-second, billing-unmatched, billing-stuck, billing-abandoned,
  billing-unreadable, billing-set-aside, billing-unsold-price, billing-missed, billing-not-read,
  billing-event-environment, billing-checkout-unbound, billing-checkout-not-read,
  billing-refund-missed, billing-refunds-not-read, billing-clock. Most come from the worker, billing-unreadable and billing-clock from the API, so filter on the route tag, never on where.
  a. In Sentry, open the server project, Alerts > Create Alert > Issues.
  b. Condition: every event, not only a new issue. An alarm's second event may be another person, so
     "a new issue is created" alone is wrong; use "the issue is seen more than 0 times in one minute", or
     the closest your plan offers. Filter: the event's tag route starts with billing-.
  c. Action: email me. Set how often it may act to the shortest allowed.
  d. Ask for my "yes" before saving. Report the rule's name and its exact condition, filter and interval.
  e. Open Issues, search BillingAlarm, and report whether each alarm code (the error's value, such as
     "code BILLING_KEY_REFUSED") is an issue of its own or several codes share one. This was not checked
     when the alarms were built; if they share one, tell me, since one muted issue would then hide them all.
  Note: the menu names above were not checked against Sentry on 13 Dec 2026. If they differ, do what the
  step means and report what you clicked.
```

## 2. The notice email (draft)

To every person who has an account today. Sent by the owner from Builtiz's own address, one email to each, never a list anyone can see. Send it once step 5 is done, so Settings shows the switch the email names. Step 3 waits 30 days after it is sent. Replace `<date>` with the day 30 days after sending, with its weekday ("Monday 11 January 2027"). The email names PostHog and Sentry, as the privacy policy does: a notice about where data goes is the one place outside that page where a service is named.

> **Subject:** Two changes to Builtiz: counting, if you say yes, and reports when something breaks
>
> Hi,
>
> You have an account on Builtiz, so here is a change before it happens.
>
> **Counting how the app is used.** Builtiz can now count what people do in the app, like connecting a social account or scheduling a post. That shows what works and what breaks. It never counts what you write: not your posts, drafts, titles, links, handles or names. The counts go to PostHog, in the European Union, and are kept up to 1 year.
>
> Your account was made before this, so it is not counted unless you turn it on. To turn it on, open Settings, then Privacy, and turn on "Share how I use Builtiz". You can turn it off there at any time, and Builtiz then deletes what it counted.
>
> **Reports when something breaks.** From `<date>`, when a screen of the app stops working, your browser sends a report to Sentry, in the European Union. A report says what broke and where. It never holds what you write, the page's address, your account or your email address. Sentry sees your IP address and which browser you use, as with any request, and Builtiz asks it not to keep your IP address.
>
> The privacy policy says all of this in full: https://builtiz.com/privacy. If you have a question or want your data deleted, reply to this email or write to privacy@builtiz.com.
>
> Thank you for trying Builtiz early.
>
> Builtiz

## 3. After each account deletion

The API asks PostHog again by itself every hour, until PostHog confirms and then for 7 days, and reports a deletion still not confirmed a day later to Sentry as `AnalyticsDeletionOverdue`. When that report comes, or after the API was down, run:

```sh
node apps/api/dist/delete-account-command.js --analytics --confirm
```

Run it where the API runs (its shell on Render), as `docs/account-deletion.md` does: it needs the API's `DATABASE_URL`, `POSTHOG_KEY`, `POSTHOG_PERSONAL_API_KEY` and `POSTHOG_PROJECT_ID`. It asks PostHog again to delete what it holds for every deleted account PostHog has not confirmed, and for those it confirmed in the last 7 days, and the same for every account turned off in "Share how I use Builtiz".

## 4. Builtiz's own visits to the site are counted

Decided 13 Dec 2026: visits to builtiz.com by the people who build Builtiz are counted like anyone's, and the site tiles read a little high by them. Nothing was built and nothing was changed in PostHog. What was looked at first, on 13 Dec:

- **A filter by IP address in PostHog cannot work for the site.** The site counts in PostHog's cookieless mode, and PostHog's docs say such events "lose their IP address before transformations run" (posthog.com/docs/privacy/data-collection). So nothing that drops events as they arrive sees an address, its "Filter Bot Events" list of addresses included. Its "Filter out internal and test users" setting only hides events in an insight, and by its docs "doesn't work if your project discards client IP data" (posthog.com/docs/product-analytics/best-practices); step 5 turns that on, and a cookieless event stores no address either way.
- **Getting the address back** means leaving cookieless mode, so a cookie or an id kept in the browser, and a banner. The 2 Dec decision rules that out.
- **A "don't count this browser" switch on the site** would keep a mark in the browser, which the site never does. Wireframes were drawn and the idea was dropped.
- **What still works with nothing built:** a browser that sends Global Privacy Control or Do Not Track sends nothing (`apps/web/lib/site-analytics.ts`, `browserSaysNo`). For Global Privacy Control: Firefox has the setting, Brave and DuckDuckGo's browsers send it by default, Chrome needs an extension, and Safari has none, on an iPhone too. Chrome has Do Not Track in its own settings.
- **The app is not affected:** its tiles leave out accounts whose person property `internal` is true (step 6).

