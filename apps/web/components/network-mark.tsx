import type { PostSummary } from '@builtiz/contracts';
import { RULES, type PostNetwork as Network } from '@builtiz/connectors/rules';
import { FlaskConical } from 'lucide-react';
import type { ComponentType } from 'react';

/** Bluesky's butterfly mark, drawn in the colour of the text around it. Decoration: the words beside it say which network it is. */
function BlueskyMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 -3.5 64 64" fill="currentColor" aria-hidden="true" className={className}>
      <path d="M13.873 3.805C21.21 9.332 29.103 20.537 32 26.55v15.882c0-.338-.13.044-.41.867-1.512 4.456-7.418 21.847-20.923 7.944-7.111-7.32-3.819-14.64 9.125-16.85-7.405 1.264-15.73-.825-18.014-9.015C1.12 23.022 0 8.51 0 6.55 0-3.268 8.579-.182 13.873 3.805ZM50.127 3.805C42.79 9.332 34.897 20.537 32 26.55v15.882c0-.338.13.044.41.867 1.512 4.456 7.418 21.847 20.923 7.944 7.111-7.32 3.819-14.64-9.125-16.85 7.405 1.264 15.73-.825 18.014-9.015C62.88 23.022 64 8.51 64 6.55c0-9.818-8.578-6.732-13.873-2.745Z" />
    </svg>
  );
}

/**
 * The mark of each place a post can go. The names people see come from the networks' rules
 * (`@builtiz/connectors/rules`), so a network has one name everywhere. A new network is one row here.
 */
const MARKS: Record<Network, ComponentType<{ className?: string }>> = {
  test: FlaskConical,
  bluesky: BlueskyMark,
};

/** A network's mark alone, for a row or a chip that names the network in words beside it. */
export function NetworkIcon({ network, className = 'size-3' }: { network: Network; className?: string }) {
  const Mark = MARKS[network];
  return <Mark aria-hidden="true" className={`shrink-0 ${className}`} />;
}

type Place = Pick<PostSummary, 'network' | 'socialAccount'>;

/** Where a post goes, in words: "Bluesky, @name", or "Test network". */
export function placeWords(post: Place): string {
  const name = RULES[post.network].name;
  return post.socialAccount ? `${name}, @${post.socialAccount.handle}` : name;
}

/**
 * Where a post goes: its network's mark, then the social account's @name (or "Test network"). `compact` shows
 * the mark only, with the words for screen readers and on hover.
 */
export function PostNetwork({ post, compact }: { post: Place; compact?: boolean }) {
  const words = placeWords(post);
  if (compact) {
    return (
      <span title={words} className="inline-flex shrink-0 items-center">
        <NetworkIcon network={post.network} />
        <span className="sr-only">{words}</span>
      </span>
    );
  }
  return (
    <span className="inline-flex min-w-0 items-center gap-1 text-xs text-ink-secondary">
      <NetworkIcon network={post.network} />
      {post.socialAccount ? <span className="sr-only">{`${RULES[post.network].name}, `}</span> : null}
      <span className="truncate">{post.socialAccount ? `@${post.socialAccount.handle}` : RULES[post.network].name}</span>
    </span>
  );
}
