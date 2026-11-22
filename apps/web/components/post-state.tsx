import type { PostState } from '@builtiz/contracts';
import { Badge } from '@/components/ui/badge';

/** The words of a post's state (docs/ui-copy.md glossary). */
export const STATE_WORDS: Record<PostState, string> = {
  scheduled: 'Scheduled',
  posting: 'Posting now',
  posted: 'Posted',
  checking: 'Checking',
  failed: 'Failed',
};

/** The colour pair of each state. Checking is grey: Builtiz is making sure, and the person has nothing to do. */
export const STATE_TONE: Record<PostState, 'scheduled' | 'posted' | 'not-posted' | 'secondary'> = {
  scheduled: 'scheduled',
  posting: 'scheduled',
  posted: 'posted',
  checking: 'secondary',
  failed: 'not-posted',
};

/** The fill and text of a small mark in a state's colour (a Month chip). */
export const STATE_FILL: Record<PostState, string> = {
  scheduled: 'bg-scheduled text-scheduled-foreground',
  posting: 'bg-scheduled text-scheduled-foreground',
  posted: 'bg-posted text-posted-foreground',
  checking: 'bg-accent text-ink-secondary',
  failed: 'bg-not-posted text-not-posted-foreground',
};

/** A dot in a state's colour, for a day of the month on a phone. Its words are beside it, for screen readers. */
export const STATE_DOT: Record<PostState, string> = {
  scheduled: 'bg-scheduled-foreground',
  posting: 'bg-scheduled-foreground',
  posted: 'bg-posted-foreground',
  checking: 'bg-muted-foreground',
  failed: 'bg-not-posted-foreground',
};

/** A post's state in words, as a badge. */
export function StateBadge({ state }: { state: PostState }) {
  return <Badge variant={STATE_TONE[state]}>{STATE_WORDS[state]}</Badge>;
}
