'use client';

import { PreviewCard, type PreviewItem } from './preview-card';
import type { ReactNode } from 'react';

/** How Mastodon shows a post in its feed. A stub from the shared base: the pull request that connects Mastodon draws its feed here, and until then the shared card stands in. */
export function MastodonPreview({ item, extra }: { item: PreviewItem; extra?: ReactNode }) {
  return <PreviewCard item={item} extra={extra} />;
}
