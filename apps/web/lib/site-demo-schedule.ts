import { RULES, type Network } from '@builtiz/connectors/rules';
import { HOSTED_NETWORKS } from './site-claims';
import { demoNote, DEMO_MOMENTS, type DemoMoment, type DemoVersions } from './site-demo';
import { PUBLIC_USE_CASE_EXAMPLES, type PublicUseCaseExample } from './public-use-case-examples';

export const SCHEDULE_NETWORKS = ['bluesky', 'linkedin', 'discord'] as const;
export function canPreviewSchedule(destinations: readonly Network[] = SCHEDULE_NETWORKS): boolean {
  return destinations.length > 0 && destinations.every((network) => HOSTED_NETWORKS[network] === 'live');
}
export const showSchedule = canPreviewSchedule();
export type ScheduleNetwork = (typeof SCHEDULE_NETWORKS)[number];
export const SAMPLE_TIMES = ['9:00 AM', '12:30 PM', '4:00 PM'] as const;

// Only examples have prewritten versions. Typing a new post never rewrites it.
const BASE_EXAMPLES: Record<Exclude<DemoMoment['id'], PublicUseCaseExample['id']>, Partial<Record<Network, string>>> = {
  event: {
    bluesky: 'Join our free photo walk Saturday morning. Meet at the library steps. Bring your phone.',
    linkedin: 'Join our free community photo walk this Saturday morning. We will meet at the library steps. First time taking photos? A phone is all you need.',
    discord: 'Saturday crew 📷 Meet at the library steps in the morning. Bring your phone and a friend. Who’s in?',
  },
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

const PAIRED_EXAMPLES = Object.fromEntries(
  PUBLIC_USE_CASE_EXAMPLES.map((example) => [
    example.id,
    Object.fromEntries(example.versions.map((version) => [version.network, version.text])),
  ]),
) as Record<PublicUseCaseExample['id'], Partial<Record<Network, string>>>;

const EXAMPLES: Record<DemoMoment['id'], Partial<Record<Network, string>>> = {
  ...BASE_EXAMPLES,
  ...PAIRED_EXAMPLES,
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
