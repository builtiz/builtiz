# YouTube, TikTok and Instagram: questions for the founder (one batch)

As of 14 Dec 2026. **All answered 14 Dec:** question 1, A without a fixed date (TikTok's app review is asked for the day the TikTok slice passes its live check; Register 14 Dec, networks 3); question 2, A (Unified Login, the app owned by a business portfolio; Register 14 Dec, networks 1); question 3, A (a gate per account; Register 14 Dec, networks 2).

Three questions, asked once. Not asked again: building all three before launch, each for the founder's own accounts first (Register 13 Dec, 44); a verified business for Meta (question 1 of the media research, its options private; answered 14 Dec: in stages, no dates, Register 14 Dec, networks 6). Names, the upload timing on YouTube, sending TikTok media by address and the order of checks are Claude's calls, each with its evidence in the briefs (`youtube.md`, `tiktok.md`, `instagram.md`, `shared.md`).

## 1. When does Builtiz ask TikTok to review it? (Answered 14 Dec: A, the day the live check passes, no fixed date)

**Why it needs you:** it is your submission to TikTok, it decides when TikTok posts can be public, and a refusal costs weeks.

**Found** (TikTok's pages, read raw 14 Dec; `tiktok.md`, 1 and 11):
- Until the audit, every post is private to the poster, the account must be private, and 5 people a day can post (Content Sharing Guidelines, 30 Nov 2026). The audit comes after app review; its form is behind sign-in, and no page gives its time. App review "may take several days to two weeks".
- App review refuses "Apps that are still in development or testing" and apps "for private or personal use"; it wants "an externally facing fully developed website" with the privacy and terms links visible, and demo videos recorded in the sandbox for a first review.
- The guidelines' "Intended Use": an app must be "intended for a wide audience, not limited to internal groups/private use"; not acceptable: "A utility tool to help upload contents to the account(s) you or your team manages."
- TikTok's own example of a good app description is "Manage all your social media content in one place."
- Builtiz's site is public with pricing today; sign-ups open 1 Feb; the TikTok slice is built around 11 Jan (plan.md).

| Option | Pros | Cons | Cost |
|---|---|---|---|
| **A. Submit app review the week the TikTok slice passes its live check (about 11 Jan)**, saying sign-ups open 1 Feb, with a reviewer account | Earliest public TikTok posts: the audit can start before 1 Feb | TikTok may read sign-ups off as "in development" and refuse; a refusal means a second submission | About 1 hour of your time for the submission (Claude writes the answers and the demo script; you record and submit) |
| **B. Submit on 1 Feb, when sign-ups open** | Plainly a public product; lower refusal risk | TikTok posts stay private for everyone until about March (review up to 2 weeks, then the audit, time unknown) | The same hour, later |

**Recommendation: A.** A refusal costs a resubmission on 1 Feb, which is where B starts anyway. What would change it: TikTok's portal showing, when you open it, that a refused review blocks or delays the next one. **Confidence: 65%.**

## 2. If a new Meta app can no longer use Instagram's own sign-in, which way for Instagram? (Answered 14 Dec: A)

**Why it needs you:** both fallbacks need an account step only you can take, and each changes what a person connecting Instagram sees.

**Found** (Meta's pages, read raw 14 Dec; `instagram.md`, 2):
- Meta's migration guide: "Newly created apps can't set up the Instagram API with Instagram Login." Meta's "Create an Instagram app" page: it "is automatically added to your app." Only a new app's dashboard settles it; you create a new app and look (about 5 minutes in the Instagram prompt). The setups may show only after the Instagram use case is added, which cannot be undone on that app; that new app is the one Instagram would use anyway, so nothing else is touched.
- **Unified Login** (Meta's recommended setup): the app must be "owned by a business portfolio"; the person picks a business portfolio, then the account. Meta: "Many clients think of their business as just their Instagram account"; also "Every Instagram professional account already has one". Whether an unverified portfolio can own the app is inference (the app flow offers "An unverified business portfolio").
- **Facebook Login:** each person needs a Facebook Page linked to their Instagram account.
- Instagram is first in the cut order (plan.md).

| Option | Pros | Cons | Cost |
|---|---|---|---|
| **A. Unified Login, the new app owned by a business portfolio** (unverified at first; you create it in Meta Business, free) | Meta's recommended path, where new features ship; no Page for anyone; tokens can be set to not expire | A person sees a business portfolio step; Builtiz's app owned by a portfolio you create | About 10 minutes of your clicks; about half a day more build. Risk: Meta says an app must be connected to a business that "has completed Business Verification before you can publish your app" (`4-instagram.md`); if that also gates Standard Access, A stops until verification |
| **B. Facebook Login** | Reads captions back and deletes test posts by API; Meta's oldest path | Every person needs a Facebook Page linked to Instagram, which most solo builders do not have | About 10 minutes of your clicks (a Page for the brand) |
| **C. Both Unified (or Instagram) Login and Facebook Login,** side by side, as Postiz does | A person with a Page and one without can both connect | Meta allows one setup per app ("Your app can either use Facebook Login or Instagram Login but not both"), so two Meta apps, two sign-ins to build, test and keep, two reviews | About 1.5 days more build; your clicks for a second app |
| **D. Wait:** build Instagram only on Instagram's own sign-in; if the new app cannot, Instagram moves after launch | Nothing new to set up | Instagram may not come before launch | None now |

**Recommendation: A** if the new app cannot use Instagram's own sign-in (if it can, nothing to decide). What would change it: Meta asking for Business Verification before Unified Login works at all under Standard Access; then D. **Confidence: 60%.**

## 3. A gate per account for networks still in review: yes? (Answered 14 Dec: A)

**Why it needs you:** plan.md wrote it as Claude's reading, to confirm; it decides who sees YouTube, TikTok, Instagram and Threads after sign-ups open.

**Found** (repo, 14 Dec; `shared.md`, 2): each network's switch is global today (`apps/api/src/networks/networks.ts:101`), so turning YouTube on for you turns it on for everyone. Then everyone meets Google's "unverified app" screen and uses up the project's "100 new users in total" (it "cannot be reset"), and Google warns running out can "cause Google sign-in to be disabled"; TikTok and Instagram refuse anyone who is not a tester at their own page, after Connect. `BILLING_ACCOUNTS` already limits a switch to listed accounts.

| Option | Pros | Cons | Cost |
|---|---|---|---|
| **A. A gate per account** (`<NETWORK>_OFFERED=accounts` with a list of account ids), for YouTube, TikTok, Instagram and Threads | You and named testers use each network from the day it is built; nobody else sees a Connect that fails; open each with one value when its review passes | One more value per network to keep right | About half a day, once, in the first of the three slices; Threads' move is one more small change |
| **B. Global switches only,** each off on the hosted copy until its review passes | Nothing to build | From 1 Feb, turning a network on for yourself turns it on for everyone; you stop using it until the review | None |
| **C. Global switches on** | Nothing to build | Everyone meets failing connects or Google's warning screen; Google's 100-user cap can run out | None |

**Recommendation: A.** What would change it: all three reviews passing before 1 Feb (not expected). **Confidence: 85%.**
