'use client';

import { PreviewCard, type PreviewItem } from './preview-card';
import type { ReactNode } from 'react';

/**
 * How Instagram shows a post's caption under its picture: the account, then the words, folded after about 125
 * characters (its rules' `preview.fold`). The pictures come in `extra`, as on every network.
 */
export function InstagramPreview({ item, extra }: { item: PreviewItem; extra?: ReactNode }) {
  return <PreviewCard item={item} extra={extra} />;
}
