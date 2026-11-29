'use client';

import { PreviewCard, type PreviewItem } from './preview-card';
import type { ReactNode } from 'react';

/** How Bluesky shows a post in its feed. Bluesky shows at most 300 characters as people see them; words past it are marked as not posted. */
export function BlueskyPreview({ item, extra, className }: { item: PreviewItem; extra?: ReactNode; className?: string }) {
  return <PreviewCard item={item} extra={extra} className={className} />;
}
