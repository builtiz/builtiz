import { blueskyConnector, BLUESKY_DEFAULTS, type BlueskyConfig } from './bluesky/index.js';
import type { Connector } from './contract.js';
import { DISCORD_DEFAULTS, discordConnector, type DiscordConfig } from './discord/index.js';
import { INSTAGRAM_DEFAULTS, instagramConnector, type InstagramConfig } from './instagram/index.js';
import { LINKEDIN_DEFAULTS, linkedinConnector, type LinkedInConfig } from './linkedin/index.js';
import { MASTODON_DEFAULTS, mastodonConnector, type MastodonConfig } from './mastodon/index.js';
import type { Network } from './rules.js';
import { TELEGRAM_DEFAULTS, telegramConnector, type TelegramConfig } from './telegram/index.js';
import { THREADS_DEFAULTS, threadsConnector, type ThreadsConfig } from './threads/index.js';
import { TIKTOK_DEFAULTS, tiktokConnector, type TikTokConfig } from './tiktok/index.js';
import { X_DEFAULTS, xConnector, type XConfig } from './x/index.js';
import { YOUTUBE_DEFAULTS, youtubeConnector, type YoutubeConfig } from './youtube/index.js';

export * from './contract.js';
export * from './rules.js';
export * from './bluesky/index.js';
export * from './linkedin/index.js';
export * from './x/index.js';
export * from './mastodon/index.js';
export { readMastodonEngagement, type MastodonEngagement } from './mastodon/engagement.js';
export * from './threads/index.js';
export * from './telegram/index.js';
export * from './discord/index.js';
export * from './tiktok/index.js';
export * from './youtube/index.js';
export * from './instagram/index.js';
export { buildLinkPreview, readPage } from './link-preview.js';
export { notBuiltConnector } from './not-built.js';

export interface ConnectorsConfig {
  bluesky?: Partial<BlueskyConfig>;
  /** LinkedIn's app id and secret come from the environment; without them LinkedIn is not offered. */
  linkedin?: Partial<LinkedInConfig>;
  /** Builtiz's X app for posting; without it X is not offered. */
  x?: Partial<XConfig>;
  mastodon?: Partial<MastodonConfig>;
  /** Builtiz's Meta app for Threads; without it Threads is not offered. */
  threads?: Partial<ThreadsConfig>;
  /** Where the Bot API answers; each person brings their own bot, so Telegram needs no app values. */
  telegram?: Partial<TelegramConfig>;
  /** Builtiz's Discord application; without it Discord is not offered. */
  discord?: Partial<DiscordConfig>;
  /** Builtiz's TikTok app; without it TikTok is not offered. */
  tiktok?: Partial<TikTokConfig>;
  /** Builtiz's Google project for YouTube; without it YouTube is not offered. */
  youtube?: Partial<YoutubeConfig>;
  /** Builtiz's Meta app for Instagram and its login configuration; without them Instagram is not offered. */
  instagram?: Partial<InstagramConfig>;
}

/**
 * Every network Builtiz can post to, by name. Each network is one folder here, with its connector, its rules and
 * an `index.ts`; this list and `rules.ts` only collect them, and the engine names no network itself.
 */
export function connectors(config: ConnectorsConfig = {}): Record<Network, Connector> {
  return {
    bluesky: blueskyConnector({ ...BLUESKY_DEFAULTS, ...config.bluesky }),
    linkedin: linkedinConnector({ clientId: '', clientSecret: '', ...LINKEDIN_DEFAULTS, ...config.linkedin }),
    x: xConnector({ clientId: '', clientSecret: '', ...X_DEFAULTS, ...config.x }),
    mastodon: mastodonConnector({ ...MASTODON_DEFAULTS, ...config.mastodon }),
    threads: threadsConnector({ appId: '', appSecret: '', ...THREADS_DEFAULTS, ...config.threads }),
    telegram: telegramConnector({ ...TELEGRAM_DEFAULTS, ...config.telegram }),
    discord: discordConnector({ clientId: '', clientSecret: '', ...DISCORD_DEFAULTS, ...config.discord }),
    tiktok: tiktokConnector({ clientKey: '', clientSecret: '', audited: false, ...TIKTOK_DEFAULTS, ...config.tiktok }),
    youtube: youtubeConnector({ clientId: '', clientSecret: '', ...YOUTUBE_DEFAULTS, ...config.youtube }),
    instagram: instagramConnector({ appId: '', appSecret: '', configId: '', ...INSTAGRAM_DEFAULTS, ...config.instagram }),
  };
}
