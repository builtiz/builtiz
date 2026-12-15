import type { StaticImageData } from 'next/image';
import connectBluesky from '@/public/site/captures/connect-bluesky.webp';
import connectLinkedin from '@/public/site/captures/connect-linkedin.webp';
import connectMastodon from '@/public/site/captures/connect-mastodon.webp';
import connectX from '@/public/site/captures/connect-x.webp';
import connectTelegram from '@/public/site/captures/connect-telegram.webp';
import connectDiscord from '@/public/site/captures/connect-discord.webp';
import connectYoutube from '@/public/site/captures/connect-youtube.webp';
import connectInstagram from '@/public/site/captures/connect-instagram.webp';

/**
 * The captures a network page shows (lib/site-captures.json), by their id. Imported, so the build knows each one's
 * width and height and a retake can never leave a size typed by hand wrong. Taken at twice the size, shown at half.
 * site-networks.test.ts fails when a page names a capture that is not here.
 */
export const NETWORK_PICTURES: Record<string, StaticImageData> = {
  'connect-bluesky': connectBluesky,
  'connect-linkedin': connectLinkedin,
  'connect-mastodon': connectMastodon,
  'connect-x': connectX,
  'connect-telegram': connectTelegram,
  'connect-discord': connectDiscord,
  'connect-youtube': connectYoutube,
  'connect-instagram': connectInstagram,
};
