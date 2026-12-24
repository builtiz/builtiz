import { RULES, type Network } from '@builtiz/connectors/rules';
import { HOSTED_NETWORKS } from './site-claims';
import { demoNote, DEMO_MOMENTS, type DemoMoment, type DemoVersions } from './site-demo';

export const SCHEDULE_NETWORKS = ['bluesky', 'linkedin', 'discord'] as const;
export function canPreviewSchedule(destinations: readonly Network[] = SCHEDULE_NETWORKS): boolean {
  return destinations.length > 0 && destinations.every((network) => HOSTED_NETWORKS[network] === 'live');
}
export const showSchedule = canPreviewSchedule();
export type ScheduleNetwork = (typeof SCHEDULE_NETWORKS)[number];
export const SAMPLE_TIMES = ['9:00 AM', '12:30 PM', '4:00 PM'] as const;

// Only examples have prewritten versions. Typing a new post never rewrites it.
export const walkTime = '10 am';
export const setupTime = '9:30 am';
// Keep the guide, the assistant example and the editable versions in sync.
export const photoWalk = {
  bluesky: `Join our free photo walk Saturday at ${walkTime}. Meet at the library steps. Bring your phone.`,
  linkedin: `Join our free photo walk this Saturday at ${walkTime}. Meet at the library steps. All you need is your phone.`,
  discord: `Saturday crew 📷 Meet at the library steps at ${setupTime} to set up. Bring the spare badges.`,
  x: `One block. One phone. A fresh look at the city. 📷\n\nFree photo walk this Saturday at ${walkTime}. Meet at the library steps.`,
  mastodon: `Photographers of all levels are welcome on our free walk this Saturday. Meet at the library steps at ${walkTime}. Your phone is all you need.\n\n#Photography #PhotoWalk`,
  telegram: `📷 Saturday photo walk\n\nMeet on the library steps at ${walkTime}. The walk is free. Bring your phone and a friend!`,
} as const;

const EXAMPLES: Record<DemoMoment['id'], Partial<Record<Network, string>>> = {
  event: photoWalk,
  release: {
    bluesky: 'Builtiz now posts to Telegram and Discord. Which network should we add next?',
    linkedin: 'A changelog tells you what changed. Now we can schedule a short announcement for Telegram and a walkthrough for Discord from one Builtiz draft.',
    discord: 'You can now schedule updates for this channel in Builtiz. Here’s how to connect Discord: https://builtiz.com/networks/discord',
  },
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

export function changeVersion(versions: DemoVersions, network: Network, text: string | null, currentText = ''): DemoVersions {
  const edit = versions[network];
  const previous = typeof edit === 'string' ? edit : edit?.previous ?? currentText;
  return { ...versions, [network]: text ?? { previous } };
}

export function schedulePosts(shared: string, versions: DemoVersions, destinations: readonly Network[] = SCHEDULE_NETWORKS) {
  const moment = DEMO_MOMENTS.find((example) => example.text === shared);
  return destinations.map((network) => {
    const edit = versions[network];
    const example = moment ? EXAMPLES[moment.id][network] : undefined;
    const version = typeof edit === 'string' ? edit : edit === undefined ? example : undefined;
    const text = version ?? shared;
    const previous = typeof edit === 'object' ? edit.previous : undefined;
    const note = demoNote(network, text);
    const problem = !text.trim() ? 'Add some text.' : note.tone === 'over' ? note.detail : null;
    return { network, name: RULES[network].name, text, previous, own: version !== undefined, sample: example !== undefined && version === example, note, problem };
  });
}

export type SchedulePost = ReturnType<typeof schedulePosts>[number];

export function previewText(network: Network, shared: string, posts: SchedulePost[]): string {
  return posts.find((post) => post.network === network)?.text ?? shared;
}
