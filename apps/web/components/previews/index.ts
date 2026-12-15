import type { PostNetwork } from '@builtiz/connectors/rules';
import type { ComponentType, ReactNode } from 'react';
import { BlueskyPreview } from './bluesky';
import { DiscordPreview } from './discord';
import { InstagramPreview } from './instagram';
import { LinkedInPreview } from './linkedin';
import { MastodonPreview } from './mastodon';
import { PreviewCard } from './preview-card';
import { TelegramPreview } from './telegram';
import { ThreadsPreview } from './threads';
import { XPreview } from './x';
import { YoutubePreview } from './youtube';

export { PreviewCard, type PreviewItem } from './preview-card';

export type PreviewComponent = ComponentType<{ item: import('./preview-card').PreviewItem; extra?: ReactNode; className?: string }>;

/** Each network's preview, from its own file. A network's pull request changes only its own file. */
const PREVIEWS: Record<PostNetwork, PreviewComponent> = {
  test: PreviewCard,
  bluesky: BlueskyPreview,
  linkedin: LinkedInPreview,
  x: XPreview,
  mastodon: MastodonPreview,
  threads: ThreadsPreview,
  telegram: TelegramPreview,
  discord: DiscordPreview,
  // TikTok's 9:16 phone frame comes with its tab (docs/research/2026-12-14-editor/design.md); until then the shared card.
  tiktok: PreviewCard,
  youtube: YoutubePreview,
  instagram: InstagramPreview,
};

export function previewFor(network: PostNetwork): PreviewComponent {
  return PREVIEWS[network];
}
