import { isUndoLinkAnswer, type UndoLinkAnswer } from '@builtiz/contracts';
import { CLIENT_HEADER, CLIENT_HEADER_VALUE } from './proxy-rules';

/**
 * The Undo in the email Builtiz sends when an AI assistant's post is due within the hour, Post now included
 * (docs/architecture.md, "AI assistants"). The
 * link is `/undo/{id}#{secret}`: the secret sits after `#`, which a browser never sends to a server, so it stays out
 * of every log. Opening the page changes nothing (mail scanners open links); only the Undo button does, once.
 */

/** The link's secret, from the address's end, or null when there is none. */
export function secretOf(hash: string): string | null {
  const secret = hash.startsWith('#') ? hash.slice(1) : hash;
  return /^[A-Za-z0-9_-]{20,100}$/.test(secret) ? secret : null;
}

export type UndoResult = { kind: 'answered'; answer: UndoLinkAnswer } | { kind: 'unreachable' };

/** Presses Undo. Needs no sign-in. */
export async function pressUndo(id: string, secret: string): Promise<UndoResult> {
  try {
    const response = await fetch(`/api/undo-links/${encodeURIComponent(id)}`, {
      method: 'POST',
      cache: 'no-store',
      headers: { 'content-type': 'application/json', [CLIENT_HEADER]: CLIENT_HEADER_VALUE },
      body: JSON.stringify({ token: secret }),
    });
    if (!response.ok) return { kind: 'unreachable' };
    const answer: unknown = await response.json().catch(() => undefined);
    return isUndoLinkAnswer(answer) ? { kind: 'answered', answer } : { kind: 'unreachable' };
  } catch {
    return { kind: 'unreachable' };
  }
}

/**
 * What the page says: a title and a sentence. A post that could not be moved back is never said to have posted: it
 * may be posting, checking, on hold or failed, so the page sends the person to Builtiz to see.
 */
export function undoWords(result: UndoResult): { title: string; words: string; tryAgain?: boolean } {
  if (result.kind === 'unreachable') {
    return { title: 'Builtiz did not answer', words: "Builtiz didn't answer, so it isn't known yet whether the post was stopped. Try again.", tryAgain: true };
  }
  const { outcome, moved, kept } = result.answer;
  // An API from before 8 Dec 2026 counts these in `kept`.
  const checking = result.answer.checking ?? 0;
  const accounts = (n: number) => (n === 1 ? '1 social account' : `${n} social accounts`);
  const started = kept > 0 ? `On ${accounts(kept)} it had already started, so Builtiz could not stop it there.` : '';
  const stillChecking = checking > 0 ? `On ${accounts(checking)} Builtiz is still checking whether it posted, so it was not moved.` : '';
  // Where a post is still being checked, where it posted is not known yet.
  const seeIt = checking > 0 ? 'Open Builtiz to see what happened.' : 'Open Builtiz to see where it posted.';
  switch (outcome) {
    case 'undone':
      // Nothing left to move: already moved back, or changed in Builtiz since.
      if (moved === 0) return { title: 'Stopped', words: 'Nothing was moved. The post was already back in your drafts, or changed in Builtiz.' };
      return { title: 'Stopped', words: 'Nothing was posted. The post is back in your drafts.' };
    case 'partly':
      return {
        title: 'Partly stopped',
        words: [`Builtiz stopped this post on ${accounts(moved)}.`, started, stillChecking, seeIt].filter(Boolean).join(' '),
      };
    case 'too_late':
      if (kept === 0 && checking > 0) {
        return { title: 'Still checking', words: 'Builtiz is still checking whether this post was posted, so nothing was moved back. Open Builtiz in 15 minutes to see what happened.' };
      }
      return { title: 'Too late to stop it', words: ['Builtiz had already started posting it. Nothing was moved back.', stillChecking, seeIt].filter(Boolean).join(' ') };
    case 'used':
      return { title: 'This link was already used', words: 'If you pressed Undo before, Builtiz got it. Open Builtiz to check the post.' };
    case 'ended':
      return { title: 'This link has ended', words: 'Nothing was changed. Open Builtiz to see the post.' };
    case 'unknown':
      return { title: "This link can't be used", words: 'It may have been cut short. Nothing was changed. Open the link from the email again, or unschedule the post in Builtiz.' };
  }
}

/** The page before the press. */
export const UNDO_ASK = {
  title: 'Stop this post?',
  words: 'An AI assistant asked Builtiz to post the words in your email. Press Undo to move them back to your drafts, so they do not post.',
} as const;
export const UNDO_NO_SECRET = undoWords({ kind: 'answered', answer: { outcome: 'unknown', moved: 0, kept: 0 } });
