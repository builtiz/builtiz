# One private invitation while registration is closed

Use the private invitation for an approved email-only trial of account creation. The API must still report registration closed. The public Create account path and new account creation via a network remain closed.

The default is to have no private invitation enabled. Only the API setting `PRIVATE_SIGNUP=true`, with `SIGNUPS=closed` and email configured, enables it. The web app and both services' plan settings stay the same. Issuing and finishing need `BILLING=free`. On a hosted copy, the publishing worker must also report the matching current policy, with no conflicting worker report.

## Operator steps

On a deployed image without pnpm, use `node apps/api/dist/private-signup-command.js --issue` or `node apps/api/dist/private-signup-command.js --revoke`. Supply the approved address through protected standard input for issuance only. Do not paste a link or put an email address in a shell command.

1. Verify the intended copy, its registration and plan settings, and the one approved tester's email address. Build and deploy the reviewed release before enabling the private invitation switch.
2. From the trusted operator environment using the same database and settings as the API, supply that email as one line on standard input to `pnpm --filter @builtiz/api private-signup --issue`. Use an operator-controlled variable or secret source for the address. Keep the address and the invitation link out of logs and public reports.
3. Ask the tester to open the email on a signed-out browser, read which email it names and choose a password. Opening the link alone changes nothing. The link lasts 24 hours and can be finished once. Completing it creates a confirmed account enrolled in Free, starts its personal allowance from creation and signs in. Later sign-in and password recovery use the normal routes.
4. Test the new account's Free limits and the intended journey, then disable the switch. The tester keeps their account. Public registration remains closed.

If the recipient was wrong, the mail result is uncertain, or a link needs replacing, verify that nobody finished it. Run `pnpm --filter @builtiz/api private-signup --revoke` to withdraw a pending link. A replacement needs a new issuance. Revocation also works while the switch is off. A worker policy disagreement prevents completion without using up the link.

A pending invitation stores only the named email and the hash of its token in the normal code table. Hourly cleanup removes expired invitations. A successful enrollment consumes the invitation and leaves a non-identifying marker that prevents another invitation on this copy, even after the tester deletes their account. Withdrawing a link cannot remove that marker. Test and production copies have separate records. The command never changes an existing account.

Keep the private invitation switch off after the trial, including on new copies.

When restoring from an earlier backup, keep the switch off and withdraw any pending link on the restored copy. Reconcile the recorded trial outcome before considering whether an invitation can be used, since a backup taken before enrollment cannot prove the invitation is still unused.
