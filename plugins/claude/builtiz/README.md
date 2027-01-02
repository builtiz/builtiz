# Builtiz

Turn a newsletter, release note or event announcement into posts that fit each network. Plan a week of content, keep your voice consistent and review what actually went out.

## Try it in chat

Start a new standard Claude chat. Type `/builtiz`, select **launch-campaign** and try the example below. If a skill appears in the menu but Claude cannot load it, switch out of incognito mode and start a new chat. Use a fictional example for your first try.

> Our library is opening on Sundays at 10 am for the first time this week. Write one LinkedIn post and one Bluesky post. Keep both in chat.

**LinkedIn** · Looking for a quiet place to study on the weekend? Starting this week, the library opens at 10 am on Sundays.

**Bluesky** · Sunday at the library? For the first time, our doors open this Sunday at 10 am.

## Five ways to use Builtiz

| Skill | Try asking |
| --- | --- |
| Launch campaign | “Announce our new Sunday hours. Give me a Saturday reminder too.” |
| Repurpose | “Turn this newsletter excerpt into posts for LinkedIn, Bluesky and Discord. Save the versions as one Builtiz draft.” |
| Weekly plan | “Plan three posts for next week. Check for conflicts with my scheduled Builtiz posts and leave the calendar unchanged.” |
| Brand voice | “Use the two examples below to make this announcement sound like us. Keep the original dates.” |
| Performance review | “How many posts went out last week? Break down confirmed deliveries by network and show available Bluesky engagement.” |

## Connect your account

You can write in chat without a Builtiz account. For saved drafts, calendar checks or reports, open the Builtiz connector in the plugin and sign in. New Builtiz registrations are currently closed.

Start with **Drafts only**. If several profiles match, select the intended profiles. Claude receives a Builtiz-created label for each X account. When you need to match that label with a profile, review the real account in Builtiz before choosing a destination. Saved templates and groups need separate access in Builtiz Settings. The skills can save new drafts when you ask. None schedules or publishes a post. After saving, follow **Review in Builtiz** or open **Approvals** in Builtiz. Scheduling and posting through the connector require separate permission for the selected accounts and explicit confirmation. Any request that includes X requires final review of all destinations, the exact text, media and time in signed-in Builtiz, even if you ask to post now. Direct connector scheduling or posting for a request that includes X is refused for the whole request. Keep the requested destinations together and finish that review in Builtiz.

Builtiz counts confirmed deliveries separately from drafts. One draft delivered to two profiles counts as two deliveries. Public engagement counts are available for supported Bluesky and Mastodon posts. Missing counts stay unknown.

## Data and permissions

The plugin contains writing instructions and one remote connection to [Builtiz](https://app.builtiz.com/mcp). It runs no local scripts or background jobs. Claude writes the copy. When you ask for a Builtiz check or save, Claude sends the relevant text, choices and identifiers to Builtiz. Length checks send the text even without sign-in.

Depending on your request and permissions, Claude can receive profile names, drafts, template text, groups, delivery details and engagement counts. For X, assistant results use a Builtiz-created destination label in place of a provider-supplied profile name or handle. Open Builtiz to see the real profile and delivery details. Builtiz can request public counts from Bluesky or Mastodon and keep observations. The plugin has no separate data store. Builtiz keeps saved work in your account under its [privacy policy](https://builtiz.com/privacy).

To end access, disconnect the assistant in Builtiz Settings. Removing the plugin alone may leave the connection active. Disconnecting keeps existing drafts and does not cancel scheduled posts.

[Setup guide](https://builtiz.com/assistants/claude) · [Support](https://builtiz.com/support) · [Terms](https://builtiz.com/terms) · [License](https://github.com/builtiz/builtiz/blob/dev/LICENSE)
