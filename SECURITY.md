# Security

Builtiz holds sign-ins to people's social accounts, so a security report comes before other work.

## Report a problem privately

Use [GitHub's private report form](https://github.com/builtiz/builtiz/security/advisories/new). The report stays private: it is visible to you, to the people who manage this repository's security, and to anyone they add to help fix it. Please do not open a public issue for a security problem.

If you cannot use GitHub, write to hello@builtiz.com with "Security" in the subject. Do not put the details in the first email: ask for a private place to send them.

Tell us what you did, what happened, what you expected, and which commit you tested. Never include real passwords, keys or another person's data.

## What happens next

One person maintains Builtiz. The aim is a first answer within 7 days. You will hear whether the problem is confirmed, and again when it is fixed. If you want credit, your name goes in the published advisory. There is no paid reward.

## What to test on

Test on [your own local copy](docs/self-host.md). Do not test on app.builtiz.com or builtiz.com in a way that reads other people's data, sends posts, or slows the service.

## Which version gets fixes

There is no numbered release yet. Fixes go to the newest commit on `dev`. A self-hosted copy gets a fix when you update it.

## How Builtiz is checked

- Every pull request is scanned for secrets in the history and with CodeQL.
- Actions and container images are pinned to exact versions, and Dependabot offers updates each week.
- What was checked, what was found and what is still open: [the security pass](docs/security.md) and "Known gaps" in [the architecture](docs/architecture.md#known-gaps).
