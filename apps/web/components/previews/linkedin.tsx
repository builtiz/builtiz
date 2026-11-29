'use client';

import { PreviewCard, type PreviewItem } from './preview-card';
import type { ReactNode } from 'react';

/** How LinkedIn shows a post in its feed. LinkedIn folds a long post behind "…see more" after about 210 characters (its rules' `preview.fold`). */
export function LinkedInPreview({ item, extra, className }: { item: PreviewItem; extra?: ReactNode; className?: string }) {
  return <PreviewCard item={item} extra={extra} className={className} />;
}
