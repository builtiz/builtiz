import { isMcpAddress } from './assistant-step';
import { assistantHref, shownAssistants } from './site-assistants';
import { CLOSED_WORDS } from './site-claims';
import { dailyAssistantExample } from './site-pricing';

export const ASSISTANT_CAN = [
  'Your assistant can read your drafts, posts and connected social accounts in Builtiz.',
  'It can create drafts and edit existing ones. Review new drafts in Approvals.',
  'With scheduling enabled, it can post, schedule or cancel posts for the accounts you choose. Builtiz tells it to ask first but can’t see your chat.',
  `${dailyAssistantExample()} You can undo anything an assistant schedules before it posts.`,
] as const;

/** Builtiz's own side of disconnecting, the same for every assistant (Settings, AI assistants). */
export const DISCONNECT_IN_BUILTIZ = 'In Builtiz, open Settings, then AI assistants. Open the assistant menu and choose Disconnect. This removes the assistant’s future access only. It does not cancel scheduled posts or put them on hold. They can still post unless you unschedule them. Disconnecting a social account is different. Scheduled posts for that account wait on hold until it reconnects.';

/**
 * The account line's words, in the phase they are true in. Before launch they are the pricing page's own, so the two
 * pages never say it differently.
 */
export const ACCOUNT_WORDS = {
  need: 'You need a Builtiz account.',
  closed: CLOSED_WORDS,
  open: 'All Builtiz plans include AI connections, even Free.',
} as const;

/**
 * Builtiz's own need, first under "What {name} needs" on every assistant page (Fable's review of #138): the steps sign
 * in to Builtiz, so a person needs an account there. Before launch that alone: "not open yet" is said once, above the
 * steps (`closedLine`, Register 13 Dec, 5). Once open, that every plan has the assistant connection
 * (apps/web/PRODUCT.md, the free plan's row).
 */
export function accountLine({ prelaunch }: { prelaunch: boolean }): string {
  return prelaunch ? ACCOUNT_WORDS.need : `${ACCOUNT_WORDS.need} ${ACCOUNT_WORDS.open}`;
}

/**
 * Where "Approvals" in "Try it" links: the app's Approvals, only once anyone can make an account. Before launch a
 * visitor with none would land on a sign-in they cannot pass, so it stays a plain word.
 */
export function approvalsHref({ prelaunch, appUrl }: { prelaunch: boolean; appUrl: string | null | undefined }): string | null {
  return !prelaunch && appUrl ? `${appUrl}/approvals` : null;
}

export function assistantRows(address: string, day: Date = new Date()): { id: string; name: string; href: string }[] {
  if (!isMcpAddress(address)) return [];
  return shownAssistants(day).map((one) => ({ id: one.id, name: one.name, href: assistantHref(one) }));
}


export { isMcpAddress } from './assistant-step';
