import type { PostSummary } from '@builtiz/contracts';
import { RULES, type PostNetwork as Network } from '@builtiz/connectors/rules';
import { FlaskConical } from 'lucide-react';
import type { ComponentType } from 'react';
import { shownName } from '../lib/shown-name';

/**
 * Each network's own mark in its own colour, as its brand guidelines ask (Bluesky's butterfly blue, LinkedIn's
 * blue "in"): the one source for every screen, the sign-in buttons included. Decoration: the words beside a mark say
 * which network it is.
 */
export const NETWORK_COLORS = { bluesky: '#1185FE', linkedin: '#0A66C2' } as const;

/** Bluesky's butterfly. */
export function BlueskyMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 -3.5 64 64" fill={NETWORK_COLORS.bluesky} aria-hidden="true" className={className}>
      <path d="M13.873 3.805C21.21 9.332 29.103 20.537 32 26.55v15.882c0-.338-.13.044-.41.867-1.512 4.456-7.418 21.847-20.923 7.944-7.111-7.32-3.819-14.64 9.125-16.85-7.405 1.264-15.73-.825-18.014-9.015C1.12 23.022 0 8.51 0 6.55 0-3.268 8.579-.182 13.873 3.805ZM50.127 3.805C42.79 9.332 34.897 20.537 32 26.55v15.882c0-.338.13.044.41.867 1.512 4.456 7.418 21.847 20.923 7.944 7.111-7.32 3.819-14.64-9.125-16.85 7.405 1.264 15.73-.825 18.014-9.015C62.88 23.022 64 8.51 64 6.55c0-9.818-8.578-6.732-13.873-2.745Z" />
    </svg>
  );
}

/** LinkedIn's "in" mark: the blue square with the letters cut out, so they show the white around it. */
export function LinkedInMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill={NETWORK_COLORS.linkedin} aria-hidden="true" className={className}>
      <path d="M20.45 20.45h-3.56v-5.57c0-1.33-.02-3.04-1.85-3.04-1.85 0-2.14 1.45-2.14 2.94v5.67H9.35V9h3.41v1.56h.05c.48-.9 1.64-1.85 3.37-1.85 3.6 0 4.27 2.37 4.27 5.46v6.28ZM5.34 7.43a2.06 2.06 0 1 1 0-4.13 2.06 2.06 0 0 1 0 4.13ZM7.12 20.45H3.56V9h3.56v11.45ZM22.22 0H1.77C.79 0 0 .77 0 1.73v20.54C0 23.23.79 24 1.77 24h20.45c.98 0 1.78-.77 1.78-1.73V1.73C24 .77 23.2 0 22.22 0Z" />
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
  linkedin: LinkedInMark,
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
  return post.socialAccount ? `${name}, ${shownName(post.socialAccount)}` : name;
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
      <span className="truncate">{post.socialAccount ? shownName(post.socialAccount) : RULES[post.network].name}</span>
    </span>
  );
}

/** The "…" button's name of a post: a draft split into several items names the accounts of this one, so no two read the same. */
export function moreName(name: string, item: { rows: readonly Place[]; split: boolean }): string {
  return item.split ? `More for ${name} on ${item.rows.map(placeWords).join(' and ')}` : `More for ${name}`;
}

/**
 * Where a post on several accounts goes, in a little room: at most `max` marks, then "+N" for the rest. Every
 * account is said for screen readers, apart (", "), and every account is in the title on hover. `named` shows each
 * shown mark with its account's @name, as a list row does; else marks only, as a Calendar block does.
 */
export function NetworkMarks({ posts, max, named }: { posts: readonly Place[]; max: number; named?: boolean }) {
  const all = posts.map(placeWords);
  const shown = posts.length > max ? posts.slice(0, max) : posts;
  const more = posts.length - shown.length;
  return (
    <span title={all.join('\n')} className={`inline-flex min-w-0 items-center ${named ? 'gap-1.5 text-xs text-ink-secondary' : 'shrink-0 gap-0.5'}`}>
      <span className="sr-only">{` ${all.join(', ')}. `}</span>
      {shown.map((post, index) =>
        named ? (
          <span key={index} aria-hidden="true" className="inline-flex min-w-0 items-center gap-1">
            <NetworkIcon network={post.network} />
            <span className="truncate">{post.socialAccount ? shownName(post.socialAccount) : RULES[post.network].name}</span>
          </span>
        ) : (
          <NetworkIcon key={index} network={post.network} />
        ),
      )}
      {more > 0 ? (
        <span aria-hidden="true" className="shrink-0 text-xs font-semibold tabular-nums">
          {`+${more}`}
        </span>
      ) : null}
    </span>
  );
}
