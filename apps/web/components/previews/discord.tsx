'use client';

import { PreviewCard, type PreviewItem } from './preview-card';
import type { ReactNode } from 'react';

/**
 * How Discord shows a message in a channel: the name the webhook posts as, then the words, with no fold, and
 * Discord's own preview under the first links. That is the shared card, which cuts past Discord's 2,000.
 */
export function DiscordPreview({ item, extra }: { item: PreviewItem; extra?: ReactNode }) {
  return <PreviewCard item={item} extra={extra} />;
}
