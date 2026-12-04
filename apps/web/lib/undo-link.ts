import { isUndoLinkAnswer, type UndoLinkAnswer } from '@builtiz/contracts';
import { CLIENT_HEADER, CLIENT_HEADER_VALUE } from './proxy-rules';

/**
 * The Undo in the email Builtiz sends when an AI assistant posts now (docs/architecture.md, "AI assistants"). The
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

/** What the page says: a title, a sentence, and whether it offers Builtiz's Scheduled list. */
export function undoWords(result: UndoResult): { title: string; words: string; openScheduled: boolean; tryAgain?: boolean } {
  if (result.kind === 'unreachable') return { title: 'Builtiz did not answer', words: 'Nothing was changed yet. Try again.', openScheduled: false, tryAgain: true };
  const { outcome, moved, kept } = result.answer;
  switch (outcome) {
    case 'undone':
      return { title: 'Undone', words: "Builtiz won't post it. It is back in your drafts.", openScheduled: false };
    case 'partly':
      return {
        title: 'Partly undone',
        words: `Builtiz moved ${moved === 1 ? '1 post' : `${moved} posts`} back to your drafts. ${kept === 1 ? '1 post had' : `${kept} posts had`} already started posting, so ${kept === 1 ? 'it' : 'they'} posted.`,
        openScheduled: true,
      };
    case 'too_late':
      return { title: 'It already started posting', words: 'Builtiz had started posting it, so nothing was moved back.', openScheduled: true };
    case 'used':
      return { title: 'This link was already used', words: 'Nothing else was changed. Open Builtiz to see where the post is.', openScheduled: true };
    case 'ended':
      return { title: 'This link has ended', words: 'Its time passed, so nothing was changed. Open Builtiz to see the post.', openScheduled: true };
    case 'unknown':
      return { title: "This link can't be used", words: 'It may have been cut short. Nothing was changed. Open the link from the email again, or unschedule the post in Builtiz.', openScheduled: true };
  }
}

/** The page before the press, and when the link has no secret. */
export const UNDO_ASK = {
  title: 'Stop this post?',
  words: 'An AI assistant asked Builtiz to post this for you. Press Undo to move it back to your drafts, so it does not post.',
} as const;
export const UNDO_NO_SECRET = undoWords({ kind: 'answered', answer: { outcome: 'unknown', moved: 0, kept: 0 } });
