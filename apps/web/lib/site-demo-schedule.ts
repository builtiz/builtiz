import { RULES, type Network } from '@builtiz/connectors/rules';
import { HOSTED_NETWORKS } from './site-claims';
import { scenarios } from './publishing-scenarios';
import { demoNote, DEMO_MOMENTS, WORKSHOP_TIME, PHOTO_WALK_TIME, PHOTO_WALK_SETUP_TIME, type DemoMoment, type DemoVersion, type DemoVersions } from './site-demo';

export const SCHEDULE_NETWORKS = ['bluesky', 'linkedin', 'discord'] as const;
export function canPreviewSchedule(destinations: readonly Network[] = SCHEDULE_NETWORKS): boolean {
  return destinations.length > 0 && destinations.every((network) => HOSTED_NETWORKS[network] === 'live');
}
export const showSchedule = canPreviewSchedule();
export type ScheduleNetwork = (typeof SCHEDULE_NETWORKS)[number];
export const SAMPLE_TIMES = ['9:00 AM', '12:30 PM', '4:00 PM'] as const;

// Only examples have prewritten versions. Typing a new post never rewrites it.
export const walkTime = PHOTO_WALK_TIME;
export const setupTime = PHOTO_WALK_SETUP_TIME;
// Keep the guide, the assistant example and the editable versions in sync.
export const photoWalk = {
  bluesky: `Join our free photo walk Saturday at ${walkTime}. Meet at the library steps. Bring your phone.`,
  linkedin: `Join our free photo walk this Saturday at ${walkTime}. Meet at the library steps. All you need is your phone.`,
  discord: `Saturday crew 📷 Meet at the library steps at ${setupTime} to set up. Bring the spare badges.`,
  x: `One block. One phone. A fresh look at the city. 📷\n\nFree photo walk this Saturday at ${walkTime}. Meet at the library steps.`,
  mastodon: `Photographers of all levels are welcome on our free walk this Saturday. Meet at the library steps at ${walkTime}. Your phone is all you need.\n\n#Photography #PhotoWalk`,
  telegram: `📷 Saturday photo walk\n\nMeet on the library steps at ${walkTime}. The walk is free. Bring your phone and a friend!`,
} as const;

const newsletter = scenarios.find((scenario) => scenario.id === 'newsletter')!;

const EXAMPLES: Record<DemoMoment['id'], Partial<Record<Network, string>>> = {
  event: photoWalk,
  workshop: {
    telegram: `Saturday’s printmaking workshop now starts at ${WORKSHOP_TIME}. Please come ten minutes early and bring an apron if you have one.`,
    discord: `Mentors, the workshop now starts at ${WORKSHOP_TIME}. Please arrive twenty minutes early to lay out the paper and ink.`,
    linkedin: `We moved Saturday’s printmaking workshop to ${WORKSHOP_TIME}. If you booked a place, check your group for arrival details.`,
    bluesky: `New start time for Saturday’s printmaking workshop. Join us at ${WORKSHOP_TIME}.`,
  },
  map: {
    bluesky: 'Taking the last bus home? Our new map shows late stops and step-free routes. Tell us what we missed.',
    linkedin: 'We worked with local riders to map late buses, accessible stops and walking routes. If you plan transit routes, what would you add to the next edition?',
    discord: 'The new transit map is out. Route volunteers, please check your stops and share any corrections here.',
  },
  newsletter: { linkedin: newsletter.first.text, x: newsletter.second.text },
  // “Test limits” deliberately exceeds some networks' limits until the visitor edits it.
  release: {},
  fix: {
    bluesky: 'Ever clicked Allow twice to connect an assistant to Builtiz? Once is enough now.',
    linkedin: 'We found a confusing step in Builtiz. People could approve an assistant and immediately get asked again. We removed the second prompt and fixed how we show unfinished connections.',
    discord: 'Fixed the double prompt when connecting an assistant. If you stop halfway through setup, the unfinished connection won’t appear in Settings.',
  },
  launch: {
    bluesky: 'How long can a Mastodon post be? It depends where you post. We built a free checker. https://builtiz.com/tools/mastodon-character-limit',
    linkedin: 'Mastodon accounts can have different character limits. Our new free tool checks the limit for your account before you write. No Builtiz account needed.',
    discord: 'Posting to Mastodon too? Drop your Mastodon address into our new checker to see your character limit. https://builtiz.com/tools/mastodon-character-limit',
  },
  milestone: {
    bluesky: 'Six networks now work with Builtiz, including Bluesky. Where else do you share your updates?',
    linkedin: 'Builtiz now supports six networks. We keep the short announcement, the LinkedIn story and the community update in one draft. We can review all three together.',
    discord: 'Discord is one of six places you can post with Builtiz. The others are Bluesky, Mastodon, LinkedIn, Telegram and X.',
  },
};

// The paired sample messages were written for these audiences. Only display
// the label for the original sample wording, not for visitor-written versions.
const SAMPLE_AUDIENCES: Partial<Record<DemoMoment['id'], Partial<Record<Network, string>>>> = {
  event: { bluesky: 'Photo walk guests', linkedin: 'Photo walk guests', discord: 'Photo walk crew' },
  workshop: { telegram: 'Workshop attendees', discord: 'Workshop mentors' },
  map: { bluesky: 'Daily riders', linkedin: 'Transit planners' },
};

export function changeVersion(
  versions: DemoVersions,
  network: Network,
  text: DemoVersion | null,
  currentText = '',
  shared?: string,
  typed = false,
): DemoVersions {
  const edit = versions[network];
  const previous = typeof edit === 'object' && 'previous' in edit ? edit.previous : edit ?? currentText;
  if (text === null) return { ...versions, [network]: { previous } };
  if (typeof text !== 'string' || shared === undefined) return { ...versions, [network]: text };

  // Typing does not confirm a stale version. Keeping it explicitly accepts the current main words.
  const basedOn = typed && typeof edit === 'object' && 'custom' in edit ? edit.basedOn : shared;
  return { ...versions, [network]: { custom: text, basedOn } };
}

export function schedulePosts(shared: string, versions: DemoVersions, destinations: readonly Network[] = SCHEDULE_NETWORKS) {
  const moment = DEMO_MOMENTS.find((example) => example.text === shared);
  return destinations.map((network) => {
    const edit = versions[network];
    const example = moment ? EXAMPLES[moment.id][network] : undefined;
    const previous = typeof edit === 'object' && 'previous' in edit ? edit.previous : undefined;
    const venue = typeof edit === 'object' && 'venue' in edit ? edit.venue : undefined;
    const custom = typeof edit === 'object' && 'custom' in edit ? edit : undefined;
    const version = typeof edit === 'string' ? edit : edit === undefined ? example : custom?.custom ?? venue?.after;
    const needsReview = custom !== undefined && custom.basedOn !== shared;
    const text = version ?? shared;
    const note = demoNote(network, text);
    const problem = !text.trim() ? 'Add some text.' : note.tone === 'over' ? note.detail : null;
    const audience = moment && example !== undefined && version === example ? SAMPLE_AUDIENCES[moment.id]?.[network] : undefined;
    return { audience, needsReview, network, name: RULES[network].name, text, previous, venue, own: version !== undefined, sample: example !== undefined && version === example, note, problem };
  });
}

export type SchedulePost = ReturnType<typeof schedulePosts>[number];

export function previewText(network: Network, shared: string, posts: SchedulePost[]): string {
  return posts.find((post) => post.network === network)?.text ?? shared;
}
