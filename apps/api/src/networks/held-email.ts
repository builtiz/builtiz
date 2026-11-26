import { RULES, type Network } from '@builtiz/connectors/rules';
import type { Email, Mailer } from '../sign-in/mailer.js';

/**
 * The email the owner of this copy of Builtiz gets, once per hold, when Builtiz's own account at a network cannot
 * post (X: out of credit, or its spending limit reached). Builtiz's problem, not a person's: the people whose posts
 * wait see "Waiting on X" and are not emailed. Words follow docs/ui-copy.md. The network's own words are given last,
 * for the owner to look up, since this email goes to the person who runs Builtiz and not to someone posting.
 */
export function heldNetworkEmail(input: { to: string; network: Network; detail: string }): Email {
  const name = RULES[input.network].name;
  return {
    to: input.to,
    subject: `Builtiz can't post on ${name}`,
    text:
      `Builtiz's own ${name} account can't post right now, so posts to ${name} wait. Nothing was posted twice, and every waiting post stays scheduled.\n\n` +
      `Check the account's credit and spending limit at ${name}. Waiting posts are tried again on their own, and go out once ${name} takes them. Builtiz's status check (/api/status) shows the hold until then.\n\n` +
      `What ${name} answered: ${input.detail.slice(0, 300)}`,
  };
}

/** Sends that email. A failure is logged and never thrown. */
export async function emailHeldNetwork(mailer: Mailer, input: { to: string; network: Network; detail: string }): Promise<boolean> {
  try {
    await mailer.send(heldNetworkEmail(input));
    return true;
  } catch (error) {
    console.error(`[networks] the email about a held network was not sent: ${error instanceof Error ? error.message.slice(0, 200) : 'unknown'}`);
    return false;
  }
}
