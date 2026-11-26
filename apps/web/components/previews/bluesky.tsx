'use client';

import { PreviewCard, type PreviewItem } from './preview-card';
import type { ReactNode } from 'react';

/** How Bluesky shows a post in its feed. Bluesky shows at most 300 characters as people see them; words past it are marked as not posted. */
export function BlueskyPreview({ item, extra }: { item: PreviewItem; extra?: ReactNode }) {
  return <PreviewCard item={item} extra={extra} />;
}
