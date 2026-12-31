# First-week activation report

The [activation query](../packages/analytics/reports/activation.hogql) uses the existing consent-gated app events in PostHog. It returns one row of aggregate account counts. The product hypothesis is that publishing a first post within seven days of signup predicts longer-term retention.

## Use the report

In the Builtiz PostHog project, open the SQL query editor, paste the query and run it. Save the result on the Activation dashboard as **First-week activation**. Re-run weekly. Mark internal, demo and test accounts with `internal = true` in PostHog first, as described in [measurement setup](measurement-setup.md). The query excludes marked internal accounts and Builtiz's test network. The query uses the previous 28 days of signups with seven full days elapsed, so recent signups still completing their first week are excluded. Each milestone must fall within the first seven days of its account's timestamp, with the end excluded. All account counts within a row use the same cohort. A local SQLite fixture exercises the aggregation and path conditions. The HogQL source expressions and actual project have yet to be validated in PostHog.

Use the following fields to understand where people get stuck. For a cohort conversion rate, divide the corresponding count by `signups` (leave the rate unavailable for an empty cohort).

| Field | Meaning |
|---|---|
| `signups` | Accounts with an observed `account_created` event in the mature cohort |
| `social_connected` | At least one newly connected social account, excluding reconnects |
| `assistant_connected` | At least one completed assistant connection (`assistant_connected`) |
| `either_connected` | At least one of the two connection types |
| `drafted` | At least one committed editor draft (`draft_created`) or completed assistant `create_draft` tool call (`drafted` outcome) |
| `editor_drafted`, `assistant_drafted` | Accounts that reached the draft milestone through each surface |
| `assistant_connected_then_drafted` | Accounts with an assistant connection followed by an observed successful assistant draft call |
| `drafted_and_social_connected` | Both a draft and a new social connection in either order |
| `social_first`, `draft_first`, `same_second` | The order of those two first milestones among accounts that reached both (second-resolution timestamps have ties) |
| `scheduled_or_post_now` | At least one accepted schedule request, including immediate publishing |
| `future_scheduled`, `post_now_requested` | Schedule events with `post_now = false` and `post_now = true`, respectively |
| `scheduled_after_both` | At least one accepted schedule or immediate publishing request after both a draft and a new social connection |
| `posted` | At least one observed `post_posted` event within seven days, the activation hypothesis |
| `completed_observed_path` | A qualifying schedule followed by a `post_posted` for the same post ID within seven days |

`editor_drafted` and `assistant_drafted` can overlap, as can `social_connected` and `assistant_connected`, and `future_scheduled` and `post_now_requested`. Each count represents distinct accounts. A scheduled submission to several networks, repeated events, or several assistant drafts by one account still count once per milestone. Re-run before interpreting any count as final, since analytics deliveries can arrive late.

Compare `drafted_and_social_connected` to `scheduled_after_both`, and `scheduled_after_both` to `completed_observed_path`, to locate drop-off after readiness. The gap between `assistant_connected` and `assistant_connected_then_drafted` isolates the observed assistant connection-to-draft step. Use `posted` as the overall activation rate. The strict path can be lower because a connection, editor save, schedule or matching delivery event is missing. The strict path is an account-level sequence: we match the post ID for scheduling and delivery, and the earlier draft and connection milestones need only belong to the same account.

## Interpretation limits

- Account creation is the server's event for a first sign-in method saved. Anonymous site or launch-form visits cannot be joined to this cohort.
- Analytics sharing preferences, deletions, transport interruptions and events from before measurement started affect the observed cohort. It is a measure of participating accounts and their observed events. Enabling sharing later can emit the original signup timestamp while missing earlier actions. Mark all internal accounts before interpreting the results. Do not infer that every account without an observed milestone abandoned the product.
- Assistant connection records are created when authorization completes. A successful draft call is evidence of use. A replay can report an existing draft, but each account can add only one to the corresponding count. The editor's creation event covers the initial save. The report cannot establish whether the first saved text was ready to publish.
- `post_scheduled` means a committed schedule, including Post now, even if the post is on hold or due after the first week. `post_posted` means the network took it, a later check found it, or the person settled it as posted. Failed, unconfirmed, on-hold and merely approved posts do not satisfy the delivery step. Manual positive settlement is included as recorded by the existing event.
- Report values do not change publication behavior, account grants, sharing preferences or the events sent. Query only the existing PostHog event data and do not export per-account IDs, properties or draft text. Treat counts in a small cohort as private operational information.
