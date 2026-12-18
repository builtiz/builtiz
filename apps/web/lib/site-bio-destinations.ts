import { profileLimits } from './profile-length';
import type { Network } from '@builtiz/connectors/rules';

export interface BioDestination {
  id: Network;
  name: string;
  field: string;
  guide: string;
  href?: string;
  /** Suggested writing budget in characters. The destination's editor decides what fits. */
  target: number;
  voice: string;
  example: string;
}

// Writing a bio works independently of the networks available for posting.
// Only link directly to a verified editor that works without an account ID in the URL.
export const BIO_DESTINATIONS: readonly BioDestination[] = [
  {
    id: 'bluesky',
    name: 'Bluesky',
    field: 'Bio',
    guide: 'Open your profile, choose Edit Profile and paste into the description.',
    target: profileLimits.bluesky,
    voice: 'Introduce yourself to someone who shares your interests.',
    example: 'We’re Sunday Walks. Join us for a free neighborhood photo walk every Sunday. New to photography? Bring your phone.',
  },
  {
    id: 'mastodon',
    name: 'Mastodon',
    field: 'Bio',
    guide: 'Open Preferences, then Public profile and Edit profile. Paste into Bio.',
    target: 500,
    voice: 'Name your community and tell newcomers how to join in.',
    example: 'Sunday Walks is a group of neighbors who take photos together every Sunday. Walks are free. Beginners are welcome and a phone is all you need.',
  },
  {
    id: 'linkedin',
    name: 'LinkedIn',
    field: 'Headline',
    guide: 'On your personal profile, select the pencil in the intro section and paste into Headline.',
    target: profileLimits.linkedin,
    voice: 'Lead with your role and say who benefits from your work.',
    example: 'Organizer at Sunday Walks | Free neighborhood photo walks for beginners every Sunday',
  },
  {
    id: 'discord',
    name: 'Discord',
    field: 'Channel topic',
    guide: 'Open the settings beside the chat name and paste into the topic field.',
    target: 140,
    voice: 'Tell members what to discuss and invite them to contribute.',
    example: 'Share a photo from Sunday Walks or ask about your first walk. We explore the neighborhood for free every Sunday. Phone photos welcome!',
  },
  {
    id: 'telegram',
    name: 'Telegram',
    field: 'Channel description',
    guide: 'Tap the name at the top of the chat, choose Edit and paste into the description.',
    target: profileLimits.telegram,
    voice: 'Tell subscribers what updates to expect and who they’re for.',
    example: 'Follow Sunday Walks for news about our free Sunday photo walks around the neighborhood. Beginners welcome. Bring a phone.',
  },
  {
    id: 'x',
    name: 'X',
    field: 'Bio',
    guide: 'On your profile, choose Edit profile and paste into Bio.',
    target: profileLimits.x,
    voice: 'Open with what you do and end with one short invitation.',
    example: 'Sunday Walks runs free neighborhood photo walks every Sunday. First time? Grab your phone and join us.',
  },
  {
    id: 'instagram',
    name: 'Instagram',
    field: 'Bio',
    guide: 'In the app, open your profile, tap Edit profile and paste into Bio.',
    target: profileLimits.instagram,
    voice: 'Use short lines that show visitors what they can take part in.',
    example: 'Sunday Walks\nFree neighborhood photo walks every Sunday\nBeginners welcome. Bring your phone.',
  },
  {
    id: 'threads',
    name: 'Threads',
    field: 'Bio',
    guide: 'Open your Threads profile, tap Edit profile and paste into Bio.',
    target: 115,
    voice: 'Start a conversation with a question your audience can answer.',
    example: 'What catches your eye in the neighborhood? Join Sunday Walks for a free photo walk every Sunday. A phone is enough.',
  },
  {
    id: 'youtube',
    name: 'YouTube',
    field: 'Channel description',
    guide: 'In YouTube Studio, open Customization, then Profile. Paste into Description.',
    target: profileLimits.youtube,
    voice: 'Introduce your subject and help viewers decide if it’s for them.',
    example: 'Welcome to Sunday Walks. We explore the neighborhood through photos on a free walk every Sunday. If you’re getting started with photography, come along. All you need is a phone.',
  },
  {
    id: 'tiktok',
    name: 'TikTok',
    field: 'Bio',
    guide: 'In the app, tap Profile, then Edit profile. Paste into Bio.',
    target: 70,
    voice: 'Give a new viewer one reason to join in a single short line.',
    example: 'Sunday Walks • Free Sunday photo walks. Bring your phone.',
  },
];
