# Telling everyone about a change to the terms or the privacy policy

As of 27 Dec 2026. No such email has been sent. The terms, the privacy policy and the refunds page promise an email **at least 30 days before** a change that affects people's rights, data or X limits. The `terms-change` command sends it.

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
