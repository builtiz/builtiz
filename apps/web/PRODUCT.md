# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Solo builders: one person who has shipped an app, a tool or a side project and now has to tell people about it. They post on X, LinkedIn, Bluesky and, soon, Threads and Mastodon. Their job is to get one piece of news out on every network without rewriting it by hand for each one, at a time people will see it, and without it going out twice or not at all.

## Product Purpose

Builtiz is the marketing platform for solo builders. Today it lets a person write a post once, see it shaped for each network (length, link card, how it reads there), choose where it goes, and schedule it. It posts each post once or marks it failed and says why. Drafting posts in the builder's own voice from what they shipped is planned, not built. Success: the builder spends minutes, not an evening, on each announcement, and trusts that what they scheduled went out.

## Positioning

One post, shaped for each network, from one screen made for one person. A scheduler built for agencies and teams sells seats, queues and analytics; Builtiz shows the person how their own words will look on each network before they post, and says plainly what it does today.

## Operating Context

Writing happens beside the product's own work: after a release, a changelog entry or a fix. The builder writes in the composer, picks networks in the rail beside the words, checks the preview per network, and schedules from the bar at the foot. The Calendar shows what is waiting and what went out.

## Capabilities and Constraints

- Networks live today: Bluesky and LinkedIn. Mastodon is built and can be connected on the hosted copy; the landing page says it is built and opens soon until its check on a real server. X and Threads follow, one pull request each. A page names only networks that are live, through `lib/site-claims.ts`; the privacy policy and the deletion page also cover a network built and connectable before it opens (`BUILT_NOT_OPEN`).
- Before launch, sign-ups are closed; the site offers "Email me at launch" and keeps only the email address.
- Plans start at $29 a month, shown only once billing is live.
- AI drafting is not built. The second headline ("Posts from what you shipped, in your voice.") switches on by a setting once it is.
- The code is AGPL-3.0 and goes public at launch.

## Brand Commitments

- Name: Builtiz, everywhere. No personal name on any page.
- The site keeps the app's look, "Airy" (`docs/design-system.md`): same tokens, type (Schibsted Grotesk) and pieces, at marketing scale and with more drama. One product, one look.
- Words follow `docs/ui-copy.md`: plain words, no internal terms, no hype.
- Headline: "Write once, shaped for each network." (decided 25 Nov 2026).

## Evidence on Hand

- The real app: composer, network rail, preview per network, schedule bar, Calendar. Product screens on the site are built from these components with sample posts marked as samples.
- The landing page's live demo: a visitor types a post and sees it shaped for each network before any sign-up (`lib/site-demo.ts`).
- No customers, testimonials, logos, usage numbers or press. None may be invented.

## Product Principles

1. Show the product doing its job; never claim what it does not do yet.
2. Fewest clicks for the person's job.
3. Calm and exact over loud: the words a person writes are the hero.
4. Exactly once: a post goes out once or is marked failed, never twice.
5. One product, one look, from the shared components.

## Accessibility & Inclusion

WCAG 2.1 AA: text at 4.5 to 1, one keyboard focus pattern, nothing carried by colour alone (`docs/design-system.md`).
