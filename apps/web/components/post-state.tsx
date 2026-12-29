import type { PostState } from '@builtiz/contracts';
import { Badge } from '@/components/ui/badge';
import { couldStillAppear } from '@/lib/social-accounts';

/** The words of a post's state (docs/ui-copy.md glossary). */
export const STATE_WORDS: Record<PostState, string> = {
  scheduled: 'Scheduled',
  posting: 'Posting now',
  posted: 'Posted',
  checking: 'Checking',
  failed: 'Failed',
  on_hold: 'On hold',
};

/**
 * The colour pair of each state. Checking is grey: Builtiz is making sure, and the person has nothing to do. On
 * hold is amber, the pair of "only the person can settle it": the post waits for them to reconnect.
 */
export const STATE_TONE: Record<PostState, 'scheduled' | 'posted' | 'not-posted' | 'secondary' | 'needs-you'> = {
  scheduled: 'scheduled',
  posting: 'scheduled',
  posted: 'posted',
  checking: 'secondary',
  failed: 'not-posted',
  on_hold: 'needs-you',
};

/** The fill and text of a small mark in a state's colour (a Month chip). */
export const STATE_FILL: Record<PostState, string> = {
  scheduled: 'bg-scheduled text-scheduled-foreground',
  posting: 'bg-scheduled text-scheduled-foreground',
  posted: 'bg-posted text-posted-foreground',
  checking: 'bg-accent text-ink-secondary',
  failed: 'bg-not-posted text-not-posted-foreground',
  on_hold: 'bg-needs-you text-needs-you-foreground',
};

/** A dot in a state's colour, for a day of the month on a phone. Its words are beside it, for screen readers. */
export const STATE_DOT: Record<PostState, string> = {
  scheduled: 'bg-scheduled-foreground',
  posting: 'bg-scheduled-foreground',
  posted: 'bg-posted-foreground',
  checking: 'bg-muted-foreground',
  failed: 'bg-not-posted-foreground',
  on_hold: 'bg-needs-you-foreground',
};

/** The state whose colour a post wears: one LinkedIn could not be asked about wears "Needs you", not Checking's grey. */
export function toneOf(post: { state: PostState; problem?: string | null }): PostState {
  return (post.state === 'checking' && post.problem === 'unclear') || couldStillAppear(post) ? 'on_hold' : post.state;
}

/** The glossary's word for a post only the person can settle: one on hold whose time passed, or one LinkedIn could not be asked about (lib/social-accounts.ts `needsYou`). */
export const NEEDS_YOU = 'Needs you';

/** A post's state in words, as a badge. `needsYou`: a post on hold past its time says "Needs you", so two kinds of waiting never look the same. */
export function StateBadge({ state, needsYou = false, deliveryUnconfirmed = false }: { state: PostState; needsYou?: boolean; deliveryUnconfirmed?: boolean }) {
  return <Badge variant={needsYou || deliveryUnconfirmed ? 'needs-you' : STATE_TONE[state]}>{deliveryUnconfirmed ? 'Check delivery' : needsYou ? NEEDS_YOU : STATE_WORDS[state]}</Badge>;
}
