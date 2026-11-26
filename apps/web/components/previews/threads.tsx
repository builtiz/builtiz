'use client';

import { PreviewCard, type PreviewItem } from './preview-card';
import type { ReactNode } from 'react';

/** How Threads shows a post in its feed. A stub from the shared base: the pull request that connects Threads draws its feed here, and until then the shared card stands in. */
export function ThreadsPreview({ item, extra }: { item: PreviewItem; extra?: ReactNode }) {
  return <PreviewCard item={item} extra={extra} />;
}
