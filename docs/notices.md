# Telling everyone about a change to the terms or the privacy policy

As of 27 Dec 2026. No notice has been sent. The terms, the privacy policy and the refunds page promise an email **at least 30 days before** a change that affects people's rights, data or X limits. The `notice` command sends it.

## Before you send

1. **The founder approves the change and its words.** A notice is a public promise in the founder's name.
2. **Put the change on the page first,** with the day it starts, since the email sends people there to read it.
3. **Add the notice** to `NOTICES` in `apps/api/src/notices.ts`, in the same pull request:

   ```ts
   'terms-2027-04': {
     document: 'terms', // or 'privacy'
     startsOn: '2027-04-01',
     changes: ['One whole sentence for each change, of at most 25 words.'],
   },
   ```

   Its name is the key and stays as it is: the command knows by it who was already sent the email. Leave enough days: 30, and one more for each day the sending takes.

## Send it

On the API's host, once the pull request is live:

```sh
node apps/api/dist/notice-command.js --notice terms-2027-04            # the email, and how many people get it
node apps/api/dist/notice-command.js --notice terms-2027-04 --confirm  # sends it
```

It goes to everyone with an account whose email is confirmed, the oldest account first. It uses at most half of the emails Builtiz may send in an hour and a day (`docs/architecture.md`, "Sign-in"), so people still hear about their posts. Then it stops with exit code 2: run it again in an hour or the next day, until it says nobody is left. A person is never sent the same notice twice, also when two runs overlap.

| It says | Do |
|---|---|
| `Left: 0.` | Done |
| `The emails that can wait are used up for now.` (exit code 2) | Run it again in an hour, or tomorrow |
| `The last person would hear less than 30 days before it starts.` (exit code 1) | Nothing was sent. Move the start, in `notices.ts` and on the page |
| `Not taken by the mail service: N` | Run it again. If the number stays, look at those addresses in the mail service |
| `Email never confirmed, so not sent: N` | Nothing: such an address may be someone else's |

It prints counts, never an address. Only the hosted copy sends it: another copy has its own operator and its own terms.
