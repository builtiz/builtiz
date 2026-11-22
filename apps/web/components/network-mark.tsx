import type { PostSummary } from '@builtiz/contracts';
import { FlaskConical } from 'lucide-react';
import type { ComponentType } from 'react';

/**
 * Where a post goes: a small mark and the network's name. Today every post goes to the test network; X, LinkedIn
 * and Bluesky are added here as rows, with their own marks, when they are connected.
 */
const NETWORKS: Record<PostSummary['network'], { name: string; Mark: ComponentType<{ className?: string }> }> = {
  test: { name: 'Test network', Mark: FlaskConical },
};

/** The network of a post. `compact` shows the mark only, with the name for screen readers and on hover. */
export function PostNetwork({ network, compact }: { network: PostSummary['network']; compact?: boolean }) {
  const { name, Mark } = NETWORKS[network];
  if (compact) {
    return (
      <span title={name} className="inline-flex shrink-0 items-center">
        <Mark aria-hidden="true" className="size-3" />
        <span className="sr-only">{name}</span>
      </span>
    );
  }
  return (
    <span className="inline-flex min-w-0 items-center gap-1 text-xs text-ink-secondary">
      <Mark aria-hidden="true" className="size-3 shrink-0" />
      <span className="truncate">{name}</span>
    </span>
  );
}
