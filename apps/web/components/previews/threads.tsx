'use client';

import { PreviewCard, type PreviewItem } from './preview-card';
import type { ReactNode } from 'react';

/**
 * How Threads shows a post in its feed: the account, then the words, with no fold, and Threads' own card under the first
 * link. That is the shared card. (Its cut past the limit is by characters people see, not Threads' emoji-as-bytes count:
 * a base change asked for 27 Nov.)
 */
export function ThreadsPreview({ item, extra }: { item: PreviewItem; extra?: ReactNode }) {
  return <PreviewCard item={item} extra={extra} />;
}
