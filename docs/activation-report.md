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

## Second-week repeat usage

Use the companion [repeat-usage query](../scripts/activation-repeat.hogql) for a weekly Retention dashboard report. It uses the same source events as activation and returns only aggregate counts. It covers a rolling four-week signup cohort from 42 to 14 days ago. Every account has had two full weeks to act. The first-week activation report above uses a newer cohort, so compare first- and second-week counts within the repeat-usage report itself.

The windows use elapsed time since observed signup. Week one is day 0 through the end of day 6. Week two is day 7 through the end of day 13. A qualifying activity is a committed editor draft, a successful assistant `create_draft` response, or an accepted scheduling request (including Post now). A delivery may happen automatically after someone has left Builtiz, so delivery events alone do not establish a return. The definition works across all assistants and includes users who switch between the editor and an assistant.

| Field | Meaning |
|---|---|
| `signups` | Observed signups with both weeks elapsed |
| `first_week_drafted`, `first_week_editor_drafted`, `first_week_assistant_drafted` | Accounts reaching each draft milestone within week one |
| `first_week_future_scheduled`, `first_week_post_now_requested`, `first_week_posted` | Future schedules, immediate requests and observed deliveries within week one |
| `first_week_active`, `second_week_active` | Accounts with qualifying activity during each week |
| `returned` | Accounts with qualifying activity in both weeks |
| `first_observed_activity_in_week_two` | Accounts with qualifying activity in week two and no observed qualifying activity in week one |
| `returned_after_editor_draft`, `returned_after_assistant_draft` | Accounts returning in week two after an observed draft on each of those surfaces in week one |
| `second_week_active_after_delivery` | Accounts with a confirmed delivery in week one and qualifying activity in week two, including accounts missing an earlier schedule or draft event |
| `returned_with_editor_draft`, `returned_with_assistant_draft`, `returned_with_schedule` | How accounts active in week one used Builtiz in week two |

Calculate repeat usage among activated writers as `returned / first_week_active`. For users who drafted in week one, compare `returned_after_editor_draft / first_week_editor_drafted` with `returned_after_assistant_draft / first_week_assistant_drafted`. For the first-delivery hypothesis use `second_week_active_after_delivery / first_week_posted`. Denominators of zero yield unavailable rates. These groups overlap, so percentages cannot be added. Compare results over multiple mature cohorts before drawing conclusions from small samples.

All the first-week report's privacy and data-coverage limits apply. This is observed repeat productive activity, and edits, read-only sessions, and assistant conversations without a saved draft or schedule are outside its coverage. Repeated assistant calls are emitted separately, and a stored-answer replay across a window boundary can contribute a return observation. Each account still counts once per window. A canceled or unscheduled post remains an observed scheduling request, and a failed, uncertain or deleted post cannot be inferred as delivered from that request. An account that has deleted its analytics disappears from the observed cohort when the deletion completes. Incomplete analytics coverage can hide genuine activity even within mature windows, so an absence cannot establish churn. Mark internal and test accounts using the established `internal` person property before reporting either result. Unmarked test accounts may enter the counts.

The repeat-usage report is prepared locally. To verify with synthetic fixtures run `node --test scripts/activation-repeat.test.mjs` using the repository's supported Node version. The test exercises the aggregate SQL in an in-memory SQLite database with source syntax adapted for the fixture. Validate the HogQL expressions in the approved PostHog project when the report is enabled. No new event, consent field, database read, export of individual identifiers, or dashboard setup is required to calculate the local fixture counts.
