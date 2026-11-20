# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Solo builders who ship a product and need to talk about it, and solo creators whose audience is their main channel. Both are one person doing marketing alongside their real work. Posting is a chore they want done well and out of the way, not a job they want to hand to a team.

## Product Purpose

Builtiz drafts posts in the builder's own voice, shapes each draft for X, LinkedIn and Bluesky, and publishes it on schedule. Success means a person writes less, posts more often, and never has a post go out twice or go out wrong.

## Positioning

One source, many native posts, and drafts that sound like the person who wrote them. A builder writes one idea once; Builtiz learns that builder's voice and produces a version for each network in that network's own length and style, approved in one place. A generic scheduler can queue text, and a generic AI writer can produce text, but neither keeps one person's voice across networks while guaranteeing exactly-once publishing.

## Operating Context

- Work happens in the web app: a list of drafts, a two-pane Write screen, and later a week view and an approvals queue.
- Networks in v1: X, LinkedIn (personal profile) and Bluesky. Build order is Bluesky, X, LinkedIn.
- The web app and the API run hosted; the API and worker run in one region with the database.
- The product is in private use before launch. Sign-up is off and sign-in does not exist yet.

## Capabilities and Constraints

Built today: create, edit, search, page through and delete drafts; saves as the person types; a save names the revision it changes, so two saves at once cannot silently overwrite each other.

Built in the publishing core, not yet wired to a screen or a network: scheduled posts, one post at a time per account, exactly-once publishing with a check when a result is unclear.

Not yet built: scheduling in the app, connecting accounts, sign-in, AI drafting, results.

Constraints future work must keep:
- A post is sent once or marked failed, never twice.
- Publishing claims a post before any network call.
- Plain words for every person-facing sentence (`docs/ui-copy.md`); a network's raw error text is never shown.
- AGPL-3.0 licence for the whole product.

## Brand Commitments

- Name: Builtiz. The product was called Brightnoise until 17 Nov 2026; do not reintroduce that name.
- Voice of the product itself: plain, direct, and calm. The drafts it writes are in the builder's voice, not Builtiz's.

## Evidence on Hand

- No customer testimonials, case studies, usage numbers, or benchmarks exist yet. Future work must not invent any of them.
- The only real users are the founder and their own drafts.

## Product Principles

1. A post goes out once or is marked failed. Speed never overrides this.
2. A draft should sound like the person who wrote it. Generic output is a failure, not a starting point.
3. One idea, shaped per network, approved in one place.
4. Plain words and a calm surface. The person should always know what is saved, what is scheduled, and what needs them.

## Accessibility & Inclusion

- Text meets WCAG AA contrast (4.5:1); the current palette was measured against that bar (`docs/design-system.md`).
- Every state carries words as well as colour.
- Every control works by keyboard, with a visible focus state.

## Open decisions

- Launch date.
- A dark theme. The current look is light only.
- Whether the public landing page gets its own, more expressive direction. Its surface mode is decided in the surface brief, not here.
