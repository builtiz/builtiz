# Telling everyone about a change to the terms or the privacy policy

As of 30 Dec 2026. No such email has been sent. The terms, the privacy policy and the refunds page promise an email **at least 30 days before** a change that affects people's rights, data or X limits. The `terms-change` command sends it.

## Classify the change

Correcting a spelling error, clarifying the same practice or fixing a link can leave people's data and rights unaffected. Keep the policy text accurate in those cases. A change to what Builtiz collects, uses, shares or keeps, or a change to people's rights or X limits, needs review against the existing notice promise.

For a proposed privacy update before public registration opens, confirm the owner of every existing account and review any obligations to people whose data Builtiz already handles, including visitors and people on the launch list. Closed registration alone does not establish that no one relies on the current policy. If everyone with an account is the operator and the proposed update can take effect without delay under the existing commitments and applicable law, record the decision before setting an effective date. Otherwise follow the notice process below. Preserve earlier policy versions.

While a policy is being drafted, keep its effective date separate from the date of the current policy. Before release, review the final description against the features that will be active and set the effective date to the actual date the new policy takes effect. A disclaimer or revised policy cannot remove an existing obligation to give notice. Keep the affected changes inactive until that obligation is resolved.

## Before you send

1. **The founder approves the change and its words.** It is a public promise in the founder's name.
2. **Put the change on the page first,** with the day it starts, since the email sends people there to read it.
3. **Add the change** to `TERMS_CHANGES` in `apps/api/src/terms-changes.ts`, in the same pull request:

   ```ts
   'terms-2027-04': {
     document: 'terms', // or 'privacy'
     startsOn: '2027-04-01',
     changes: ['One whole sentence for each change, of at most 25 words.'],
   },
   ```

   Its name is the key and stays as it is: the command knows by it who was already sent the email. Leave enough days: 30, one more for each day the sending takes, and a week to spare. A day the command is not run counts too, and it stops sending once the last person would hear less than 30 days before.

## Send it

On the API's host, once the pull request is live:

```sh
node apps/api/dist/terms-change-command.js --change terms-2027-04            # the email, and how many people get it
node apps/api/dist/terms-change-command.js --change terms-2027-04 --confirm  # sends it
```

It goes to everyone with an account whose email is confirmed, the oldest account first. It uses at most a quarter of the emails Builtiz may send in an hour and a day (7 and 12 by default, and none when either limit is under 4: the command says so) (`docs/architecture.md`, "Sign-in"), so people still hear about their posts. Then it stops with exit code 2: run it again in an hour or the next day, until it says nobody is left. Two runs at once never write to one person twice. Only a run that dies between a send and its record sends that one again.

| It says | Do |
|---|---|
| `Left: 0.` | Done |
| `A quarter of EMAIL_MAX_PER_HOUR or EMAIL_MAX_PER_DAY is less than one email` (exit code 1) | Nothing was sent. Raise both to 4 or more |
| `Its emails for now are used up.` (exit code 2) | Run it again in an hour, or tomorrow |
| `Another change held those people for a moment` (exit code 2) | Run it again |
| `The last person would hear less than 30 days before it starts.` (exit code 1) | Nothing was sent now. Move the start, in `terms-changes.ts` and on the page |
| `Not taken by the mail service: N` | Run it again. If the number stays, look at those addresses in the mail service |
| `Email never confirmed, so not sent: N` | Nothing: such an address may be someone else's |

It prints counts, never an address. Only the hosted copy sends it: another copy has its own operator and its own terms.
