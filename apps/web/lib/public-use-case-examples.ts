import type { Network } from '@builtiz/connectors/rules';

export type ExampleNetwork = Extract<Network, 'bluesky' | 'discord' | 'linkedin' | 'telegram'>;
export type ExampleAccount = 'channel-or-group' | 'personal-profile' | 'profile' | 'text-or-announcement-channel';
export type LocalTime = string & { readonly __localTime: unique symbol };
export type NetworkAccount =
  | { network: 'bluesky'; account: 'profile' }
  | { network: 'discord'; account: 'text-or-announcement-channel' }
  | { network: 'linkedin'; account: 'personal-profile' }
  | { network: 'telegram'; account: 'channel-or-group' };

export function localTime(value: string): LocalTime {
  const match = /^(\d{2}):(\d{2})$/u.exec(value);
  if (!match || Number(match[1]) > 23 || Number(match[2]) > 59) throw new RangeError('Use a valid local time.');
  return value as LocalTime;
}

export type PublicUseCaseVersion = NetworkAccount & {
  intendedAudience: string;
  purpose: 'public-post' | 'audience-note';
  publishAt: {
    weekday: 'Friday' | 'Saturday';
    localTime: LocalTime;
    timeZone: 'account';
  };
  instruction: string;
  text: string;
  status: 'sample-only';
};

export interface PublicUseCaseExample {
  id: 'photo-walk' | 'workshop-time-change' | 'transit-map-release';
  name: string;
  versions: readonly [PublicUseCaseVersion, PublicUseCaseVersion];
}

/**
 * Paired examples for a future public walkthrough. Each version keeps its own audience, instruction and local time.
 * They are samples only: nothing here represents a saved draft, schedule or delivery.
 */
const PHOTO_WALK_EVENT_TIME = '9:30 AM';
const PHOTO_WALK_HOST_TIME = '9:15 AM';
const WORKSHOP_OLD_TIME = '2:00 PM';
const WORKSHOP_NEW_TIME = '2:30 PM';
const WORKSHOP_MENTOR_TIME = '2:10 PM';

export const PUBLIC_USE_CASE_EXAMPLES = [
  {
    id: 'photo-walk',
    name: 'Photo walk morning',
    versions: [
      {
        network: 'linkedin',
        account: 'personal-profile',
        intendedAudience: 'Public photo-walk guests',
        purpose: 'public-post',
        publishAt: { weekday: 'Friday', localTime: localTime('09:00'), timeZone: 'account' },
        instruction: 'Invite the public and make first-time guests feel welcome.',
        text: `Join our free neighborhood photo walk this Saturday at ${PHOTO_WALK_EVENT_TIME}. Meet outside the library. Beginners are welcome, and a phone is all you need.`,
        status: 'sample-only',
      },
      {
        network: 'discord',
        account: 'text-or-announcement-channel',
        intendedAudience: 'Private photo-walk crew',
        purpose: 'audience-note',
        publishAt: { weekday: 'Friday', localTime: localTime('08:45'), timeZone: 'account' },
        instruction: 'Give the private crew their setup tasks without copying the public invitation.',
        text: `Private photo-walk crew: Meet in the library lobby at ${PHOTO_WALK_HOST_TIME}. Check the route cards, then post here if a guest needs help finding the group.`,
        status: 'sample-only',
      },
    ],
  },
  {
    id: 'workshop-time-change',
    name: 'Workshop time change',
    versions: [
      {
        network: 'telegram',
        account: 'channel-or-group',
        intendedAudience: 'Workshop attendees',
        purpose: 'audience-note',
        publishAt: { weekday: 'Friday', localTime: localTime('12:00'), timeZone: 'account' },
        instruction: 'Tell attendees the new start time and what they should do.',
        text: `Saturday’s printmaking workshop now starts at ${WORKSHOP_NEW_TIME}, not ${WORKSHOP_OLD_TIME}. Please arrive ten minutes early and bring an apron if you have one.`,
        status: 'sample-only',
      },
      {
        network: 'discord',
        account: 'text-or-announcement-channel',
        intendedAudience: 'Workshop mentors',
        purpose: 'audience-note',
        publishAt: { weekday: 'Friday', localTime: localTime('11:45'), timeZone: 'account' },
        instruction: 'Give mentors the revised setup time and their separate tasks.',
        text: `Mentors: The workshop now starts at ${WORKSHOP_NEW_TIME}. Please arrive by ${WORKSHOP_MENTOR_TIME}, choose a table and check that each station has paper and ink.`,
        status: 'sample-only',
      },
    ],
  },
  {
    id: 'transit-map-release',
    name: 'Transit map release',
    versions: [
      {
        network: 'bluesky',
        account: 'profile',
        intendedAudience: 'Daily riders',
        purpose: 'public-post',
        publishAt: { weekday: 'Friday', localTime: localTime('10:00'), timeZone: 'account' },
        instruction: 'Lead with the useful details and invite quick corrections.',
        text: 'The new neighborhood transit map is out. It shows late-night stops, elevator access and safer walking connections. Tell us what we missed.',
        status: 'sample-only',
      },
      {
        network: 'linkedin',
        account: 'personal-profile',
        intendedAudience: 'Transit planners',
        purpose: 'public-post',
        publishAt: { weekday: 'Friday', localTime: localTime('10:00'), timeZone: 'account' },
        instruction: 'Explain the work behind the release and ask planners to share corrections.',
        text: 'We released a new neighborhood transit map after reviewing late-night stops, elevator access and walking connections with local riders. Transit planners can help by checking the routes they know best and sharing any corrections for the next edition.',
        status: 'sample-only',
      },
    ],
  },
] as const satisfies readonly PublicUseCaseExample[];
