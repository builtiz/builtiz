import { RULES, type Network } from '@builtiz/connectors/rules';
import type { Email, Mailer } from '../sign-in/mailer.js';

/**
 * The email the owner of this copy of Builtiz gets, once per hold, when Builtiz's own account at a network cannot
 * post (X: out of credit, or its spending limit reached). Builtiz's problem, not a person's: the people whose posts
 * wait see "Builtiz can't post on X" and are not emailed. Words follow docs/ui-copy.md. The network's own answer is never in
 * the email: the engine logs it when the hold starts (network-router.ts), and the email says where to find it.
 */
export function heldNetworkEmail(input: { to: string; network: Network; detail: string }): Email {
  const name = RULES[input.network].name;
  return {
    to: input.to,
    subject: `Builtiz can't post on ${name}`,
    text:
      `Builtiz's own ${name} account can't post right now, so posts to ${name} wait. Nothing was posted twice, and every waiting post stays scheduled.\n\n` +
      `Check the account's credit and spending limit at ${name}. Builtiz tries the waiting posts again by itself. They post when ${name} accepts them. Builtiz's status check (/api/status) lists ${name} until then.\n\n` +
      `The full answer from ${name} is in Builtiz's log.`,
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
