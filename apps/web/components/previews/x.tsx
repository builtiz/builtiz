'use client';

import { PreviewCard, type PreviewItem } from './preview-card';
import type { ReactNode } from 'react';

/** How X shows a post in its feed. A stub from the shared base: the pull request that connects X draws its feed here, and until then the shared card stands in. */
export function XPreview({ item, extra }: { item: PreviewItem; extra?: ReactNode }) {
  return <PreviewCard item={item} extra={extra} />;
}
